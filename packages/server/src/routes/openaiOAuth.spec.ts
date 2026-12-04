// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { OpenAIOAuthError } from '../openaiOAuth.js';
import { createOpenAIOAuthRouter } from './openaiOAuth.js';

const status = { state: 'signed-out' as const, account: null };
const attempt = {
  attemptId: 'attempt-1', authorizationUrl: 'https://auth.openai.com/oauth/authorize?safe=yes',
  expiresAt: '2030-01-01T00:00:00.000Z',
};

describe('OpenAI OAuth routes', () => {
  let server: Server | undefined;
  const service = {
    getStatus: vi.fn(async () => status),
    startLogin: vi.fn(async () => attempt),
    completeLogin: vi.fn(async () => status),
    cancelLogin: vi.fn(async () => status),
    logout: vi.fn(async () => status),
  };

  afterEach(async () => {
    if (server) await new Promise<void>(resolve => server!.close(() => resolve()));
    server = undefined;
    vi.clearAllMocks();
  });

  async function start(): Promise<string> {
    const app = express();
    app.use(express.json());
    app.use('/api/openai-oauth', createOpenAIOAuthRouter(service));
    server = createServer(app);
    await new Promise<void>(resolve => server!.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/openai-oauth`;
  }

  const headers = { 'content-type': 'application/json' };

  it('exposes the bounded account operations with no-store and no-referrer headers', async () => {
    const base = await start();
    const account = await fetch(`${base}/account`);
    expect(await account.json()).toEqual(status);
    expect(account.headers.get('cache-control')).toBe('no-store');
    expect(account.headers.get('referrer-policy')).toBe('no-referrer');

    expect(await (await fetch(`${base}/login`, { method: 'POST', headers, body: '{}' })).json()).toEqual(attempt);
    await fetch(`${base}/login/complete`, {
      method: 'POST', headers, body: JSON.stringify({ attemptId: 'attempt-1', callbackUrl: 'http://localhost:1455/auth/callback?code=x&state=y' }),
    });
    await fetch(`${base}/login/cancel`, { method: 'POST', headers, body: JSON.stringify({ attemptId: 'attempt-1' }) });
    await fetch(`${base}/logout`, { method: 'POST', headers, body: '{}' });
    expect(service.completeLogin).toHaveBeenCalledWith('attempt-1', 'http://localhost:1455/auth/callback?code=x&state=y');
    expect(service.cancelLogin).toHaveBeenCalledWith('attempt-1');
    expect(service.logout).toHaveBeenCalledOnce();
  });

  it.each(['/account', '/login', '/login/complete', '/login/cancel', '/logout'])('rejects foreign browser origins on %s', async endpoint => {
    const base = await start();
    const response = await fetch(`${base}${endpoint}`, {
      method: endpoint === '/account' ? 'GET' : 'POST',
      headers: { ...headers, origin: 'https://foreign.example' }, body: endpoint === '/account' ? undefined : '{}',
    });
    expect(response.status).toBe(403);
  });

  it.each([
    ['/login', { arbitrary: true }], ['/logout', { arbitrary: true }], ['/login', []],
    ['/login/complete', {}], ['/login/complete', { attemptId: '', callbackUrl: 'x' }],
    ['/login/complete', { attemptId: 'a', callbackUrl: '' }],
    ['/login/complete', { attemptId: 'a', callbackUrl: 'x', secret: 'private' }],
    ['/login/cancel', {}], ['/login/cancel', { attemptId: '' }], ['/login/cancel', { attemptId: 'a', extra: true }],
  ])('rejects unexpected or invalid payloads on %s', async (endpoint, body) => {
    const base = await start();
    const response = await fetch(`${base}${endpoint}`, { method: 'POST', headers, body: JSON.stringify(body) });
    expect(response.status).toBe(400);
    for (const method of Object.values(service)) expect(method).not.toHaveBeenCalled();
  });

  it.each([
    ['invalid-attempt', 400], ['not-connected', 409], ['reauth-required', 409], ['unavailable', 503],
  ] as const)('maps %s to a static safe response', async (code, expectedStatus) => {
    service.completeLogin.mockRejectedValueOnce(new OpenAIOAuthError(code));
    const base = await start();
    const response = await fetch(`${base}/login/complete`, {
      method: 'POST', headers,
      body: JSON.stringify({ attemptId: 'attempt-1', callbackUrl: 'private callback payload' }),
    });
    expect(response.status).toBe(expectedStatus);
    expect(await response.text()).not.toMatch(/private callback|token|payload/i);
  });

  it('does not expose unexpected error details', async () => {
    service.startLogin.mockRejectedValueOnce(new Error('secret upstream response and token'));
    const base = await start();
    const response = await fetch(`${base}/login`, { method: 'POST', headers, body: '{}' });
    expect(response.status).toBe(503);
    expect(await response.text()).not.toMatch(/secret|upstream|token/i);
  });
});
