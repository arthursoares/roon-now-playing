import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import fs, { promises as fsPromises } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer, get as httpGet, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import type { NowPlaying } from '@roon-screen-cover/shared';
import type { RoonClient } from './roon.js';

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'roon-artwork-'));
process.env.ARTWORK_CACHE_DIR = directory;
afterAll(() => fs.rmSync(directory, { recursive: true, force: true }));

const { ArtworkWarmer, cacheArtwork, createArtworkRouter } = await import('./artwork.js');

function leftoverTemps(): string[] {
  return fs.readdirSync(directory).filter((name) => !name.endsWith('.jpg'));
}

describe('cacheArtwork atomic writes', () => {
  afterEach(() => vi.restoreAllMocks());

  it('writes through a unique temporary file and renames it into place', async () => {
    const key = freshKey();
    const writes: string[] = [];
    const original = fsPromises.writeFile.bind(fsPromises);
    vi.spyOn(fsPromises, 'writeFile').mockImplementation(async (file, ...rest) => {
      writes.push(String(file));
      return original(file, ...(rest as [never]));
    });

    await Promise.all([cacheArtwork(key, Buffer.from('one')), cacheArtwork(key, Buffer.from('two'))]);

    const finalPath = path.join(directory, `${key}.jpg`);
    expect(writes).toHaveLength(2);
    expect(new Set(writes).size).toBe(2);
    for (const written of writes) expect(written).not.toBe(finalPath);
    expect(['one', 'two']).toContain(fs.readFileSync(finalPath, 'utf8'));
    expect(leftoverTemps()).toEqual([]);
  });

  it('keeps the previous complete file readable until the replacement is renamed', async () => {
    const key = freshKey();
    const finalPath = path.join(directory, `${key}.jpg`);
    fs.writeFileSync(finalPath, 'old-complete');
    let reachRename!: () => void;
    const reached = new Promise<void>((resolve) => { reachRename = resolve; });
    let proceed!: () => void;
    const gate = new Promise<void>((resolve) => { proceed = resolve; });
    const rename = fsPromises.rename.bind(fsPromises);
    vi.spyOn(fsPromises, 'rename').mockImplementation(async (from, to) => {
      reachRename();
      await gate;
      return rename(from, to);
    });

    const writing = cacheArtwork(key, Buffer.from('new-complete'));
    await reached;
    expect(fs.readFileSync(finalPath, 'utf8')).toBe('old-complete');
    proceed();
    await writing;
    expect(fs.readFileSync(finalPath, 'utf8')).toBe('new-complete');
    expect(leftoverTemps()).toEqual([]);
  });

  it.each(['writeFile', 'rename'] as const)('cleans up the temporary file when %s fails', async (step) => {
    const key = freshKey();
    const finalPath = path.join(directory, `${key}.jpg`);
    fs.writeFileSync(finalPath, 'old-complete');
    if (step === 'rename') {
      vi.spyOn(fsPromises, 'rename').mockRejectedValue(new Error('disk full'));
    } else {
      const original = fsPromises.writeFile.bind(fsPromises);
      vi.spyOn(fsPromises, 'writeFile').mockImplementation(async (file) => {
        await original(file, 'partial');
        throw new Error('disk full');
      });
    }

    await expect(cacheArtwork(key, Buffer.from('new-complete'))).resolves.toBeUndefined();
    expect(fs.readFileSync(finalPath, 'utf8')).toBe('old-complete');
    expect(leftoverTemps()).toEqual([]);
  });
});

const image = Buffer.from('jpeg-bytes');
let counter = 0;
function freshKey(): string {
  return `cover-${process.pid}-${counter++}`;
}

function playing(key: string | null, overrides: Partial<NowPlaying> = {}): NowPlaying {
  return {
    zone_id: 'room', state: 'playing', seek_position: 0,
    track: { title: 'Song', artist: 'Artist', album: 'Album', artwork_key: key, duration_seconds: 100 },
    ...overrides,
  };
}

