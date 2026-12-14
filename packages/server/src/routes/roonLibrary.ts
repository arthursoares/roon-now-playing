import { Router } from 'express';
import { createRequire } from 'node:module';
import type { AudioQuality, DiscInfo, LibraryDetails, LibraryDetailsResponse } from '@roon-screen-cover/shared';
import { cacheExternalArtwork } from '../artwork.js';
import type { RoonClient } from '../roon.js';
import {
  readRoonLibraryDetails,
  type RoonLibraryRead,
  type RoonLibraryTarget,
} from '../roonLibrary.js';

const MAX_ZONE_ID_LENGTH = 512;
const MAX_IN_FLIGHT_READS = 4;
const DEFAULT_CORE_HTTP_PORT = 9330;
// Details never wait longer than this for a disc cover; a slow cover is picked up on a later read.
const DISC_ARTWORK_WAIT_MS = 1_500;
const AUDIO_SOURCES = new Set(['library', 'qobuz', 'tidal', 'streaming']);
const require = createRequire(import.meta.url);

export type RoonLibraryReader = (
  sdkPath: string,
  target: RoonLibraryTarget
) => Promise<RoonLibraryRead | null>;

/** Caches an image URL and returns its /api/artwork key. */
export type ArtworkCacher = (url: string) => Promise<string | null>;

export function resolveRoonLibrarySdk(
  roonEnabled: boolean,
  resolve: (specifier: string) => string = require.resolve,
): string | null {
  if (!roonEnabled) return null;
  try {
    return resolve('roon-internal-api');
  } catch {
    return null;
  }
}

export function createRoonLibraryRouter(options: {
  roonClient: Pick<RoonClient, 'getLibraryTarget'>;
  sdkPath: string;
  reader?: RoonLibraryReader;
  cacheArtwork?: ArtworkCacher;
}): Router {
  const router = Router();
  const reader = options.reader ?? readRoonLibraryDetails;
  const cacheArtwork = boundedArtworkCacher(options.cacheArtwork ?? cacheExternalArtwork);
  const inFlight = new Map<string, Promise<RoonLibraryRead | null>>();

  router.get('/:zoneId', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const zoneId = req.params.zoneId;
    if (typeof zoneId !== 'string' || !zoneId || zoneId.length > MAX_ZONE_ID_LENGTH) {
      res.status(400).json({ error: 'Invalid zone' });
      return;
    }

    const target = options.roonClient.getLibraryTarget(zoneId);
    if (!target || target.zoneId !== zoneId) {
      res.status(404).json({ error: 'Library details unavailable' });
      return;
    }

    const key = targetKey(target);

    try {
      let lookup = inFlight.get(key);
      if (!lookup) {
        if (inFlight.size >= MAX_IN_FLIGHT_READS) {
          res.status(503).json({ error: 'Library details unavailable' });
          return;
        }
        lookup = reader(options.sdkPath, target).then((read) => withDiscArtwork(read, target, cacheArtwork)).finally(() => {
          inFlight.delete(key);
        });
        inFlight.set(key, lookup);
      }

      const rawDetails = await lookup;
      const currentTarget = options.roonClient.getLibraryTarget(zoneId);
      const details = normalizeDetails(rawDetails);
      if (!sameTarget(target, currentTarget)) {
        res.status(409).json({ error: 'Playback changed' });
        return;
      }
      if (!details) {
        res.status(503).json({ error: 'Library details unavailable' });
        return;
      }

      res.json({ track: target.track, details } satisfies LibraryDetailsResponse);
    } catch {
      res.status(503).json({ error: 'Library details unavailable' });
    }
  });

  return router;
}

function targetKey(target: RoonLibraryTarget): string {
  return JSON.stringify([
    target.host,
    target.coreId,
    target.connectionGeneration,
    target.zoneId,
    target.queueItemId ?? null,
    target.track.title,
    target.track.artist,
    target.track.album,
    target.track.duration_seconds,
  ]);
}

function sameTarget(
  expected: RoonLibraryTarget,
  actual: RoonLibraryTarget | null
): boolean {
  return !!actual && targetKey(expected) === targetKey(actual);
}

