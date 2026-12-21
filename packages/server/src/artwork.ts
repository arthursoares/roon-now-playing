import { Router, type Request, type Response } from 'express';
import { promises as fs } from 'fs';
import path from 'path';
import { createHash, randomUUID } from 'crypto';
import type { NowPlaying } from '@roon-screen-cover/shared';
import { RoonClient } from './roon.js';
import { logger } from './logger.js';

const CACHE_DIR = process.env.ARTWORK_CACHE_DIR || './cache';

type ArtworkSource = Pick<RoonClient, 'getArtwork'>;

// HTTP requests and cache warming share one Roon fetch per image key.
const inFlightFetches = new Map<string, Promise<Buffer | null>>();

// Roon's image callback may never fire; give up so the key can be requested again.
const ROON_FETCH_TIMEOUT_MS = 15_000;

function fetchRoonArtwork(roonClient: ArtworkSource, key: string): Promise<Buffer | null> {
  const pending = inFlightFetches.get(key);
  if (pending) return pending;

  let abandoned = false;
  let timer: NodeJS.Timeout | undefined;
  const request: Promise<Buffer | null> = new Promise((resolve, reject) => {
    const release = () => {
      clearTimeout(timer);
      if (inFlightFetches.get(key) === request) inFlightFetches.delete(key);
    };
    timer = setTimeout(() => {
      abandoned = true;
      release();
      logger.warn(`Timed out fetching artwork from Roon: ${key}`);
      resolve(null);
    }, ROON_FETCH_TIMEOUT_MS);

    void (async () => {
      logger.debug(`Fetching artwork from Roon: ${key}`);
      const artwork = await roonClient.getArtwork(key);
      // A late answer to an abandoned request must not write the cache or release a newer request.
      if (abandoned) return;
      clearTimeout(timer);
      if (artwork) await cacheArtwork(key, artwork);
      release();
      resolve(artwork ?? null);
    })().catch((error) => {
      if (abandoned) return;
      release();
      reject(error);
    });
  });
  inFlightFetches.set(key, request);
  return request;
}

async function isCached(key: string): Promise<boolean> {
  try {
    await fs.access(getCachePath(key));
    return true;
  } catch {
    return false;
  }
}

const WARMED_LIMIT = 1000;

export interface ArtworkWarmerOptions {
  now?: () => number;
  retryBaseMs?: number;
  retryMaxMs?: number;
}

/**
 * Populates the artwork disk cache for albums played through Roon, whether or not
 * a display is connected. Failures retry only on a later play update, after a
 * backoff, so an unavailable image cannot cause a request loop.
 */
export class ArtworkWarmer {
  private readonly done = new Set<string>();
  private readonly active = new Map<string, Promise<void>>();
  private readonly failures = new Map<string, { attempts: number; retryAt: number }>();
  private readonly now: () => number;
  private readonly retryBaseMs: number;
  private readonly retryMaxMs: number;

  constructor(private readonly roonClient: ArtworkSource, options: ArtworkWarmerOptions = {}) {
    this.now = options.now ?? Date.now;
    this.retryBaseMs = options.retryBaseMs ?? 30_000;
    this.retryMaxMs = options.retryMaxMs ?? 15 * 60_000;
  }

  /** Never rejects; resolves once any needed warming settles. */
  warm(nowPlaying: NowPlaying): Promise<void> {
    const track = nowPlaying.track;
    const key = track?.artwork_key;
    if (nowPlaying.state !== 'playing' || !key || !track.album?.trim() || track.album.trim().toLowerCase() === 'unknown album') {
      return Promise.resolve();
    }
    if (this.done.has(key)) return Promise.resolve();
    const running = this.active.get(key);
    if (running) return running;
    const failure = this.failures.get(key);
    if (failure && this.now() < failure.retryAt) return Promise.resolve();

    const task = this.run(key).finally(() => this.active.delete(key));
    this.active.set(key, task);
    return task;
  }

  private async run(key: string): Promise<void> {
    try {
      if (await isCached(key) || (await fetchRoonArtwork(this.roonClient, key) && await isCached(key))) {
        this.failures.delete(key);
        this.done.add(key);
        if (this.done.size > WARMED_LIMIT) this.done.delete(this.done.values().next().value as string);
        return;
      }
      this.recordFailure(key, 'artwork unavailable');
    } catch (error) {
      this.recordFailure(key, String(error));
    }
  }

