// @vitest-environment node

import express from 'express';
import { createServer, type Server } from 'http';
import { type AddressInfo } from 'net';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createProfileHistoryPreviewRouter,
  isProfileHistoryPreviewEnabled,
} from './profileHistoryPreview.js';

describe('profile history preview route', () => {
  let server: Server | undefined;
  let dataDir: string | undefined;

  afterEach(async () => {
    if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
    if (dataDir) fs.rmSync(dataDir, { recursive: true, force: true });
    server = undefined;
    dataDir = undefined;
  });

  it('is enabled only by the explicit flag on a loopback host', () => {
    expect(isProfileHistoryPreviewEnabled('127.0.0.1', 'true')).toBe(true);
    expect(isProfileHistoryPreviewEnabled('::1', 'true')).toBe(true);
    expect(isProfileHistoryPreviewEnabled('0.0.0.0', 'true')).toBe(false);
    expect(isProfileHistoryPreviewEnabled('192.168.1.10', 'true')).toBe(false);
    expect(isProfileHistoryPreviewEnabled('127.0.0.1', 'false')).toBe(false);
    expect(isProfileHistoryPreviewEnabled('127.0.0.1', '')).toBe(false);
  });

  it('returns a validated bounded snapshot without caching or unknown fields', async () => {
    const api = await startApi();
    const events = Array.from({ length: 24 }, (_, index) => ({
      playedAt: `2026-12-03T${String(index).padStart(2, '0')}:00:00Z`,
      artist: `Artist ${index}`,
      title: `Title ${index}`,
      ...(index === 0 ? { album: 'Album', privateField: 'not returned' } : {}),
    }));
    writeSnapshot({
      capturedAt: '2026-12-03T23:59:59Z',
      profileLabel: 'Local profile',
      events,
      unknown: 'not returned',
    });

    const response = await fetch(api);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const snapshot = await response.json() as {
      capturedAt: string;
      profileLabel: string;
      events: Array<Record<string, unknown>>;
    };
    expect(snapshot.capturedAt).toBe('2026-12-03T23:59:59Z');
    expect(snapshot.profileLabel).toBe('Local profile');
    expect(snapshot.events).toHaveLength(24);
    expect(snapshot.events[0]).toEqual({
      playedAt: '2026-12-03T23:00:00Z',
      artist: 'Artist 23',
      title: 'Title 23',
    });
    expect(snapshot.events[23]).toEqual({
      playedAt: '2026-12-03T00:00:00Z',
      artist: 'Artist 0',
      title: 'Title 0',
      album: 'Album',
    });
    expect(snapshot).not.toHaveProperty('unknown');
  });

  it('returns 404 for a missing snapshot without exposing its path', async () => {
    const api = await startApi();
    const response = await fetch(api);
    expect(response.status).toBe(404);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(JSON.stringify(await response.json())).not.toContain(dataDir!);
  });

  it.each([
    ['malformed JSON', '{'],
    ['oversized snapshot', {
      capturedAt: '2026-12-03T23:00:00Z',
      events: [],
      ignored: 'x'.repeat(256 * 1024),
    }],
    ['invalid capture timestamp', { capturedAt: 'yesterday', events: [] }],
    ['invalid event timestamp', {
      capturedAt: '2026-12-03T23:00:00Z',
      events: [{ playedAt: '2026-12-03', artist: 'Artist', title: 'Title' }],
    }],
    ['impossible calendar timestamp', {
      capturedAt: '2026-02-31T23:00:00Z',
      events: [],
    }],
    ['missing required event text', {
      capturedAt: '2026-12-03T23:00:00Z',
      events: [{ playedAt: '2026-12-03T22:00:00Z', artist: '', title: 'Title' }],
    }],
    ['more than 24 events', {
      capturedAt: '2026-12-03T23:00:00Z',
      events: Array.from({ length: 25 }, () => ({
        playedAt: '2026-12-03T22:00:00Z',
        artist: 'Artist',
        title: 'Title',
      })),
    }],
  ])('returns 503 for %s', async (_label, payload) => {
    const api = await startApi();
    if (typeof payload === 'string') {
      fs.writeFileSync(snapshotPath(), payload);
    } else {
      writeSnapshot(payload);
    }

    const response = await fetch(api);
    expect(response.status).toBe(503);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(JSON.stringify(await response.json())).not.toContain(dataDir!);
  });

  async function startApi(): Promise<string> {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'roon-profile-history-'));
    const app = express();
    app.use('/api/preview/roon/profile-history', createProfileHistoryPreviewRouter(dataDir));
    server = createServer(app);
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;
    return `http://127.0.0.1:${port}/api/preview/roon/profile-history`;
  }

  function writeSnapshot(snapshot: unknown): void {
    fs.writeFileSync(snapshotPath(), JSON.stringify(snapshot));
  }

  function snapshotPath(): string {
    return path.join(dataDir!, 'profile-history.json');
  }
});
