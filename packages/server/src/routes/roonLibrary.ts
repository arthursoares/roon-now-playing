import { Router } from 'express';
import { createRequire } from 'node:module';
import type { LibraryDetails, LibraryDetailsResponse } from '@roon-screen-cover/shared';
import type { RoonClient } from '../roon.js';
import {
  readRoonLibraryDetails,
  type RoonLibraryTarget,
} from '../roonLibrary.js';

const MAX_ZONE_ID_LENGTH = 512;
const MAX_IN_FLIGHT_READS = 4;
const require = createRequire(import.meta.url);

export type RoonLibraryReader = (
  sdkPath: string,
  target: RoonLibraryTarget
) => Promise<LibraryDetails | null>;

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
}): Router {
  const router = Router();
  const reader = options.reader ?? readRoonLibraryDetails;
  const inFlight = new Map<string, Promise<LibraryDetails | null>>();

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
        lookup = reader(options.sdkPath, target).finally(() => {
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

  return {
    albumFavorite: value.albumFavorite,
    albumRating: value.albumRating,
    ratingSource: value.ratingSource,
    trackHeart: value.trackHeart,
  };
}