  private recordFailure(key: string, reason: string): void {
    const attempts = (this.failures.get(key)?.attempts ?? 0) + 1;
    const delay = Math.min(this.retryBaseMs * 2 ** (attempts - 1), this.retryMaxMs);
    this.failures.delete(key);
    this.failures.set(key, { attempts, retryAt: this.now() + delay });
    if (this.failures.size > WARMED_LIMIT) this.failures.delete(this.failures.keys().next().value as string);
    logger.warn(`Failed to warm artwork ${key} (${reason}); retrying no sooner than ${Math.round(delay / 1000)}s`);
  }
}

export function createArtworkRouter(roonClient: RoonClient | null): Router {
  const router = Router();

  // Ensure cache directory exists
  ensureCacheDir().catch((err) => {
    logger.error(`Failed to create cache directory: ${err}`);
  });

  router.get('/artwork/:key', async (req: Request, res: Response) => {
    const keyParam = req.params.key;
    const key = Array.isArray(keyParam) ? keyParam[0] : keyParam;

    if (!key || key.length < 1) {
      res.status(400).send('Invalid artwork key');
      return;
    }

    try {
      // Try to serve from cache first
      const cachedPath = getCachePath(key);

      try {
        const cached = await fs.readFile(cachedPath);
        logger.debug(`Serving cached artwork: ${key}`);
        res.setHeader('Content-Type', 'image/jpeg');
        res.setHeader('Cache-Control', 'public, max-age=86400'); // 24 hours
        res.send(cached);
        return;
      } catch {
        // Not in cache, fetch from Roon
      }

      // When Roon is disabled, we can only serve cached artwork
      if (!roonClient) {
        res.status(404).send('Artwork not found');
        return;
      }

      // Fetch from Roon
      const artwork = await fetchRoonArtwork(roonClient, key);

      if (!artwork) {
        res.status(404).send('Artwork not found');
        return;
      }

      res.setHeader('Content-Type', 'image/jpeg');
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.send(artwork);
    } catch (error) {
      logger.error(`Error serving artwork: ${error}`);
      res.status(500).send('Internal server error');
    }
  });

  return router;
}

async function ensureCacheDir(): Promise<void> {
  await fs.mkdir(CACHE_DIR, { recursive: true });
}

function getCachePath(key: string): string {
  // Sanitize the key to prevent path traversal
  const sanitizedKey = key.replace(/[^a-zA-Z0-9_-]/g, '_');
  return path.join(CACHE_DIR, `${sanitizedKey}.jpg`);
}

export async function cacheArtwork(key: string, data: Buffer): Promise<void> {
  let temporary: string | null = null;
  try {
    await ensureCacheDir();
    const cachePath = getCachePath(key);
    // Readers and other writers only ever see a complete file: write privately, then rename into place.
    temporary = `${cachePath}.${process.pid}.${randomUUID()}.tmp`;
    await fs.writeFile(temporary, data);
    await fs.rename(temporary, cachePath);
    temporary = null;
    logger.debug(`Cached artwork: ${key}`);
  } catch (error) {
    logger.warn(`Failed to cache artwork: ${error}`);
    if (temporary) await fs.rm(temporary, { force: true }).catch(() => undefined);
  }
}

export async function cacheExternalArtwork(url: string): Promise<string | null> {
  try {
    // Generate a key from the URL
    const key = createHash('md5').update(url).digest('hex');
    const cachePath = getCachePath(key);

    // Check if already cached
    try {
      await fs.access(cachePath);
      logger.debug(`External artwork already cached: ${key}`);
      return key;
    } catch {
      // Not cached, continue to fetch
    }

    // Fetch the image
    logger.debug(`Fetching external artwork: ${url}`);
    const response = await fetch(url);

    if (!response.ok) {
      logger.warn(`Failed to fetch external artwork: ${response.status}`);
      return null;
    }

    const buffer = Buffer.from(await response.arrayBuffer());

    // Cache it
    await cacheArtwork(key, buffer);
    return key;
  } catch (error) {
    logger.error(`Error caching external artwork: ${error}`);
    return null;
  }
}

export async function cacheBase64Artwork(base64: string): Promise<string | null> {
  try {
    // Generate a key from the content
    const key = createHash('md5').update(base64).digest('hex');
    const cachePath = getCachePath(key);

    // Check if already cached
    try {
      await fs.access(cachePath);
      logger.debug(`Base64 artwork already cached: ${key}`);
      return key;
    } catch {
      // Not cached, continue
    }

    // Decode and cache
    const buffer = Buffer.from(base64, 'base64');
    await cacheArtwork(key, buffer);
    return key;
  } catch (error) {
    logger.error(`Error caching base64 artwork: ${error}`);
    return null;
  }
}
