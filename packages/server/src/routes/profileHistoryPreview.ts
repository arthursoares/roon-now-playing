import { Router } from 'express';
import { createReadStream } from 'node:fs';
import path from 'path';
import type {
  ProfileHistoryEvent,
  ProfileHistorySnapshot,
} from '@roon-screen-cover/shared';

const MAX_EVENTS = 24;
const MAX_SNAPSHOT_BYTES = 256 * 1024;
const ISO_TIMESTAMP = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;

export function isProfileHistoryPreviewEnabled(
  host: string,
  enabled = process.env.ROON_PREVIEW_PROFILE_HISTORY
): boolean {
  return enabled === 'true' && (host === '127.0.0.1' || host === '::1');
}

export function createProfileHistoryPreviewRouter(
  dataDir = process.env.DATA_DIR || './config'
): Router {
  const router = Router();
  const snapshotPath = path.join(dataDir, 'profile-history.json');

  router.get('/', async (_req, res) => {
    res.set('Cache-Control', 'no-store');

    try {
      const chunks: Buffer[] = [];
      // The inclusive end offset reads at most one byte past the accepted limit.
      for await (const chunk of createReadStream(snapshotPath, { end: MAX_SNAPSHOT_BYTES })) {
        chunks.push(chunk);
      }
      const content = Buffer.concat(chunks);
      if (content.byteLength > MAX_SNAPSHOT_BYTES) {
        res.status(503).json({ error: 'Profile history snapshot unavailable' });
        return;
      }

      const snapshot = parseSnapshot(JSON.parse(content.toString('utf8')));
      if (!snapshot) {
        res.status(503).json({ error: 'Profile history snapshot unavailable' });
        return;
      }

      res.json(snapshot);
    } catch (error) {
      const status = (error as NodeJS.ErrnoException).code === 'ENOENT' ? 404 : 503;
      res.status(status).json({ error: 'Profile history snapshot unavailable' });
    }
  });

  return router;
}

function parseSnapshot(value: unknown): ProfileHistorySnapshot | null {
  if (!isRecord(value) || !isTimestamp(value.capturedAt) || !Array.isArray(value.events)) {
    return null;
  }
  if (value.events.length > MAX_EVENTS) return null;
  if (value.profileLabel !== undefined && !isNonEmptyString(value.profileLabel)) return null;

  const events: ProfileHistoryEvent[] = [];
  for (const event of value.events) {
    if (
      !isRecord(event) ||
      !isTimestamp(event.playedAt) ||
      !isNonEmptyString(event.artist) ||
      !isNonEmptyString(event.title) ||
      (event.album !== undefined && !isNonEmptyString(event.album))
    ) return null;

    events.push({
      playedAt: event.playedAt,
      artist: event.artist,
      title: event.title,
      ...(event.album === undefined ? {} : { album: event.album }),
    });
  }

  return {
    capturedAt: value.capturedAt,
    ...(value.profileLabel === undefined ? {} : { profileLabel: value.profileLabel }),
    events: events.sort((left, right) => Date.parse(right.playedAt) - Date.parse(left.playedAt)),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isTimestamp(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const match = ISO_TIMESTAMP.exec(value);
  if (!match || !Number.isFinite(Date.parse(value))) return false;

  const [, yearText, monthText, dayText, hourText, minuteText, secondText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const hour = Number(hourText);
  const minute = Number(minuteText);
  const second = Number(secondText);
  if (hour > 23 || minute > 59 || second > 59) return false;

  const calendarDate = new Date(Date.UTC(year, month - 1, day));
  return calendarDate.getUTCFullYear() === year &&
    calendarDate.getUTCMonth() === month - 1 &&
    calendarDate.getUTCDate() === day;
}