// Real I/O only: fake timers must not interfere with the HTTP client or the file system.
async function untilCalled(mock: { mock: { calls: unknown[] } }, count: number): Promise<void> {
  for (let attempt = 0; mock.mock.calls.length < count; attempt++) {
    if (attempt > 1_000) throw new Error(`expected ${count} calls, saw ${mock.mock.calls.length}`);
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
}

function status(url: string): Promise<number> {
  return new Promise((resolve, reject) => {
    httpGet(url, (response) => {
      response.resume();
      response.on('end', () => resolve(response.statusCode ?? 0));
    }).on('error', reject);
  });
}

describe('Roon artwork fetch timeout', () => {
  afterEach(() => vi.useRealTimers());

  it('releases an unresolved fetch after 15s, retries later, and never writes a late stale result', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    let now = 0;
    const resolvers: Array<(value: Buffer) => void> = [];
    const getArtwork = vi.fn(() => new Promise<Buffer>((resolve) => { resolvers.push(resolve); }));
    const warmer = new ArtworkWarmer({ getArtwork }, { now: () => now, retryBaseMs: 1_000 });
    const key = freshKey();
    const cached = path.join(directory, `${key}.jpg`);

    const first = warmer.warm(playing(key));
    await untilCalled(getArtwork, 1);
    await vi.advanceTimersByTimeAsync(14_999);
    expect(getArtwork).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    await first;
    expect(vi.getTimerCount()).toBe(0);

    // Backoff first, then a fresh Roon request is allowed.
    await warmer.warm(playing(key));
    expect(getArtwork).toHaveBeenCalledTimes(1);
    now += 1_000;
    const retry = warmer.warm(playing(key));
    await untilCalled(getArtwork, 2);

    // The abandoned request answering late neither writes the cache nor releases the retry's slot.
    resolvers[0](Buffer.from('stale'));
    for (let turn = 0; turn < 50; turn++) await new Promise<void>((resolve) => setImmediate(resolve));
    expect(fs.existsSync(cached)).toBe(false);
    void warmer.warm(playing(key)); // joins the in-flight retry instead of starting a third request
    expect(getArtwork).toHaveBeenCalledTimes(2);

    resolvers[1](Buffer.from('fresh'));
    await retry;
    expect(fs.readFileSync(cached, 'utf8')).toBe('fresh');
    expect(vi.getTimerCount()).toBe(0);
    expect(leftoverTemps()).toEqual([]);
  });

  it('serves a 404 from the route when Roon never answers, then works on the next request', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const getArtwork = vi.fn<(key: string) => Promise<Buffer>>()
      .mockImplementationOnce(() => new Promise<Buffer>(() => {}))
      .mockResolvedValue(image);
    const app = express();
    app.use('/api', createArtworkRouter({ getArtwork } as unknown as RoonClient));
    const server: Server = createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const key = freshKey();
      const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/artwork/${key}`;
      const hanging = status(url);
      await untilCalled(getArtwork, 1);
      await vi.advanceTimersByTimeAsync(15_000);
      expect(await hanging).toBe(404);
      expect(await status(url)).toBe(200);
      expect(getArtwork).toHaveBeenCalledTimes(2);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

describe('ArtworkWarmer', () => {
  it('caches the cover of a played album without any display', async () => {
    const getArtwork = vi.fn(async () => image);
    const key = freshKey();
    await new ArtworkWarmer({ getArtwork }).warm(playing(key));
    expect(getArtwork).toHaveBeenCalledExactlyOnceWith(key);
    expect(fs.readFileSync(path.join(directory, `${key}.jpg`))).toEqual(image);
  });

  it('does not look up the same album again, including concurrent and seek updates', async () => {
    const getArtwork = vi.fn(async () => image);
    const warmer = new ArtworkWarmer({ getArtwork });
    const key = freshKey();
    await Promise.all([warmer.warm(playing(key)), warmer.warm(playing(key))]);
    await warmer.warm(playing(key, { seek_position: 40 }));
    expect(getArtwork).toHaveBeenCalledTimes(1);
  });

  it('reuses an existing cache file after a restart', async () => {
    const key = freshKey();
    fs.writeFileSync(path.join(directory, `${key}.jpg`), image);
    const getArtwork = vi.fn(async () => image);
    await new ArtworkWarmer({ getArtwork }).warm(playing(key));
    expect(getArtwork).not.toHaveBeenCalled();
  });

  it('ignores paused/stopped playback, missing artwork or album metadata', async () => {
    const getArtwork = vi.fn(async () => image);
    const warmer = new ArtworkWarmer({ getArtwork });
    await warmer.warm(playing(freshKey(), { state: 'paused' }));
    await warmer.warm(playing(freshKey(), { state: 'stopped' }));
    await warmer.warm(playing(null));
    await warmer.warm(playing(freshKey(), { track: null }));
    const unknown = playing(freshKey());
    unknown.track!.album = 'Unknown Album';
    await warmer.warm(unknown);
    const blank = playing(freshKey());
    blank.track!.album = ' ';
    await warmer.warm(blank);
    expect(getArtwork).not.toHaveBeenCalled();
  });

  it('retries failures only after a backoff and then stops once cached', async () => {
    let now = 1_000;
    const getArtwork = vi.fn<(key: string) => Promise<Buffer | null>>()
      .mockResolvedValueOnce(null)
      .mockRejectedValueOnce(new Error('core offline'))
      .mockResolvedValue(image);
    const warmer = new ArtworkWarmer({ getArtwork }, { now: () => now, retryBaseMs: 100, retryMaxMs: 150 });
    const key = freshKey();

    await warmer.warm(playing(key));
    await warmer.warm(playing(key)); // still backing off
    expect(getArtwork).toHaveBeenCalledTimes(1);

    now += 100;
    await warmer.warm(playing(key)); // second attempt rejects; delay doubles but is capped at 150
    expect(getArtwork).toHaveBeenCalledTimes(2);
    now += 149;
    await warmer.warm(playing(key));
    expect(getArtwork).toHaveBeenCalledTimes(2);

    now += 1;
    await warmer.warm(playing(key));
    expect(getArtwork).toHaveBeenCalledTimes(3);
    await warmer.warm(playing(key));
    expect(getArtwork).toHaveBeenCalledTimes(3);
    expect(fs.existsSync(path.join(directory, `${key}.jpg`))).toBe(true);
  });

  it('shares one Roon fetch between the HTTP artwork route and cache warming', async () => {
    let release!: (value: Buffer) => void;
    const getArtwork = vi.fn(() => new Promise<Buffer>((resolve) => { release = resolve; }));
    const app = express();
    app.use('/api', createArtworkRouter({ getArtwork } as unknown as RoonClient));
    const server: Server = createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const key = freshKey();
      const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/artwork/${key}`;
      const request = fetch(url);
      await vi.waitFor(() => expect(getArtwork).toHaveBeenCalledTimes(1));
      const warming = new ArtworkWarmer({ getArtwork }).warm(playing(key));
      release(image);
      await warming;
      const response = await request;
      expect(response.status).toBe(200);
      expect(Buffer.from(await response.arrayBuffer())).toEqual(image);
      expect(getArtwork).toHaveBeenCalledTimes(1);
      expect(leftoverTemps()).toEqual([]);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
