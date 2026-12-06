import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FactsConfig } from '@roon-screen-cover/shared';
import type { OpenAIOAuthAccess, OpenAIOAuthService } from './openaiOAuth.js';
import { OPENAI_OAUTH_RESPONSES_URL, OpenAIOAuthFactsProvider } from './openaiOAuthFacts.js';

const config: FactsConfig = {
  provider: 'openai',
  model: 'gpt-6.2-sol',
  apiKey: 'must-not-be-used',
  factsCount: 2,
  rotationInterval: 25,
  prompt: 'Give {factsCount} facts about {artist}, {album}, and {title}.',
};
const access: OpenAIOAuthAccess = {
  connectionId: 'connection-1',
  accessToken: 'oauth-access-token',
  accountId: 'account-1',
};

function eventStream(events: unknown[], status = 200): Response {
  const body = events.map(event => (
    `data: ${typeof event === 'string' ? event : JSON.stringify(event)}\n\n`
  )).join('');
  return new Response(body, {
    status,
    headers: { 'content-type': 'text/event-stream; charset=utf-8' },
  });
}

function success(facts = ['First fact.', 'Second fact.']): Response {
  const output = JSON.stringify({ facts });
  return eventStream([
    { type: 'response.created' },
    { type: 'response.output_text.delta', delta: output.slice(0, 12) },
    { type: 'response.output_text.delta', delta: output.slice(12) },
    { type: 'response.completed', response: { status: 'completed' } },
    '[DONE]',
  ]);
}

function harness(fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(success())) {
  const service: Pick<OpenAIOAuthService, 'getAccess' | 'refreshAccess'> = {
    getAccess: vi.fn().mockResolvedValue(access),
    refreshAccess: vi.fn(),
  };
  return {
    fetchImpl,
    service,
    provider: new OpenAIOAuthFactsProvider(config, service, access.connectionId, fetchImpl),
  };
}