/**
 * Waits at most DISC_ARTWORK_WAIT_MS for a cover, and never starts a second download of
 * a URL that is still in progress, so a stalled Core image can't hold the read slots.
 */
function boundedArtworkCacher(cacheArtwork: ArtworkCacher): ArtworkCacher {
  const pending = new Map<string, Promise<string | null>>();
  return async (url) => {
    let download = pending.get(url);
    if (!download) {
      download = cacheArtwork(url).catch(() => null).finally(() => pending.delete(url));
      pending.set(url, download);
    }
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        download,
        new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), DISC_ARTWORK_WAIT_MS); }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  };
}

/** Swap the disc's internal image key for a cached artwork key the displays can load. */
async function withDiscArtwork(
  read: RoonLibraryRead | null,
  target: RoonLibraryTarget,
  cacheArtwork: ArtworkCacher,
): Promise<RoonLibraryRead | null> {
  if (!read?.disc || !read.discImageKey || !/^[A-Za-z0-9_-]+$/.test(read.discImageKey)) return read;
  const host = target.host.includes(':') && !target.host.startsWith('[') ? `[${target.host}]` : target.host;
  const url = `http://${host}:${target.port ?? DEFAULT_CORE_HTTP_PORT}/image/${read.discImageKey}.jpg`;
  const artworkKey = await cacheArtwork(url).catch(() => null);
  return { ...read, disc: { ...read.disc, artworkKey } };
}

function positiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function nullable<T>(value: T | null | undefined, valid: (value: T) => boolean): T | null | undefined {
  if (value === null || value === undefined) return null;
  return valid(value) ? value : undefined;
}

function normalizeQuality(value: AudioQuality | null | undefined): AudioQuality | null {
  if (!value || typeof value !== 'object') return null;
  const source = nullable(value.source, (item) => AUDIO_SOURCES.has(item));
  const format = nullable(value.format, (item) => typeof item === 'string' && item.length > 0 && item.length <= 32);
  const sampleRate = nullable(value.sampleRate, positiveInteger);
  const bitDepth = nullable(value.bitDepth, (item) => positiveInteger(item) && item <= 64);
  if (source === undefined || format === undefined || sampleRate === undefined || bitDepth === undefined) return null;
  return { source, format, sampleRate, bitDepth };
}

function normalizeDisc(value: DiscInfo | null | undefined): DiscInfo | null {
  if (!value || typeof value !== 'object' || !positiveInteger(value.number)) return null;
  const count = nullable(value.count, positiveInteger);
  const title = nullable(value.title, (item) => typeof item === 'string' && item.length <= 500);
  const artworkKey = nullable(value.artworkKey, (item) => typeof item === 'string' && /^[A-Za-z0-9_-]+$/.test(item));
  if (count === undefined || title === undefined || artworkKey === undefined) return null;
  return { number: value.number, count, title, artworkKey };
}

function normalizeDetails(value: LibraryDetails | null): LibraryDetails | null {
  if (!value) return null;
  const favoriteValid = value.albumFavorite === null || typeof value.albumFavorite === 'boolean';
  const ratingValid = value.albumRating === null ||
    (Number.isFinite(value.albumRating) &&
      value.albumRating >= 0 &&
      value.albumRating <= 5 &&
      Number.isInteger(value.albumRating * 2));
  const sourceValid = value.ratingSource === null ||
    value.ratingSource === 'profile' ||
    value.ratingSource === 'album';
  const heartValid = value.trackHeart === null ||
    value.trackHeart === 'favorite' ||
    value.trackHeart === 'none' ||
    value.trackHeart === 'banned';
  if (
    !favoriteValid ||
    !ratingValid ||
    !sourceValid ||
    !heartValid ||
    (value.albumRating === null) !== (value.ratingSource === null)
  ) return null;

  const quality = normalizeQuality(value.quality);
  const disc = normalizeDisc(value.disc);
  return {
    albumFavorite: value.albumFavorite,
    albumRating: value.albumRating,
    ratingSource: value.ratingSource,
    trackHeart: value.trackHeart,
    ...(quality ? { quality } : {}),
    ...(disc ? { disc } : {}),
  };
}
