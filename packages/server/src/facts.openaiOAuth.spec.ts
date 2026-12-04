import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FactsConfig } from '@roon-screen-cover/shared';
import type { FactsCache } from './factsCache.js';
import { createFactsRouter } from './facts.js';

const mocks = vi.hoisted(() => ({
  config: {} as FactsConfig,
  directory: '',
  cache: undefined as FactsCache | undefined,
  generate: vi.fn(),
  apiGenerate: vi.fn(),
}));
vi.mock('./factsConfig.js', async importOriginal => ({
  ...await importOriginal<typeof import('./factsConfig.js')>(),
  FactsConfigStore: class {
    get() { return { ...mocks.config }; }
    update(updates: Partial<FactsConfig>) { Object.assign(mocks.config, updates); }
  },
}));
vi.mock('./factsCache.js', async importOriginal => {
  const { FactsCache } = await importOriginal<typeof import('./factsCache.js')>();
  return { FactsCache: class extends FactsCache {
    constructor() {
      super(path.join(mocks.directory, 'facts-cache.json'));
      mocks.cache = this;
    }
  } };
});
vi.mock('./openaiOAuthFacts.js', () => ({
  OpenAIOAuthFactsProvider: class {
    generateFacts = mocks.generate;
  },
}));
vi.mock('./llm.js', () => ({ createLLMProvider: () => ({ generateFacts: mocks.apiGenerate }) }));

describe('direct OpenAI subscription facts routes', () => {
  let server: Server;
  let base: string;
  const account = {
    getConnectionId: vi.fn<() => Promise<string | null>>(),
    getAccess: vi.fn(),
    refreshAccess: vi.fn(),
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    Object.assign(mocks.config, {
      provider: 'openai_oauth', apiKey: 'existing-api-key', model: 'gpt-6-luna',
      factsCount: 5, rotationInterval: 25, prompt: 'Music facts',
    });
    account.getConnectionId.mockReset().mockResolvedValue('connection-a');
    mocks.generate.mockReset().mockResolvedValue(['Subscription fact']);
    mocks.directory = await mkdtemp(path.join(tmpdir(), 'roon-oauth-facts-test-'));
    const app = express();
    app.use(express.json());
    const options = { openaiOAuth: account };
    app.use('/api', createFactsRouter(options));
    server = await new Promise<Server>((resolve, reject) => {
      const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
      listener.once('error', reject);
    });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  });

  afterEach(async () => {
    await new Promise<void>(resolve => server?.close(() => resolve()));
    await mocks.cache?.flush();
    await rm(mocks.directory, { recursive: true, force: true });
  });

  function post(endpoint = '/facts', body: unknown = { artist: 'Artist', album: 'Album', title: 'Title' }, origin?: string) {
    return fetch(base + endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(origin ? { Origin: origin } : {}) },
      body: JSON.stringify(body),
    });
  }

  it('uses the subscription without an API-key fallback and scopes cache hits to the connection', async () => {
    const first = await post();
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({ facts: ['Subscription fact'], cached: false });
    expect(await (await post()).json()).toMatchObject({ facts: ['Subscription fact'], cached: true });
    expect(mocks.generate).toHaveBeenCalledOnce();

    account.getConnectionId.mockResolvedValue('connection-b');
    mocks.generate.mockResolvedValue(['Different connection fact']);
    expect(await (await post()).json()).toMatchObject({ facts: ['Different connection fact'], cached: false });
    expect(mocks.generate).toHaveBeenCalledTimes(2);
    expect(mocks.apiGenerate).not.toHaveBeenCalled();
  });

  it('rejects signed-out requests before returning cached facts or using an existing API key', async () => {
    expect((await post()).status).toBe(200);
    account.getConnectionId.mockResolvedValue(null);
    const response = await post();
    expect(response.status).toBe(503);
    expect(JSON.stringify(await response.json())).toContain('Connect');
    expect(mocks.generate).toHaveBeenCalledOnce();
    expect(mocks.apiGenerate).not.toHaveBeenCalled();
  });

  it('discards generation that completes after a connection changes', async () => {
    mocks.generate.mockImplementationOnce(async () => {
      account.getConnectionId.mockResolvedValue('connection-b');
      return ['Superseded fact'];
    });
    const response = await post();
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain('Superseded fact');
    account.getConnectionId.mockResolvedValue('connection-a');
    expect(await (await post()).json()).toMatchObject({ facts: ['Subscription fact'], cached: false });
  });

  it('uses the direct provider for testing and blocks cross-origin requests', async () => {
    expect((await post('/facts/test', undefined, 'https://other.example')).status).toBe(403);
    expect(mocks.generate).not.toHaveBeenCalled();
    const response = await post('/facts/test');
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ facts: ['Subscription fact'] });
  });

  it('does not expose or overwrite the saved API key while using the subscription', async () => {
    const config = await (await fetch(base + '/facts/config')).json();
    expect(config).toMatchObject({ provider: 'openai_oauth', apiKey: '', hasApiKey: false });
    const response = await post('/facts/config', { provider: 'openai_oauth', apiKey: '' });
    expect(response.status).toBe(200);
    expect(mocks.config.apiKey).toBe('existing-api-key');

    const switchBack = await post('/facts/config', { provider: 'openai', apiKey: config.apiKey });
    expect(switchBack.status).toBe(200);
    expect(mocks.config.apiKey).toBe('existing-api-key');

    expect((await post('/facts/config', { apiKey: '' })).status).toBe(200);
    expect(mocks.config.apiKey).toBe('');
  });
});
