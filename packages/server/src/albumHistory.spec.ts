import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ALBUM_HISTORY_LIMIT, getAlbumId, type NowPlaying } from '@roon-screen-cover/shared';
import { AlbumHistoryStore } from './albumHistory.js';

describe('AlbumHistoryStore', () => {
  let directory: string;
  let file: string;
  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'roon-albums-'));
    file = path.join(directory, 'album-history.json');
  });
  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(directory, { recursive: true, force: true });
  });

  function playing(album: string, zone = 'living-room'): NowPlaying {
    return {
      zone_id: zone, state: 'playing', seek_position: 0,
      track: { title: 'First track', artist: 'Artist', album, artwork_key: `cover-${album}`, duration_seconds: 180 },
    };
  }

  it('keeps the most recent distinct albums in each zone and restores them from disk', () => {
    const store = new AlbumHistoryStore(file);
    const total = ALBUM_HISTORY_LIMIT + 3;
    for (let i = 0; i < total; i++) store.record(playing(`Album ${i}`), i + 1);
    store.record(playing('Kitchen album', 'kitchen'), 500);

    const restored = new AlbumHistoryStore(file);
    expect(ALBUM_HISTORY_LIMIT).toBeGreaterThanOrEqual(120);
    expect(restored.get('living-room')).toHaveLength(ALBUM_HISTORY_LIMIT);
    expect(restored.get('living-room').map((album) => album.album)).toEqual(
      Array.from({ length: ALBUM_HISTORY_LIMIT }, (_, i) => `Album ${total - 1 - i}`),
    );
    expect(restored.get('kitchen').map((album) => album.album)).toEqual(['Kitchen album']);
    expect(restored.get('unseen')).toEqual([]);
  });

  it('keeps one entry per album when a compilation reports a different artist per track', () => {
    const store = new AlbumHistoryStore(file);
    const first = playing('Compilation');
    first.track!.artist = 'Artist A';
    first.track!.artwork_key = 'shared-cover';
    expect(store.record(first, 1)).toBe(true);
    store.record(playing('Other'), 2);

    const second = playing('Compilation');
    second.track!.artist = 'Artist B';
    second.track!.artwork_key = 'shared-cover';
    expect(store.record(second, 3)).toBe(true);
    const third = playing('Compilation');
    third.track!.artist = 'Artist C';
    third.track!.artwork_key = 'shared-cover';
    const write = vi.spyOn(fs, 'writeFileSync');
    expect(store.record(third, 4)).toBe(false);
    expect(write).not.toHaveBeenCalled();

    const albums = store.get('living-room');
    expect(albums.map((album) => album.album)).toEqual(['Compilation', 'Other']);
    expect(albums[0]).toMatchObject({ artist: 'Artist A', artwork_key: 'shared-cover', last_played_at: 3 });
  });

  it('merges entries that share an artwork key and keeps the latest usable artwork', () => {
    const store = new AlbumHistoryStore(file);
    const original = playing('Album');
    original.track!.artwork_key = 'old-cover';
    store.record(original, 1);
    const other = playing('Album');
    other.track!.artist = 'Other artist';
    other.track!.artwork_key = 'new-cover';
    store.record(other, 2);
    expect(store.get('living-room')).toHaveLength(2);

    // Same album, refreshed cover that the same-titled entry already uses: collapse into one.
    const refreshed = playing('Album');
    refreshed.track!.artwork_key = 'new-cover';
    expect(store.record(refreshed, 3)).toBe(true);
    expect(store.get('living-room')).toEqual([
      expect.objectContaining({ album: 'Album', artwork_key: 'new-cover', last_played_at: 3 }),
    ]);

    // A missing artwork key never erases a usable one.
    const missing = playing('Album');
    missing.track!.artwork_key = null;
    store.record(missing, 4);
    expect(store.get('living-room')[0].artwork_key).toBe('new-cover');
    expect(new AlbumHistoryStore(file).get('living-room')).toHaveLength(1);
  });

  it('never restores one artwork key on two entries, keeping the most recent entry', () => {
    const entry = (artist: string, album: string, artwork_key: string | null, last_played_at: number) =>
      ({ id: 'stale', artist, album, artwork_key, last_played_at });
    fs.writeFileSync(file, JSON.stringify({
      // A has no key yet, B has K, and an older A also carries K.
      newer: [entry('A', 'Album', null, 9), entry('B', 'Album', 'K', 8), entry('A', 'Album', 'K', 7)],
      // The cover-sharing entry is already the most recent one.
      older: [entry('B', 'Album', 'K', 9), entry('A', 'Album', null, 8), entry('A', 'Album', 'K', 7)],
      // Different covers for the same album keep the most recent entry's own key.
      differing: [entry('A', 'Album', 'J', 9), entry('B', 'Album', 'K', 8), entry('A', 'Album', 'K', 7)],
    }));
    const restored = new AlbumHistoryStore(file);
    const summary = (zone: string) => restored.get(zone).map((a) => [a.artist, a.artwork_key, a.last_played_at]);
    expect(summary('newer')).toEqual([['A', 'K', 9]]);
    expect(summary('older')).toEqual([['B', 'K', 9]]);
    expect(summary('differing')).toEqual([['A', 'J', 9], ['B', 'K', 8]]);
    for (const zone of ['newer', 'older', 'differing']) {
      const keys = restored.get(zone).map((a) => a.artwork_key).filter(Boolean);
      expect(new Set(keys).size).toBe(keys.length);
    }
  });

  it('normalizes legacy fields on load: trims names, skips Unknown Album, blank keys become null', () => {
    fs.writeFileSync(file, JSON.stringify({
      room: [
        { id: 'a', artist: '  Artist  ', album: '  Album  ', artwork_key: '   ', last_played_at: 5 },
        { id: 'b', artist: 'Artist', album: ' unknown ALBUM ', artwork_key: 'k', last_played_at: 4 },
        { id: 'c', artist: 'Other', album: 'Record', artwork_key: '', last_played_at: 3 },
        { id: 'd', artist: 'Artist', album: 'Album', artwork_key: 'late-key', last_played_at: 2 },
      ],
    }));
    const albums = new AlbumHistoryStore(file).get('room');
    expect(albums).toEqual([
      { id: getAlbumId('Artist', 'Album'), artist: 'Artist', album: 'Album', artwork_key: 'late-key', last_played_at: 5 },
      { id: getAlbumId('Other', 'Record'), artist: 'Other', album: 'Record', artwork_key: null, last_played_at: 3 },
    ]);
  });

  it('treats a blank incoming artwork key as missing', () => {
    const store = new AlbumHistoryStore(file);
    const update = playing('One');
    update.track!.artwork_key = 'real';
    store.record(update, 1);
    update.track!.artwork_key = '  ';
    expect(store.record(update, 2)).toBe(false);
    expect(store.get('living-room')[0].artwork_key).toBe('real');
  });

  it('restores older files, collapsing duplicate albums and keeping non-duplicates', () => {
    fs.writeFileSync(file, JSON.stringify({
      room: [
        { id: 'legacy', artist: 'Artist A', album: 'Compilation', artwork_key: null, last_played_at: 9 },
        { id: 'x', artist: 'Artist B', album: 'Compilation', artwork_key: 'cover', last_played_at: 8 },
        { id: 'y', artist: 'Artist C', album: 'Compilation Reissue', artwork_key: 'cover', last_played_at: 7 },
        { id: 'z', artist: 'artist a', album: ' compilation ', artwork_key: 'other', last_played_at: 6 },
        { id: 'w', artist: 'Solo', album: 'Record', artwork_key: null, last_played_at: 5 },
      ],
    }));
    const albums = new AlbumHistoryStore(file).get('room');
    expect(albums.map((album) => [album.artist, album.album, album.artwork_key])).toEqual([
      ['Artist A', 'Compilation', 'other'],
      ['Artist B', 'Compilation', 'cover'],
      // Same cover but a different title is a different album, so it is not folded away.
      ['Artist C', 'Compilation Reissue', 'cover'],
      ['Solo', 'Record', null],
    ]);
  });

  it('keeps distinct album titles that share a generic artwork key, live and after restart', () => {
    const store = new AlbumHistoryStore(file);
    for (const [index, album] of ['One', 'Two', 'Three'].entries()) {
      const update = playing(album);
      update.track!.artist = `Artist ${index}`;
      update.track!.artwork_key = 'generic-placeholder';
      expect(store.record(update, index + 1)).toBe(true);
    }
    const titles = (history: AlbumHistoryStore) => history.get('living-room').map((a) => [a.album, a.artwork_key]);
    const expected = [['Three', 'generic-placeholder'], ['Two', 'generic-placeholder'], ['One', 'generic-placeholder']];
    expect(titles(store)).toEqual(expected);
    expect(titles(new AlbumHistoryStore(file))).toEqual(expected);

    // Replaying an existing title only reorders it; the others survive.
    const again = playing(' TWO ');
    again.track!.artist = 'Artist 1';
    again.track!.artwork_key = 'generic-placeholder';
    store.record(again, 4);
    expect(new AlbumHistoryStore(file).get('living-room').map((a) => a.album)).toEqual(['TWO', 'Three', 'One']);
  });

  it('keeps distinct titles that share a generic key in files written before this rule', () => {
    const entry = (artist: string, album: string, last_played_at: number) =>
      ({ id: 'stale', artist, album, artwork_key: 'generic', last_played_at });
    fs.writeFileSync(file, JSON.stringify({
      room: [entry('A', 'One', 5), entry('B', 'Two', 4), entry('C', 'Two', 3), entry('A', 'One', 2)],
    }));
    expect(new AlbumHistoryStore(file).get('room').map((a) => [a.artist, a.album])).toEqual([['A', 'One'], ['B', 'Two']]);
  });

  it('does not duplicate an album or write on every track/seek update', () => {
    const store = new AlbumHistoryStore(file);
    store.record(playing('One'), 100);
    const write = vi.spyOn(fs, 'writeFileSync');
    const nextTrack = playing('One');
    nextTrack.track!.title = 'Second track';
    nextTrack.seek_position = 54;
    expect(store.record(nextTrack, 200)).toBe(false);
    expect(write).not.toHaveBeenCalled();
    expect(store.get('living-room')).toHaveLength(1);
    expect(store.get('living-room')[0].last_played_at).toBe(100);
  });

  it('moves a returning album to the front without duplicates', () => {
    const store = new AlbumHistoryStore(file);
    store.record(playing('One'), 1);
    store.record(playing('Two'), 2);
    const repeated = playing(' one ');
    repeated.track!.artist = ' artist ';
    store.record(repeated, 3);
    expect(store.get('living-room').map((album) => album.album)).toEqual(['one', 'Two']);
    expect(store.get('living-room')[0].last_played_at).toBe(3);
  });

  it('updates late artwork for the current album', () => {
    const store = new AlbumHistoryStore(file);
    const update = playing('One');
    update.track!.artwork_key = null;
    store.record(update, 1);
    update.track!.artwork_key = 'cover-ready';
    expect(store.record(update, 2)).toBe(true);
    expect(store.get('living-room')).toHaveLength(1);
    expect(store.get('living-room')[0].artwork_key).toBe('cover-ready');
  });

  it('does not count paused, stopped, or missing album metadata as listening', () => {
    const store = new AlbumHistoryStore(file);
    const update = playing('One');
    expect(store.record({ ...update, state: 'paused' })).toBe(false);
    expect(store.record({ ...update, state: 'stopped' })).toBe(false);
    expect(store.record({ ...update, track: null })).toBe(false);
    expect(store.record(playing(''))).toBe(false);
    expect(store.record(playing('Unknown Album'))).toBe(false);
    expect(store.get('living-room')).toEqual([]);
  });

  it('recovers from malformed storage and ignores invalid stored entries', () => {
    fs.writeFileSync(file, '{broken');
    expect(new AlbumHistoryStore(file).get('living-room')).toEqual([]);
    fs.writeFileSync(file, JSON.stringify({ 'living-room': [null, { album: 'Broken' }] }));
    const store = new AlbumHistoryStore(file);
    expect(store.get('living-room')).toEqual([]);
    store.record(playing('Recovered'));
    expect(new AlbumHistoryStore(file).get('living-room')[0].album).toBe('Recovered');
  });
});
