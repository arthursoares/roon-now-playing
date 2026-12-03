// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OPENAI_OAUTH_CALLBACK_URL } from '@roon-screen-cover/shared';
import {
  OpenAIOAuthError,
  OpenAIOAuthService,
  type OpenAIOAuthAccess,
} from './openaiOAuth.js';

const directories: string[] = [];

function temporaryDirectory(): string {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'roon-openai-oauth-'));
  directories.push(directory);
  return directory;
}

function jwt(claims: Record<string, unknown>): string {
  return `header.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.signature`;
}

function tokenResponse(overrides: Record<string, unknown> = {}): Response {
  return new Response(JSON.stringify({
    access_token: jwt({ exp: 4_000_000_000 }),
    refresh_token: 'refresh-1',
    id_token: jwt({
      email: 'listener@example.test',
      'https://api.openai.com/auth': {
        chatgpt_account_id: 'account-1',
        chatgpt_plan_type: 'plus',
      },
    }),
    ...overrides,
  }), { status: 200, headers: { 'content-type': 'application/json' } });
}

async function connect(service: OpenAIOAuthService, fetchMock: ReturnType<typeof vi.fn>) {
  fetchMock.mockResolvedValueOnce(tokenResponse());
  const attempt = await service.startLogin();
  const authorization = new URL(attempt.authorizationUrl);
  const state = authorization.searchParams.get('state');
  await service.completeLogin(
    attempt.attemptId,
    `${OPENAI_OAUTH_CALLBACK_URL}?code=authorization-code&state=${encodeURIComponent(state ?? '')}`,
  );
  return attempt;
}

afterEach(() => {
  vi.restoreAllMocks();
  for (const directory of directories.splice(0)) fs.rmSync(directory, { recursive: true, force: true });
});

