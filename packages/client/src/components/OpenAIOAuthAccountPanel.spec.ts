import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, nextTick, type App } from 'vue';
import OpenAIOAuthAccountPanel from './OpenAIOAuthAccountPanel.vue';

const signedOut = { state: 'signed-out', account: null };
const signedIn = { state: 'signed-in', account: { email: 'listener@example.com', planType: 'plus' } };
const attempt = {
  attemptId: 'attempt-1',
  authorizationUrl: 'https://auth.openai.com/oauth/authorize?client_id=client&redirect_uri=http%3A%2F%2Flocalhost%3A1455%2Fauth%2Fcallback',
  expiresAt: '2030-01-02T12:30:00.000Z',
};

function response(payload: unknown, ok = true): Pick<Response, 'ok' | 'status' | 'json'> {
  return { ok, status: ok ? 200 : 400, json: async () => payload };
}

describe('OpenAIOAuthAccountPanel', () => {
  let app: App;
  let host: HTMLDivElement;
  const fetchMock = vi.fn();

  function button(label: string): HTMLButtonElement {
    const element = [...host.querySelectorAll('button')].find(item => item.textContent?.trim() === label);
    expect(element, label).toBeDefined();
    return element as HTMLButtonElement;
  }

  async function mount(initialStatus: unknown = signedOut): Promise<void> {
    fetchMock.mockImplementation(async (url: string) => {
      if (url === '/api/openai-oauth/account') return response(initialStatus);
      return response(signedOut);
    });
    vi.stubGlobal('fetch', fetchMock);
    host = document.createElement('div');
    document.body.append(host);
    app = createApp(OpenAIOAuthAccountPanel);
    app.mount(host);
    await vi.waitFor(() => expect(host.textContent).not.toContain('Checking account status'));
  }

  beforeEach(() => fetchMock.mockReset());
  afterEach(() => {
    app?.unmount();
    host?.remove();
    vi.unstubAllGlobals();
  });

  it('loads status when mounted and describes the connection as experimental and separate from API keys', async () => {
    await mount();

    expect(fetchMock).toHaveBeenCalledWith('/api/openai-oauth/account', expect.objectContaining({ signal: expect.any(AbortSignal) }));
    expect(fetchMock.mock.calls.map(([url]) => url)).not.toContain(undefined);
    expect(host.textContent).toContain('Experimental');
    expect(host.textContent).toContain('separate from an OpenAI API key');
    expect(host.textContent).toContain('Save Configuration');
  });

  it('starts authorization, accepts a full callback URL, and clears it immediately on submit', async () => {
    await mount();
    let finishComplete: ((value: Pick<Response, 'ok' | 'status' | 'json'>) => void) | undefined;
    const completeResponse = new Promise<Pick<Response, 'ok' | 'status' | 'json'>>(resolve => { finishComplete = resolve; });
    fetchMock.mockImplementation(async (url: string) => {
      if (url === '/api/openai-oauth/login') return response(attempt);
      if (url === '/api/openai-oauth/login/complete') return completeResponse;
      return response(signedOut);
    });

    button('Sign in with ChatGPT').click();
    await vi.waitFor(() => expect(host.querySelector<HTMLAnchorElement>('.authorization-link')?.href).toBe(attempt.authorizationUrl));
    const input = host.querySelector<HTMLInputElement>('#openai-oauth-callback-url')!;
    const callbackUrl = 'http://localhost:1455/auth/callback?code=secret-code&state=state-1';
    input.value = callbackUrl;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await nextTick();

    button('Complete connection').click();
    await nextTick();

    expect(input.value).toBe('');
    expect(fetchMock).toHaveBeenCalledWith('/api/openai-oauth/login/complete', expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ attemptId: 'attempt-1', callbackUrl }),
    }));
    finishComplete!(response(signedIn));
    await vi.waitFor(() => expect(host.textContent).toContain('listener@example.com'));
  });

  it('clears the callback URL on cancel and sends only the attempt ID', async () => {
    await mount();
    let finishCancel: ((value: Pick<Response, 'ok' | 'status' | 'json'>) => void) | undefined;
    const cancelResponse = new Promise<Pick<Response, 'ok' | 'status' | 'json'>>(resolve => { finishCancel = resolve; });
    fetchMock.mockImplementation(async (url: string) => {
      if (url === '/api/openai-oauth/login') return response(attempt);
      if (url === '/api/openai-oauth/login/cancel') return cancelResponse;
      return response(signedOut);
    });

    button('Sign in with ChatGPT').click();
    await vi.waitFor(() => expect(host.querySelector('#openai-oauth-callback-url')).not.toBeNull());
    const input = host.querySelector<HTMLInputElement>('#openai-oauth-callback-url')!;
    input.value = 'http://localhost:1455/auth/callback?code=do-not-retain';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await nextTick();

    button('Cancel').click();
    await nextTick();

    expect(input.value).toBe('');
    expect(fetchMock).toHaveBeenCalledWith('/api/openai-oauth/login/cancel', expect.objectContaining({
      body: JSON.stringify({ attemptId: 'attempt-1' }),
    }));
    finishCancel!(response(signedOut));
    await vi.waitFor(() => expect(host.textContent).toContain('No OpenAI subscription is connected'));
  });

  it('does not render a server-supplied authorization URL from an unrecognized origin', async () => {
    await mount();
    fetchMock.mockResolvedValue(response({ ...attempt, authorizationUrl: 'https://example.com/oauth/authorize' }));

    button('Sign in with ChatGPT').click();

    await vi.waitFor(() => expect(host.textContent).toContain('unrecognized authorization address'));
    expect(host.querySelector('.authorization-link')).toBeNull();
  });

  it('shows account identity and supports reconnecting an expired connection', async () => {
    await mount({ state: 'reauth-required', account: signedIn.account });
    fetchMock.mockResolvedValue(response(attempt));

    expect(host.textContent).toContain('Reconnect required');
    expect(host.textContent).toContain('listener@example.com');
    button('Reconnect').click();

    await vi.waitFor(() => expect(host.querySelector('#openai-oauth-callback-url')).not.toBeNull());
  });
});
