// @vitest-environment node

import express from 'express';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LibraryDetails } from '@roon-screen-cover/shared';
import type { RoonLibraryTarget } from '../roonLibrary.js';
import {
  createRoonLibraryRouter,
  resolveRoonLibrarySdk,
  type ArtworkCacher,
  type RoonLibraryReader,
} from './roonLibrary.js';

describe('Roon library details route', () => {
  let server: Server | undefined;

  afterEach(async () => {
    if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = undefined;
  });

  it('does not resolve the SDK with Roon disabled and tolerates a missing bundle', () => {
    const resolve = vi.fn(() => '/trusted/sdk/index.js');
    expect(resolveRoonLibrarySdk(false, resolve)).toBeNull();
    expect(resolve).not.toHaveBeenCalled();
    expect(resolveRoonLibrarySdk(true, resolve)).toBe('/trusted/sdk/index.js');
    expect(resolve).toHaveBeenCalledExactlyOnceWith('roon-internal-api');
    expect(resolveRoonLibrarySdk(true, () => { throw new Error('SDK missing'); })).toBeNull();
  });

  it('coalesces concurrent reads and returns validated details without caching', async () => {
    const current: RoonLibraryTarget | null = target();
    let resolveRead!: (details: LibraryDetails | null) => void;
    const reader = vi.fn<RoonLibraryReader>(() => new Promise(resolve => { resolveRead = resolve; }));
    const api = await startApi(() => current, reader);

    const first = fetch(`${api}/zone-a`);
    const second = fetch(`${api}/zone-a`);
    await vi.waitFor(() => expect(reader).toHaveBeenCalledTimes(1));
    expect(reader).toHaveBeenCalledWith('/trusted/sdk/index.js', current);
    resolveRead({ albumFavorite: true, albumRating: 4.5, ratingSource: 'profile', trackHeart: 'none' });

    for (const response of await Promise.all([first, second])) {
      expect(response.status).toBe(200);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(await response.json()).toEqual({
        track: current.track,
        details: { albumFavorite: true, albumRating: 4.5, ratingSource: 'profile', trackHeart: 'none' },
      });
    }
  });

  it.each([
    ['playback changes', { queueItemId: 43, title: 'Different track' }],
    ['the same Core reconnects', { connectionGeneration: 2 }],
  ] as const)('rejects a result if %s while the lookup is running', async (_label, change) => {
    let current: RoonLibraryTarget | null = target();
    let resolveRead!: (details: LibraryDetails | null) => void;
    const reader = vi.fn<RoonLibraryReader>(() => new Promise(resolve => { resolveRead = resolve; }));
    const api = await startApi(() => current, reader);

    const pending = fetch(`${api}/zone-a`);
    await vi.waitFor(() => expect(reader).toHaveBeenCalledTimes(1));
    current = target(change);
    resolveRead({ albumFavorite: false, albumRating: 4, ratingSource: 'album', trackHeart: 'favorite' });

    const response = await pending;
    expect(response.status).toBe(409);
    const body = JSON.stringify(await response.json());
    expect(body).not.toContain('core-private');
    expect(body).not.toContain('zone-a');
  });

  it('passes on the quality and caches the disc cover from the Core without exposing its key', async () => {
    const current = { ...target(), port: 9330 };
    const reader = vi.fn<RoonLibraryReader>(async () => ({
      albumFavorite: null, albumRating: null, ratingSource: null, trackHeart: null,
      quality: { source: 'qobuz', format: 'Flac', sampleRate: 96000, bitDepth: 24 },
      disc: { number: 3, count: 4, title: 'Sessions and Demos', artworkKey: null },
      discImageKey: 'akghcaaa',
    }));
    const cacheArtwork = vi.fn<ArtworkCacher>(async () => 'cached123');
    const api = await startApi(() => current, reader, cacheArtwork);

    const response = await fetch(`${api}/zone-a`);
    expect(response.status).toBe(200);
    expect(cacheArtwork).toHaveBeenCalledExactlyOnceWith('http://private-host:9330/image/akghcaaa.jpg');
    const body = await response.json();
    expect(body.details).toMatchObject({
      quality: { source: 'qobuz', format: 'Flac', sampleRate: 96000, bitDepth: 24 },
      disc: { number: 3, count: 4, title: 'Sessions and Demos', artworkKey: 'cached123' },
    });
    expect(JSON.stringify(body)).not.toContain('akghcaaa');
  });

  it('answers without the disc cover when the cover download stalls, and keeps read slots free', async () => {
    const reader = vi.fn<RoonLibraryReader>(async () => ({
      albumFavorite: false, albumRating: 4, ratingSource: 'album', trackHeart: 'none',
      disc: { number: 2, count: 2, title: null, artworkKey: null },
      discImageKey: 'stalled',
    }));
    // Every zone plays the same disc, whose cover never finishes downloading.
    const cacheArtwork = vi.fn<ArtworkCacher>(() => new Promise(() => {}));
    const api = await startApi(
      zoneId => target({ zoneId, queueItemId: Number(zoneId.slice(5)) }),
      reader,
      cacheArtwork,
    );

    const started = Date.now();
    const responses = await Promise.all(Array.from({ length: 4 }, (_, index) => fetch(`${api}/zone-${index}`)));
    expect(Date.now() - started).toBeLessThan(3_000);
    expect(responses.map(response => response.status)).toEqual([200, 200, 200, 200]);
    const body = await responses[0].json();
    expect(body.details).toMatchObject({ albumRating: 4, disc: { number: 2, artworkKey: null } });
    // The one stalled download is shared rather than started again for each zone.
    expect(cacheArtwork).toHaveBeenCalledTimes(1);

    // All four read slots are free again for a fifth zone.
    const later = await fetch(`${api}/zone-5`);
    expect(later.status).toBe(200);
  });

  it('drops malformed quality and disc values but keeps the rest', async () => {
    const reader = vi.fn<RoonLibraryReader>(async () => ({
      albumFavorite: true, albumRating: 4, ratingSource: 'album', trackHeart: 'none',
      quality: { source: 'cassette', format: 'Flac', sampleRate: 44100, bitDepth: 16 } as never,
      disc: { number: 0, count: 2, title: null, artworkKey: null },
      discImageKey: '../escape',
    }));
    const cacheArtwork = vi.fn<ArtworkCacher>(async () => 'never');
    const api = await startApi(() => target(), reader, cacheArtwork);

    const body = await (await fetch(`${api}/zone-a`)).json();
    expect(cacheArtwork).not.toHaveBeenCalled();
    expect(body.details).toEqual({ albumFavorite: true, albumRating: 4, ratingSource: 'album', trackHeart: 'none' });
  });

  it('reads fresh profile details on sequential requests for the same playback', async () => {
    const current = target();
    const reader = vi.fn<RoonLibraryReader>()
      .mockResolvedValueOnce({ albumFavorite: true, albumRating: 5, ratingSource: 'profile', trackHeart: 'favorite' })
      .mockResolvedValueOnce({ albumFavorite: false, albumRating: null, ratingSource: null, trackHeart: 'none' });
    const api = await startApi(() => current, reader);

    for (const albumFavorite of [true, false]) {
      const response = await fetch(`${api}/zone-a`);
      expect(response.status).toBe(200);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(await response.json()).toMatchObject({ details: { albumFavorite } });
    }
    expect(reader).toHaveBeenCalledTimes(2);
  });

  it('caps distinct in-flight reads while preserving same-key coalescing', async () => {
    const resolvers: Array<(details: LibraryDetails | null) => void> = [];
    const reader = vi.fn<RoonLibraryReader>(() => new Promise(resolve => resolvers.push(resolve)));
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
      resolve({ albumFavorite: false, albumRating: 4, ratingSource: 'album', trackHeart: 'none' });
    }
    expect((await Promise.all(pending)).every(response => response.status === 200)).toBe(true);
  });

  it.each([
    { albumFavorite: false, albumRating: 8, ratingSource: null, trackHeart: 'none' },
    { albumFavorite: 'false', albumRating: 4, ratingSource: 'album', trackHeart: 'none' },
  ])('returns generic unavailable responses for missing targets and invalid results (%j)', async (result) => {
    let current: RoonLibraryTarget | null = null;
    const reader = vi.fn<RoonLibraryReader>().mockResolvedValue(result as LibraryDetails);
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
    getTarget: (zoneId: string) => RoonLibraryTarget | null,
    reader: RoonLibraryReader,
    cacheArtwork?: ArtworkCacher,
  ): Promise<string> {
    const app = express();
    app.use('/api/roon/library-details', createRoonLibraryRouter({
      roonClient: { getLibraryTarget: getTarget },
      sdkPath: '/trusted/sdk/index.js',
      reader,
      cacheArtwork,
    }));
    server = createServer(app);
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/roon/library-details`;
  }
});

function target(overrides: {
  connectionGeneration?: number;
  zoneId?: string;
  queueItemId?: number;
  title?: string;
} = {}): RoonLibraryTarget {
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
