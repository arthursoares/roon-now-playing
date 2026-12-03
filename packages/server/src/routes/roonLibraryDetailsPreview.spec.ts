// @vitest-environment node

import express from 'express';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LibraryDetails } from '@roon-screen-cover/shared';
import type { RoonClient } from '../roon.js';
import type { LibraryPreviewTarget } from '../roonLibraryPreview.js';
import {
  createRoonLibraryDetailsPreviewRouter,
  isRoonLibraryDetailsPreviewEnabled,
  type LibraryPreviewReader,
} from './roonLibraryDetailsPreview.js';

describe('Roon library details preview route', () => {
  let server: Server | undefined;

  afterEach(async () => {
    if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = undefined;
  });

  it('is enabled only with an absolute SDK path on an exact loopback bind', () => {
    expect(isRoonLibraryDetailsPreviewEnabled('127.0.0.1', '/trusted/sdk/index.js')).toBe(true);
    expect(isRoonLibraryDetailsPreviewEnabled('::1', '/trusted/sdk/index.cjs')).toBe(true);
    expect(isRoonLibraryDetailsPreviewEnabled('0.0.0.0', '/trusted/sdk/index.js')).toBe(false);
    expect(isRoonLibraryDetailsPreviewEnabled('localhost', '/trusted/sdk/index.js')).toBe(false);
    expect(isRoonLibraryDetailsPreviewEnabled('127.0.0.1', './sdk/index.js')).toBe(false);
    expect(isRoonLibraryDetailsPreviewEnabled('127.0.0.1', '/trusted/sdk')).toBe(false);
    expect(isRoonLibraryDetailsPreviewEnabled('127.0.0.1', '')).toBe(false);
  });

  it('coalesces concurrent reads and returns validated details without caching', async () => {
    const current: LibraryPreviewTarget | null = target();
    let resolveRead!: (details: LibraryDetails | null) => void;
    const reader = vi.fn<LibraryPreviewReader>(() => new Promise(resolve => { resolveRead = resolve; }));
    const api = await startApi(() => current, reader);

    const first = fetch(`${api}/zone-a`);
    const second = fetch(`${api}/zone-a`);
    await vi.waitFor(() => expect(reader).toHaveBeenCalledTimes(1));
    expect(reader).toHaveBeenCalledWith('/trusted/sdk/index.js', current);
    resolveRead({ albumRating: 4.5, ratingSource: 'profile', trackHeart: 'none' });

    for (const response of await Promise.all([first, second])) {
      expect(response.status).toBe(200);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(await response.json()).toEqual({
        albumRating: 4.5,
        ratingSource: 'profile',
        trackHeart: 'none',
      });
    }
  });

  it.each([
    ['playback changes', { queueItemId: 43, title: 'Different track' }],
    ['the same Core reconnects', { connectionGeneration: 2 }],
  ] as const)('rejects a result if %s while the lookup is running', async (_label, change) => {
    let current: LibraryPreviewTarget | null = target();
    let resolveRead!: (details: LibraryDetails | null) => void;
    const reader = vi.fn<LibraryPreviewReader>(() => new Promise(resolve => { resolveRead = resolve; }));
    const api = await startApi(() => current, reader);

    const pending = fetch(`${api}/zone-a`);
    await vi.waitFor(() => expect(reader).toHaveBeenCalledTimes(1));
    current = target(change);
    resolveRead({ albumRating: 4, ratingSource: 'album', trackHeart: 'favorite' });

    const response = await pending;
    expect(response.status).toBe(409);
    const body = JSON.stringify(await response.json());
    expect(body).not.toContain('core-private');
    expect(body).not.toContain('zone-a');
  });

  it('uses a short per-playback cache and invalidates it for a new target', async () => {
    let current: LibraryPreviewTarget | null = target();
    const reader = vi.fn<LibraryPreviewReader>().mockResolvedValue({
      albumRating: null,
      ratingSource: null,
      trackHeart: 'banned',
    });
    const api = await startApi(() => current, reader);

    expect((await fetch(`${api}/zone-a`)).status).toBe(200);
    expect((await fetch(`${api}/zone-a`)).status).toBe(200);
    expect(reader).toHaveBeenCalledTimes(1);

    current = target({ queueItemId: 43, title: 'Next track' });
    expect((await fetch(`${api}/zone-a`)).status).toBe(200);
    expect(reader).toHaveBeenCalledTimes(2);
  });

  it('caps distinct in-flight reads while preserving same-key coalescing', async () => {
    const resolvers: Array<(details: LibraryDetails | null) => void> = [];
    const reader = vi.fn<LibraryPreviewReader>(() => new Promise(resolve => resolvers.push(resolve)));
    const api = await startApi(
      zoneId => target({ zoneId, queueItemId: Number(zoneId.slice(5)) }),
      reader,
    );

    const pending = Array.from({ length: 4 }, (_, index) => fetch(`${api}/zone-${index}`));
    await vi.waitFor(() => expect(reader).toHaveBeenCalledTimes(4));
    const capped = await fetch(`${api}/zone-4`);
    expect(capped.status).toBe(503);
    expect(reader).toHaveBeenCalledTimes(4);

    for (const resolve of resolvers) {
      resolve({ albumRating: 4, ratingSource: 'album', trackHeart: 'none' });
    }
    expect((await Promise.all(pending)).every(response => response.status === 200)).toBe(true);
  });

  it('returns generic unavailable responses for missing targets and invalid results', async () => {
    let current: LibraryPreviewTarget | null = null;
    const reader = vi.fn<LibraryPreviewReader>().mockResolvedValue({
      albumRating: 8,
      ratingSource: null,
      trackHeart: 'none',
    });
    const api = await startApi(() => current, reader);

    const missing = await fetch(`${api}/zone-a`);
    expect(missing.status).toBe(404);
    expect(reader).not.toHaveBeenCalled();

    current = target();
    const invalid = await fetch(`${api}/zone-a`);
    expect(invalid.status).toBe(503);
    expect(invalid.headers.get('cache-control')).toBe('no-store');
  });

  async function startApi(
    getTarget: (zoneId: string) => LibraryPreviewTarget | null,
    reader: LibraryPreviewReader
  ): Promise<string> {
    const app = express();
    const roonClient = { getLibraryPreviewTarget: getTarget } as RoonClient;
    app.use('/api/preview/roon/library-details', createRoonLibraryDetailsPreviewRouter({
      roonClient,
      sdkPath: '/trusted/sdk/index.js',
      reader,
    }));
    server = createServer(app);
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/preview/roon/library-details`;
  }
});

function target(overrides: {
  connectionGeneration?: number;
  zoneId?: string;
  queueItemId?: number;
  title?: string;
} = {}): LibraryPreviewTarget {
  return {
    host: 'private-host',
    coreId: 'core-private',
    connectionGeneration: overrides.connectionGeneration ?? 1,
    zoneId: overrides.zoneId ?? 'zone-a',
    queueItemId: overrides.queueItemId ?? 42,
    track: {
      title: overrides.title ?? 'Current track',
      artist: 'Artist',
      album: 'Album',
      duration_seconds: 180,
      artwork_key: 'artwork',
    },
  };
}
