import type { FactsConfig } from '@roon-screen-cover/shared';
import {
  OPENAI_FACTS_FORMAT_INSTRUCTION,
  OPENAI_FACTS_JSON_SCHEMA,
  buildFactsPrompt,
} from './llm.js';
import type { OpenAIOAuthAccess, OpenAIOAuthService } from './openaiOAuth.js';

export const OPENAI_OAUTH_RESPONSES_URL = 'https://chatgpt.com/backend-api/codex/responses';

const REQUEST_TIMEOUT_MS = 120_000;
const MAX_RESPONSE_BYTES = 1024 * 1024;

type OAuthAccessService = Pick<OpenAIOAuthService, 'getAccess' | 'refreshAccess'>;
type Fetch = typeof globalThis.fetch;

class OpenAIOAuthFactsHttpError extends Error {
  constructor(readonly status: number) {
    super('ChatGPT facts request failed');
    this.name = 'OpenAIOAuthFactsHttpError';
  }
}

class OpenAIOAuthFactsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OpenAIOAuthFactsError';
  }
}

interface ResponsesEvent {
  type?: unknown;
  delta?: unknown;
  text?: unknown;
  item?: { type?: unknown };
  response?: {
    status?: unknown;
    error?: unknown;
    incomplete_details?: unknown;
    output?: Array<{
      type?: unknown;
      content?: Array<{ type?: unknown; text?: unknown }>;
    }>;
  };
}

function safeError(message: string): Error {
  return new OpenAIOAuthFactsError(`ChatGPT facts request ${message}`);
}

function assertAccess(access: OpenAIOAuthAccess, connectionId: string): void {
  if (access.connectionId !== connectionId
    || typeof access.accessToken !== 'string'
    || access.accessToken.length === 0
    || typeof access.accountId !== 'string'
    || access.accountId.length === 0) {
    throw safeError('has invalid account authorization');
  }
}

function isToolItem(type: unknown): boolean {
  return typeof type === 'string'
    && (type.endsWith('_call') || type === 'function_call' || type === 'custom_tool_call');
}

function completedOutput(event: ResponsesEvent, streamedText: string): string {
  const response = event.response;
  if (!response
    || (response.status !== undefined && response.status !== 'completed')
    || response.error != null
    || response.incomplete_details != null) {
    throw safeError('did not complete');
  }

  let finalText = '';
  for (const item of response.output ?? []) {
    if (isToolItem(item.type)) throw safeError('returned an unsupported tool call');
    if (item.type !== 'message') continue;
    for (const content of item.content ?? []) {
      if (isToolItem(content.type)) throw safeError('returned an unsupported tool call');
      if (content.type === 'refusal') throw safeError('was refused');
      if (content.type === 'output_text' && typeof content.text === 'string') finalText += content.text;
    }
  }
  return finalText || streamedText;
}

function parseSSE(text: string): string {
  let streamedText = '';
  let output = '';
  let completed = false;
  let sawTool = false;
  const normalized = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  for (const frame of normalized.split('\n\n')) {
    const data = frame.split('\n')
      .filter(line => line.startsWith('data:'))
      .map(line => line.slice(5).replace(/^ /, ''))
      .join('\n');
    if (!data) continue;
    if (data === '[DONE]') break;

    let event: ResponsesEvent;
    try {
      event = JSON.parse(data) as ResponsesEvent;
    } catch {
      throw safeError('returned an invalid event stream');
    }
    if (typeof event.type !== 'string') throw safeError('returned an invalid event stream');
    sawTool ||= event.type.includes('function_call')
      || event.type.includes('custom_tool_call')
      || event.type.includes('web_search_call')
      || event.type.includes('file_search_call')
      || event.type.includes('computer_call');

    switch (event.type) {
      case 'response.output_text.delta':
        if (typeof event.delta !== 'string') throw safeError('returned an invalid event stream');
        streamedText += event.delta;
        break;
      case 'response.output_text.done':
        if (streamedText.length === 0 && typeof event.text === 'string') streamedText = event.text;
        break;
      case 'response.output_item.added':
      case 'response.output_item.done':
        sawTool ||= isToolItem(event.item?.type);
        break;
      case 'response.completed':
        if (completed) throw safeError('returned an invalid event stream');
        if (sawTool) throw safeError('returned an unsupported tool call');
        output = completedOutput(event, streamedText);
        completed = true;
        break;
      case 'response.failed':
      case 'response.incomplete':
      case 'response.cancelled':
      case 'response.canceled':
      case 'error':
        throw safeError('did not complete');
      default:
        break;
    }
  }

  if (!completed) throw safeError('ended before completion');
  return output;
}

