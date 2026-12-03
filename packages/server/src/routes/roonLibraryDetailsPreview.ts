import { Router } from 'express';
import path from 'node:path';
import type { LibraryDetails } from '@roon-screen-cover/shared';
import type { RoonClient } from '../roon.js';
import {
  readRoonLibraryPreview,
  type LibraryPreviewTarget,
} from '../roonLibraryPreview.js';

const MAX_ZONE_ID_LENGTH = 512;
const MAX_IN_FLIGHT_READS = 4;
const DEFAULT_CACHE_TTL_MS = 1_500;

export type LibraryPreviewReader = (
  sdkPath: string,
  target: LibraryPreviewTarget
) => Promise<LibraryDetails | null>;

export function isRoonLibraryDetailsPreviewEnabled(
  host: string,
  sdkPath = process.env.ROON_PREVIEW_LIBRARY_SDK
): boolean {
  return (host === '127.0.0.1' || host === '::1') &&
    typeof sdkPath === 'string' &&
    path.isAbsolute(sdkPath) &&
    /\.(?:c?js)$/i.test(sdkPath);
}

export function createRoonLibraryDetailsPreviewRouter(options: {
  roonClient: RoonClient;
  sdkPath: string;
  reader?: LibraryPreviewReader;
  cacheTtlMs?: number;
}): Router {
  const router = Router();
  const reader = options.reader ?? readRoonLibraryPreview;
  const cacheTtlMs = options.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS;
  const inFlight = new Map<string, Promise<LibraryDetails | null>>();
  const cacheByZone = new Map<string, {
    key: string;
    expiresAt: number;
    details: LibraryDetails;
  }>();

  router.get('/:zoneId', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const zoneId = req.params.zoneId;
    if (typeof zoneId !== 'string' || !zoneId || zoneId.length > MAX_ZONE_ID_LENGTH) {
      res.status(400).json({ error: 'Invalid zone' });
      return;
    }

    const target = options.roonClient.getLibraryPreviewTarget(zoneId);
    if (!target || target.zoneId !== zoneId) {
      res.status(404).json({ error: 'Library details unavailable' });
      return;
    }

    const key = targetKey(target);
    const cached = cacheByZone.get(zoneId);
    if (cached?.key === key && cached.expiresAt > Date.now()) {
      if (!sameTarget(target, options.roonClient.getLibraryPreviewTarget(zoneId))) {
        res.status(409).json({ error: 'Playback changed' });
        return;
      }
      res.json(cached.details);
      return;
    }

    try {
      let lookup = inFlight.get(key);
      if (!lookup) {
        if (inFlight.size >= MAX_IN_FLIGHT_READS) {
          res.status(503).json({ error: 'Library details unavailable' });
          return;
        }
        lookup = reader(options.sdkPath, target).finally(() => {
          inFlight.delete(key);
        });
        inFlight.set(key, lookup);
      }

      const rawDetails = await lookup;
      const currentTarget = options.roonClient.getLibraryPreviewTarget(zoneId);
      const details = normalizeDetails(rawDetails);
      if (!sameTarget(target, currentTarget)) {
        res.status(409).json({ error: 'Playback changed' });
        return;
      }
      if (!details) {
        res.status(503).json({ error: 'Library details unavailable' });
        return;
      }

      cacheByZone.set(zoneId, {
        key,
        expiresAt: Date.now() + Math.max(0, cacheTtlMs),
        details,
      });
      res.json(details);
    } catch {
      res.status(503).json({ error: 'Library details unavailable' });
    }
  });

  return router;
}

function targetKey(target: LibraryPreviewTarget): string {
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
  expected: LibraryPreviewTarget,
  actual: LibraryPreviewTarget | null
): boolean {
  return !!actual && targetKey(expected) === targetKey(actual);
}

function normalizeDetails(value: LibraryDetails | null): LibraryDetails | null {
  if (!value) return null;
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
    !ratingValid ||
    !sourceValid ||
    !heartValid ||
    (value.albumRating === null) !== (value.ratingSource === null)
  ) return null;

  return {
    albumRating: value.albumRating,
    ratingSource: value.ratingSource,
    trackHeart: value.trackHeart,
  };
}