describe('OpenAIOAuthService', () => {
  it('starts a headless PKCE flow without importing or spawning credentials', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const service = new OpenAIOAuthService({ directory: temporaryDirectory(), fetch: fetchMock });

    const attempt = await service.startLogin();
    const authorization = new URL(attempt.authorizationUrl);
    expect(authorization.origin).toBe('https://auth.openai.com');
    expect(authorization.pathname).toBe('/oauth/authorize');
    expect(authorization.searchParams.get('redirect_uri')).toBe(OPENAI_OAUTH_CALLBACK_URL);
    expect(authorization.searchParams.get('code_challenge_method')).toBe('S256');
    expect(authorization.searchParams.get('code_challenge')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(authorization.searchParams.get('state')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(attempt.attemptId).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(new Date(attempt.expiresAt).getTime()).toBeGreaterThan(Date.now());
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('requires the exact full callback URL and matching state while allowing a bad paste to be corrected', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const service = new OpenAIOAuthService({ directory: temporaryDirectory(), fetch: fetchMock });
    const attempt = await service.startLogin();
    const state = new URL(attempt.authorizationUrl).searchParams.get('state');

    await expect(service.completeLogin(attempt.attemptId, `authorization-code`)).rejects.toMatchObject({ code: 'invalid-attempt' });
    fetchMock.mockResolvedValueOnce(tokenResponse());
    await expect(service.completeLogin(attempt.attemptId,
      `${OPENAI_OAUTH_CALLBACK_URL}?code=authorization-code&state=${state}`)).resolves.toMatchObject({ state: 'signed-in' });
    expect(fetchMock).toHaveBeenCalledOnce();

    const wrongState = await service.startLogin();
    await expect(service.completeLogin(wrongState.attemptId,
      `${OPENAI_OAUTH_CALLBACK_URL}?code=authorization-code&state=wrong`)).rejects.toMatchObject({ code: 'invalid-attempt' });
    const correctState = new URL(wrongState.authorizationUrl).searchParams.get('state');
    fetchMock.mockResolvedValueOnce(tokenResponse());
    await expect(service.completeLogin(wrongState.attemptId,
      `${OPENAI_OAUTH_CALLBACK_URL}?code=authorization-code&state=${correctState}`)).resolves.toMatchObject({ state: 'signed-in' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('expires and cancels attempts as one-time capabilities', async () => {
    let now = 1_000;
    const service = new OpenAIOAuthService({ directory: temporaryDirectory(), now: () => now });
    const canceled = await service.startLogin();
    expect(await service.cancelLogin(canceled.attemptId)).toEqual({ state: 'signed-out', account: null });
    await expect(service.cancelLogin(canceled.attemptId)).resolves.toEqual({ state: 'signed-out', account: null });

    const expired = await service.startLogin();
    now = new Date(expired.expiresAt).getTime() + 1;
    await expect(service.cancelLogin(expired.attemptId)).resolves.toEqual({ state: 'signed-out', account: null });
    await expect(service.completeLogin(expired.attemptId,
      `${OPENAI_OAUTH_CALLBACK_URL}?code=x&state=y`)).rejects.toMatchObject({ code: 'invalid-attempt' });
  });

  it('exchanges the code server-side and persists only to a private atomic credential file', async () => {
    const directory = temporaryDirectory();
    const fetchMock = vi.fn<typeof fetch>();
    const service = new OpenAIOAuthService({ directory, fetch: fetchMock });
    await connect(service, fetchMock);

    expect(await service.getStatus()).toEqual({
      state: 'signed-in', account: { email: 'listener@example.test', planType: 'plus' },
    });
    const connectionId = await service.getConnectionId();
    expect(connectionId).toMatch(/^[0-9a-f-]{36}$/);
    expect(await service.getAccess(connectionId!)).toMatchObject({
      connectionId, accountId: 'account-1', accessToken: expect.stringMatching(/^header\./),
    });

    const request = fetchMock.mock.calls[0]![1] as RequestInit;
    expect(request.method).toBe('POST');
    expect(request.redirect).toBe('error');
    expect(request.signal).toBeInstanceOf(AbortSignal);
    expect(request.body).toBeInstanceOf(URLSearchParams);
    expect((request.body as URLSearchParams).get('code_verifier')).toMatch(/^[A-Za-z0-9_-]{86}$/);
    expect((request.body as URLSearchParams).get('redirect_uri')).toBe(OPENAI_OAUTH_CALLBACK_URL);

    const directoryMode = fs.statSync(directory).mode & 0o777;
    const authPath = path.join(directory, 'auth.json');
    const file = fs.statSync(authPath);
    expect(directoryMode).toBe(0o700);
    expect(file.isFile()).toBe(true);
    expect(file.mode & 0o777).toBe(0o600);
    expect(fs.readdirSync(directory)).toEqual(['auth.json']);

    const restored = new OpenAIOAuthService({ directory, fetch: fetchMock });
    expect(await restored.getStatus()).toEqual(await service.getStatus());
    expect(await restored.getConnectionId()).toBe(connectionId);
  });

  it('refuses credential directory and file symlinks without reading or overwriting their targets', async () => {
    const root = temporaryDirectory();
    const outside = temporaryDirectory();
    const linkedDirectory = path.join(root, 'linked');
    fs.symlinkSync(outside, linkedDirectory);
    const directoryService = new OpenAIOAuthService({ directory: linkedDirectory });
    await expect(directoryService.getStatus()).rejects.toMatchObject({ code: 'unavailable' });

    const fileDirectory = path.join(root, 'credentials');
    fs.mkdirSync(fileDirectory, { mode: 0o700 });
    const outsideFile = path.join(outside, 'outside.json');
    fs.writeFileSync(outsideFile, 'do-not-read-or-replace', { mode: 0o600 });
    fs.symlinkSync(outsideFile, path.join(fileDirectory, 'auth.json'));
    const fileService = new OpenAIOAuthService({ directory: fileDirectory });
    await expect(fileService.getStatus()).rejects.toMatchObject({ code: 'unavailable' });
    await expect(fileService.logout()).rejects.toMatchObject({ code: 'unavailable' });
    expect(fs.readFileSync(outsideFile, 'utf8')).toBe('do-not-read-or-replace');
  });

  it('refreshes expiring access, preserves an unrotated refresh token, and returns a newer concurrent access', async () => {
    const directory = temporaryDirectory();
    const fetchMock = vi.fn<typeof fetch>();
    const service = new OpenAIOAuthService({ directory, fetch: fetchMock, now: () => 10_000 });
    fetchMock.mockResolvedValueOnce(tokenResponse({ access_token: jwt({ exp: 1 }), refresh_token: 'refresh-original' }));
    const attempt = await service.startLogin();
    const state = new URL(attempt.authorizationUrl).searchParams.get('state');
    await service.completeLogin(attempt.attemptId, `${OPENAI_OAUTH_CALLBACK_URL}?code=x&state=${state}`);
    const connectionId = (await service.getConnectionId())!;

    fetchMock.mockResolvedValueOnce(tokenResponse({ access_token: jwt({ exp: 4_000_000_001 }), refresh_token: undefined }));
    const refreshed = await service.getAccess(connectionId);
    expect(refreshed.accessToken).toContain(Buffer.from(JSON.stringify({ exp: 4_000_000_001 })).toString('base64url'));
    const refreshRequest = fetchMock.mock.calls[1]![1] as RequestInit;
    expect(JSON.parse(String(refreshRequest.body))).toMatchObject({ grant_type: 'refresh_token', refresh_token: 'refresh-original' });

    const stale: OpenAIOAuthAccess = { ...refreshed, accessToken: 'rejected-old-access' };
    const callsBefore = fetchMock.mock.calls.length;
    expect(await service.refreshAccess(stale)).toEqual(refreshed);
    expect(fetchMock).toHaveBeenCalledTimes(callsBefore);
  });

  it('marks definitive refresh rejection for reauthentication without exposing response payloads', async () => {
    const directory = temporaryDirectory();
    const fetchMock = vi.fn<typeof fetch>();
    const service = new OpenAIOAuthService({ directory, fetch: fetchMock });
    await connect(service, fetchMock);
    const connectionId = (await service.getConnectionId())!;
    const previous = await service.getAccess(connectionId);
    fetchMock.mockResolvedValueOnce(new Response('private upstream token details', { status: 401 }));

    await expect(service.refreshAccess(previous)).rejects.toEqual(new OpenAIOAuthError('reauth-required'));
    expect(await service.getStatus()).toEqual({
      state: 'reauth-required', account: { email: 'listener@example.test', planType: 'plus' },
    });
    expect(await service.getConnectionId()).toBeNull();
    await expect(service.getAccess(connectionId)).rejects.toEqual(new OpenAIOAuthError('reauth-required'));
  });

  it('refuses to reuse a cache connection when refresh identifies a different account', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const service = new OpenAIOAuthService({ directory: temporaryDirectory(), fetch: fetchMock });
    await connect(service, fetchMock);
    const connectionId = (await service.getConnectionId())!;
    const previous = await service.getAccess(connectionId);
    fetchMock.mockResolvedValueOnce(tokenResponse({
      id_token: jwt({ 'https://api.openai.com/auth': { chatgpt_account_id: 'different-account' } }),
    }));

    await expect(service.refreshAccess(previous)).rejects.toEqual(new OpenAIOAuthError('reauth-required'));
    expect(await service.getConnectionId()).toBeNull();
    expect(await service.getStatus()).toMatchObject({ state: 'reauth-required' });
  });

  it('bounds abandoned attempts and token endpoint response bodies', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const service = new OpenAIOAuthService({ directory: temporaryDirectory(), fetch: fetchMock });
    const attempts = [];
    for (let index = 0; index < 9; index += 1) attempts.push(await service.startLogin());
    const oldestState = new URL(attempts[0]!.authorizationUrl).searchParams.get('state');
    await expect(service.completeLogin(attempts[0]!.attemptId,
      `${OPENAI_OAUTH_CALLBACK_URL}?code=x&state=${oldestState}`)).rejects.toMatchObject({ code: 'invalid-attempt' });

    const newest = attempts.at(-1)!;
    const newestState = new URL(newest.authorizationUrl).searchParams.get('state');
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ private: 'x'.repeat(300_000) }), { status: 200 }));
    await expect(service.completeLogin(newest.attemptId,
      `${OPENAI_OAUTH_CALLBACK_URL}?code=x&state=${newestState}`)).rejects.toMatchObject({ code: 'unavailable' });
  });

  it('serializes an in-flight refresh before logout so stale credentials cannot be rewritten', async () => {
    const directory = temporaryDirectory();
    const fetchMock = vi.fn<typeof fetch>();
    const service = new OpenAIOAuthService({ directory, fetch: fetchMock });
    await connect(service, fetchMock);
    const connectionId = (await service.getConnectionId())!;
    const previous = await service.getAccess(connectionId);
    let resolveRefresh!: (response: Response) => void;
    fetchMock.mockReturnValueOnce(new Promise(resolve => { resolveRefresh = resolve; }));

    const refresh = service.refreshAccess(previous);
    const logout = service.logout();
    resolveRefresh(tokenResponse({ access_token: jwt({ exp: 4_000_000_002 }) }));
    await refresh;
    expect(await logout).toEqual({ state: 'signed-out', account: null });
    expect(fs.existsSync(path.join(directory, 'auth.json'))).toBe(false);
    expect(await service.getConnectionId()).toBeNull();
  });

  it('uses only safe typed errors for unavailable storage and network failures', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockRejectedValue(new Error('secret token in transport failure'));
    const service = new OpenAIOAuthService({ directory: temporaryDirectory(), fetch: fetchMock });
    const attempt = await service.startLogin();
    const state = new URL(attempt.authorizationUrl).searchParams.get('state');
    let failure: unknown;
    try {
      await service.completeLogin(attempt.attemptId, `${OPENAI_OAUTH_CALLBACK_URL}?code=x&state=${state}`);
    } catch (error) {
      failure = error;
    }
    expect(failure).toEqual(new OpenAIOAuthError('unavailable'));
    expect(String(failure)).not.toMatch(/secret|transport|token/);
  });
});