describe('OpenAIOAuthFactsProvider', () => {
  afterEach(() => vi.restoreAllMocks());

  it('uses the fixed ChatGPT endpoint and strict tool-free streaming request', async () => {
    const timeoutSignal = new AbortController().signal;
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(timeoutSignal);
    const { provider, fetchImpl } = harness();
    await expect(provider.generateFacts('Radiohead', 'In Rainbows', '15 Step')).resolves.toEqual([
      'First fact.', 'Second fact.',
    ]);

    expect(fetchImpl).toHaveBeenCalledOnce();
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(OPENAI_OAUTH_RESPONSES_URL);
    expect(init).toMatchObject({ method: 'POST', redirect: 'error', signal: timeoutSignal });
    expect(timeout).toHaveBeenCalledWith(120_000);
    expect(init?.headers).toMatchObject({
      Authorization: `Bearer ${access.accessToken}`,
      'ChatGPT-Account-ID': access.accountId,
      Accept: 'text/event-stream',
      originator: 'codex_cli_rs',
    });
    const body = JSON.parse(String(init?.body));
    expect(body).toMatchObject({
      model: config.model,
      reasoning: { effort: 'low' },
      stream: true,
      store: false,
      instructions: expect.stringContaining('facts'),
      input: [{ content: [{
        type: 'input_text',
        text: 'Give 2 facts about Radiohead, In Rainbows, and 15 Step.',
      }] }],
      text: { format: {
        type: 'json_schema',
        name: 'music_facts',
        strict: true,
        schema: { required: ['facts'], additionalProperties: false },
      } },
    });
    expect(body).not.toHaveProperty('tools');
    expect(body).not.toHaveProperty('max_output_tokens');
    expect(JSON.stringify(body)).not.toContain(config.apiKey);
  });

  it('accepts completed response output when no deltas were streamed', async () => {
    const output = [{
      type: 'message',
      content: [{ type: 'output_text', text: '{"facts":["Final fact."]}' }],
    }];
    const { provider } = harness(vi.fn<typeof fetch>().mockResolvedValue(eventStream([
      { type: 'response.completed', response: { status: 'completed', output } },
    ])));
    await expect(provider.generateFacts('a', 'b', 'c')).resolves.toEqual(['Final fact.']);
  });

  it('refreshes once after 401 and retries with the guarded replacement access', async () => {
    const refreshed = { ...access, accessToken: 'refreshed-token' };
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(success(['Retried fact.']));
    const { provider, service } = harness(fetchImpl);
    vi.mocked(service.refreshAccess).mockResolvedValue(refreshed);

    await expect(provider.generateFacts('a', 'b', 'c')).resolves.toEqual(['Retried fact.']);
    expect(service.refreshAccess).toHaveBeenCalledOnce();
    expect(service.refreshAccess).toHaveBeenCalledWith(access);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(fetchImpl.mock.calls[1][1]?.headers).toMatchObject({ Authorization: 'Bearer refreshed-token' });
  });

  it('does not refresh non-401 failures or retry a second 401', async () => {
    const non401 = harness(vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 429 })));
    await expect(non401.provider.generateFacts('a', 'b', 'c')).rejects.toThrow('ChatGPT facts request failed');
    expect(non401.service.refreshAccess).not.toHaveBeenCalled();

    const twice = harness(vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 401 })));
    vi.mocked(twice.service.refreshAccess).mockResolvedValue({ ...access, accessToken: 'new-token' });
    await expect(twice.provider.generateFacts('a', 'b', 'c')).rejects.toThrow('ChatGPT facts request failed');
    expect(twice.fetchImpl).toHaveBeenCalledTimes(2);
    expect(twice.service.refreshAccess).toHaveBeenCalledOnce();
  });

  it('does not expose transport failures', async () => {
    const secret = `${access.accessToken}: private transport detail`;
    const { provider } = harness(vi.fn<typeof fetch>().mockRejectedValue(new Error(secret)));
    let error: unknown;
    try {
      await provider.generateFacts('a', 'b', 'c');
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(Error);
    const message = error instanceof Error ? error.message : '';
    expect(message).toBe('ChatGPT facts request failed');
    expect(message).not.toContain(secret);
  });

  it('rejects a refresh that crosses connection identity', async () => {
    const { provider, service, fetchImpl } = harness(
      vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 401 })),
    );
    vi.mocked(service.refreshAccess).mockResolvedValue({ ...access, connectionId: 'another-connection' });
    await expect(provider.generateFacts('a', 'b', 'c')).rejects.toThrow('invalid account authorization');
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it.each([
    { type: 'response.output_text.delta', delta: '{"facts":["Partial"]}' },
    { type: 'response.failed', response: { error: { message: 'private upstream detail' } } },
    { type: 'response.incomplete', response: { incomplete_details: { reason: 'max_output_tokens' } } },
    { type: 'error', message: 'private upstream detail' },
    { type: 'response.cancelled' },
  ])('rejects terminal or incomplete streams without exposing event details: %j', async (event) => {
    const { provider } = harness(vi.fn<typeof fetch>().mockResolvedValue(eventStream([event])));
    let error: unknown;
    try {
      await provider.generateFacts('a', 'b', 'c');
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(Error);
    const message = error instanceof Error ? error.message : '';
    expect(message).not.toContain('private upstream detail');
    expect(message).not.toContain('Partial');
  });

  it.each([
    { type: 'response.output_item.added', item: { type: 'function_call' } },
    { type: 'response.function_call_arguments.delta', delta: '{}' },
  ])('rejects tool calls even when the stream later reports completion: %j', async (toolEvent) => {
    const { provider } = harness(vi.fn<typeof fetch>().mockResolvedValue(eventStream([
      toolEvent,
      { type: 'response.completed', response: { status: 'completed' } },
    ])));
    await expect(provider.generateFacts('a', 'b', 'c')).rejects.toThrow('unsupported tool call');
  });

  it('accepts an event stream sent without a content type', async () => {
    const stream = success().body!;
    const { provider } = harness(vi.fn<typeof fetch>().mockResolvedValue(new Response(stream)));
    await expect(provider.generateFacts('a', 'b', 'c')).resolves.toEqual(['First fact.', 'Second fact.']);
  });

  it('rejects non-SSE and oversized responses', async () => {
    const cancel = vi.fn();
    const wrongTypeBody = new ReadableStream({ cancel });
    const wrongType = harness(vi.fn<typeof fetch>().mockResolvedValue(new Response(wrongTypeBody, {
      headers: { 'content-type': 'application/json' },
    })));
    await expect(wrongType.provider.generateFacts('a', 'b', 'c')).rejects.toThrow('invalid content type');
    expect(cancel).toHaveBeenCalledOnce();

    const oversized = harness(vi.fn<typeof fetch>().mockResolvedValue(new Response('x'.repeat(1024 * 1024 + 1), {
      headers: { 'content-type': 'text/event-stream' },
    })));
    await expect(oversized.provider.generateFacts('a', 'b', 'c')).rejects.toThrow('response size limit');
  });

  it('does not return malformed or non-schema output as facts', async () => {
    const malformed = harness(vi.fn<typeof fetch>().mockResolvedValue(eventStream([
      { type: 'response.output_text.delta', delta: '["Not the requested object"]' },
      { type: 'response.completed', response: { status: 'completed' } },
    ])));
    await expect(malformed.provider.generateFacts('a', 'b', 'c')).resolves.toEqual([]);
  });
});