async function readBoundedResponse(response: Response): Promise<string> {
  if (!response.body) throw safeError('returned no event stream');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_RESPONSE_BYTES) {
        await reader.cancel().catch(() => undefined);
        throw safeError('exceeded the response size limit');
      }
      text += decoder.decode(value, { stream: true });
    }
    return text + decoder.decode();
  } catch (error) {
    if (error instanceof OpenAIOAuthFactsError) throw error;
    throw safeError('stream failed');
  } finally {
    reader.releaseLock();
  }
}

function parseStructuredFacts(text: string): string[] {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return [];
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return [];
  const record = value as Record<string, unknown>;
  if (Object.keys(record).length !== 1 || !Array.isArray(record.facts)
    || record.facts.length === 0
    || !record.facts.every(fact => typeof fact === 'string' && fact.trim().length > 0)) return [];
  return record.facts.map(fact => (fact as string).trim());
}

function oauthRequest(config: FactsConfig, artist: string, album: string, title: string): Record<string, unknown> {
  return {
    model: config.model,
    instructions: OPENAI_FACTS_FORMAT_INSTRUCTION,
    input: [{
      type: 'message',
      role: 'user',
      content: [{ type: 'input_text', text: buildFactsPrompt(config, artist, album, title) }],
    }],
    text: { format: { type: 'json_schema', ...OPENAI_FACTS_JSON_SCHEMA } },
    reasoning: { effort: 'low' },
    store: false,
    stream: true,
  };
}

export class OpenAIOAuthFactsProvider {
  constructor(
    private readonly config: FactsConfig,
    private readonly service: OAuthAccessService,
    private readonly connectionId: string,
    private readonly fetchImpl: Fetch = globalThis.fetch,
  ) {}

  async generateFacts(artist: string, album: string, title: string): Promise<string[]> {
    const access = await this.service.getAccess(this.connectionId);
    assertAccess(access, this.connectionId);
    try {
      return await this.generate(access, artist, album, title);
    } catch (error) {
      if (!(error instanceof OpenAIOAuthFactsHttpError) || error.status !== 401) throw error;
      const refreshed = await this.service.refreshAccess(access);
      assertAccess(refreshed, this.connectionId);
      return this.generate(refreshed, artist, album, title);
    }
  }

  private async generate(
    access: OpenAIOAuthAccess,
    artist: string,
    album: string,
    title: string,
  ): Promise<string[]> {
    let response: Response;
    try {
      response = await this.fetchImpl(OPENAI_OAUTH_RESPONSES_URL, {
        method: 'POST',
        redirect: 'error',
        headers: {
          'Accept': 'text/event-stream',
          'Authorization': `Bearer ${access.accessToken}`,
          'ChatGPT-Account-ID': access.accountId,
          'Content-Type': 'application/json',
          'originator': 'codex_cli_rs',
        },
        body: JSON.stringify(oauthRequest(this.config, artist, album, title)),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch {
      throw safeError('failed');
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new OpenAIOAuthFactsHttpError(response.status);
    }
    // The ChatGPT backend can stream SSE without a Content-Type header.
    const contentType = response.headers.get('content-type');
    if (contentType && !contentType.toLowerCase().startsWith('text/event-stream')) {
      await response.body?.cancel().catch(() => undefined);
      throw safeError('returned an invalid content type');
    }
    return parseStructuredFacts(parseSSE(await readBoundedResponse(response)));
  }
}
