import { describe, expect, it } from 'vitest';
import type { RecentAlbum } from '@roon-screen-cover/shared';
import {
  advanceGalleryRotation,
  albumIdentity,
  buildAlbumPool,
  calculateAlbumGalleryGeometry,
  reconcileGallerySlots,
  WALL_OTHER_ALBUM_LIMIT,
  type GalleryRotationState,
} from './albumGallery';

function album(index: number, overrides: Partial<RecentAlbum> = {}): RecentAlbum {
  return {
    id: `["artist ${index}","album ${index}"]`,
    artist: `Artist ${index}`,
    album: `Album ${index}`,
    artwork_key: `art-${index}`,
    last_played_at: 10_000 - index,
    ...overrides,
  };
}

function ids(count: number): string[] {
  return Array.from({ length: count }, (_, index) => `a${index}`);
}

function slotIds(state: GalleryRotationState): string[] {
  return state.slots.map((slot) => slot.id);
}

const sequence = (...values: number[]) => {
  let index = 0;
  return () => values[index++ % values.length];
};

describe('calculateAlbumGalleryGeometry', () => {
  const viewports = [
    { width: 1194, height: 834 },
    { width: 834, height: 1194 },
    { width: 1920, height: 1080 },
    { width: 3840, height: 2160 },
  ];

  it('fills a full-bleed eight-by-five mosaic on 16:9 screens once the pool is large enough', () => {
    for (const [width, height] of [[1920, 1080], [3840, 2160]]) {
      const geometry = calculateAlbumGalleryGeometry(120, width, height);
      expect(geometry.slotCount).toBe(40);
      expect(geometry.rowLengths).toEqual([8, 8, 8, 8, 8]);
      expect(geometry.canvasWidth).toBeCloseTo(width, 6);
      // 8:5 is slightly squarer than 16:9, so the top and bottom rows lose a sliver.
      expect(geometry.canvasHeight).toBeGreaterThanOrEqual(height);
      expect((geometry.canvasHeight - height) / 2).toBeLessThanOrEqual(geometry.tileSize * 0.25 + 0.001);
    }
  });

  it('chooses a lightly cropped full grid of at most forty slots for other viewports', () => {
    expect(calculateAlbumGalleryGeometry(120, 1194, 834).rowLengths).toEqual([7, 7, 7, 7, 7]);
    expect(calculateAlbumGalleryGeometry(120, 834, 1194).rowLengths).toEqual(
      [5, 5, 5, 5, 5, 5, 5]
    );

    for (const viewport of viewports) {
      const geometry = calculateAlbumGalleryGeometry(120, viewport.width, viewport.height);
      expect(geometry.slotCount).toBeLessThanOrEqual(40);
      expect(geometry.slotCount).toBeGreaterThanOrEqual(30);
      expect(new Set(geometry.rowLengths).size).toBe(1);
      // Full bleed: the mosaic reaches every viewport edge.
      expect(geometry.canvasWidth).toBeGreaterThanOrEqual(viewport.width - 0.001);
      expect(geometry.canvasHeight).toBeGreaterThanOrEqual(viewport.height - 0.001);
      // Balanced crop: no edge tile loses more than a quarter on either side.
      expect((geometry.canvasWidth - viewport.width) / 2).toBeLessThanOrEqual(geometry.tileSize * 0.25 + 0.001);
      expect((geometry.canvasHeight - viewport.height) / 2).toBeLessThanOrEqual(geometry.tileSize * 0.25 + 0.001);
    }
  });

  it('never repeats covers: small collections get exactly one larger tile per album', () => {
    for (const viewport of viewports) {
      const capacity = calculateAlbumGalleryGeometry(120, viewport.width, viewport.height).slotCount;
      let previousTileSize = Number.POSITIVE_INFINITY;
      for (let count = 1; count <= capacity; count++) {
        const geometry = calculateAlbumGalleryGeometry(count, viewport.width, viewport.height);
        const lengths = geometry.rowLengths;

        expect(geometry.slotCount).toBe(count);
        expect(lengths.reduce((sum, length) => sum + length, 0)).toBe(count);
        expect(Math.max(...lengths) - Math.min(...lengths)).toBeLessThanOrEqual(1);
        expect(Number.isFinite(geometry.tileSize)).toBe(true);
        expect(geometry.canvasWidth).toBeCloseTo(Math.max(...lengths) * geometry.tileSize, 6);
        expect(geometry.canvasHeight).toBeCloseTo(lengths.length * geometry.tileSize, 6);
        expect((geometry.canvasWidth - viewport.width) / 2).toBeLessThanOrEqual(geometry.tileSize * 0.25 + 0.001);
        expect((geometry.canvasHeight - viewport.height) / 2).toBeLessThanOrEqual(geometry.tileSize * 0.25 + 0.001);
        expect(geometry.tileSize).toBeLessThanOrEqual(previousTileSize * 1.25);
        previousTileSize = geometry.tileSize;
      }
      const single = calculateAlbumGalleryGeometry(1, viewport.width, viewport.height);
      expect(single.tileSize).toBeGreaterThanOrEqual(Math.min(viewport.width, viewport.height));
    }
  });

  it('returns safe finite dimensions before a viewport has measurable size', () => {
    expect(calculateAlbumGalleryGeometry(0, 0, Number.NaN)).toEqual({
      slotCount: 0,
      rowLengths: [],
      tileSize: 0,
      canvasWidth: 1,
      canvasHeight: 1,
    });
    const tiny = calculateAlbumGalleryGeometry(5, 0, Number.NaN);
    expect(tiny.slotCount).toBeGreaterThanOrEqual(1);
    expect(Number.isFinite(tiny.tileSize)).toBe(true);
  });
});

describe('buildAlbumPool', () => {
  it('treats case, spacing and Unicode width variants of artist and album as one album', () => {
    expect(albumIdentity('  The   Artist ', 'ＡＢＣ')).toBe(albumIdentity('the artist', 'abc'));
    const pool = buildAlbumPool([
      album(1, { artist: 'The  Artist', album: 'Blue' }),
      album(2, { artist: 'the artist ', album: ' BLUE' }),
      album(3),
    ], null);

    expect(pool.map((entry) => entry.artwork_key)).toEqual(['art-1', 'art-3']);
  });

  it('pins the current album first with its live artwork and drops artwork duplicates', () => {
    const current = album(0, { artist: 'Now', album: 'Playing', artwork_key: 'live-art' });
    const pool = buildAlbumPool([
      album(1),
      album(9, { artist: 'NOW', album: 'playing', artwork_key: 'old-art' }),
      album(2, { artwork_key: 'live-art' }),
      album(3, { artwork_key: 'art-1' }),
      album(4),
    ], current);

    expect(pool.map((entry) => entry.artwork_key)).toEqual(['live-art', 'art-1', 'art-4']);
    expect(pool[0].album).toBe('Playing');
  });

  it('falls back to the cached cover when the current track has no artwork yet', () => {
    const current = album(0, { artist: 'Now', album: 'Playing', artwork_key: null });
    const pool = buildAlbumPool([album(5, { artist: 'now', album: 'playing' })], current, {
      requireArtwork: true,
    });

    expect(pool).toHaveLength(1);
    expect(pool[0].artwork_key).toBe('art-5');
    expect(pool[0].album).toBe('Playing');
  });

  it('skips missing or failed artwork for the gallery but keeps placeholders for the wall', () => {
    const history = [album(1, { artwork_key: null }), album(2), album(3)];
    const failed = new Set(['art-2']);

    expect(buildAlbumPool(history, null, { requireArtwork: true, failedArtworkKeys: failed })
      .map((entry) => entry.artwork_key)).toEqual(['art-3']);
    expect(buildAlbumPool(history, null, { failedArtworkKeys: failed })
      .map((entry) => entry.artwork_key)).toEqual([null, 'art-2', 'art-3']);
  });

  it('resolves the first usable cover across every entry for the same album in both modes', () => {
    const history = [
      album(1, { artist: 'Same', album: 'Record', artwork_key: null }),
      album(2, { artist: ' SAME', album: 'record ', artwork_key: 'broken' }),
      album(3, { artist: 'same', album: 'Record', artwork_key: 'working' }),
      album(4),
    ];
    const failed = new Set(['broken']);

    for (const requireArtwork of [true, false]) {
      const pool = buildAlbumPool(history, null, { requireArtwork, failedArtworkKeys: failed });
      expect(pool.map((entry) => entry.artwork_key)).toEqual(['working', 'art-4']);
      expect(pool[0].id).toBe(history[0].id);
    }
  });

  it('lets the current album use a later cached cover when the live and newest cached keys fail', () => {
    const current = album(0, { artist: 'Now', album: 'Playing', artwork_key: 'live-broken' });
    const history = [
      album(1, { artist: 'now', album: 'playing', artwork_key: null }),
      album(2, { artist: 'NOW', album: 'Playing', artwork_key: 'cached-broken' }),
      album(3, { artist: 'Now ', album: ' playing', artwork_key: 'cached-working' }),
    ];
    const failed = new Set(['live-broken', 'cached-broken']);

    for (const requireArtwork of [true, false]) {
      const pool = buildAlbumPool(history, current, { requireArtwork, failedArtworkKeys: failed });
      expect(pool).toHaveLength(1);
      expect(pool[0].artwork_key).toBe('cached-working');
      expect(pool[0].album).toBe('Playing');
    }
  });

  it('keeps a failed key for wall placeholders only when no matching entry has a usable cover', () => {
    const history = [album(1, { artwork_key: 'broken' }), album(1, { artwork_key: null })];
    const failed = new Set(['broken']);

    expect(buildAlbumPool(history, null, { failedArtworkKeys: failed })
      .map((entry) => entry.artwork_key)).toEqual(['broken']);
    expect(buildAlbumPool(history, null, { requireArtwork: true, failedArtworkKeys: failed })).toEqual([]);
  });

  it('caps the pool at the shared history limit plus the current album', () => {
    const history = Array.from({ length: 200 }, (_, index) => album(index + 1));
    expect(buildAlbumPool(history, album(0))).toHaveLength(121);
    expect(WALL_OTHER_ALBUM_LIMIT).toBe(11);
  });
});

describe('gallery rotation', () => {
  it('fills slots in recency order with the current album pinned first', () => {
    const state = reconcileGallerySlots(null, ids(10), 4, 'a0');
    expect(slotIds(state)).toEqual(['a0', 'a1', 'a2', 'a3']);
    expect(state.slots.every((slot) => slot.previousId === null)).toBe(true);
  });

  it('keeps the arrangement when the same pool is reconciled again (seek, next track on the same album)', () => {
    let state = reconcileGallerySlots(null, ids(10), 4, 'a0');
    state = advanceGalleryRotation(state, ids(10), 'a0', sequence(0));
    const rotated = slotIds(state);

    const again = reconcileGallerySlots(state, ids(10), 4, 'a0', { animate: true });
    expect(slotIds(again)).toEqual(rotated);
    expect(again.slots.map((slot) => slot.flip)).toEqual(state.slots.map((slot) => slot.flip));
  });

  it('moves a newly current album into the pinned slot and flips both affected tiles', () => {
    const initial = reconcileGallerySlots(null, ids(10), 4, 'a0');
    const pool = ['a2', 'a0', 'a1', ...ids(10).slice(3)];
    const next = reconcileGallerySlots(initial, pool, 4, 'a2', { animate: true });

    expect(slotIds(next)).toEqual(['a2', 'a1', 'a0', 'a3']);
    expect(next.slots[0].previousId).toBe('a0');
    expect(next.slots[2].previousId).toBe('a2');
    expect(next.slots[1].previousId).toBeNull();
  });

  it('replaces removed albums instantly and never shows an album twice', () => {
    const initial = reconcileGallerySlots(null, ids(6), 4, 'a0');
    const pool = ['a0', 'a1', 'a3', 'a4', 'a5'];
    const next = reconcileGallerySlots(initial, pool, 4, 'a0', { animate: true });

    expect(slotIds(next)).toEqual(['a0', 'a1', 'a4', 'a3']);
    expect(next.slots[2].previousId).toBeNull();
    expect(new Set(slotIds(next)).size).toBe(4);

    const shrunk = reconcileGallerySlots(next, ['a0', 'a1'], 2, 'a0');
    expect(slotIds(shrunk)).toEqual(['a0', 'a1']);
  });

  it('cycles every unseen cover through one non-pinned tile at a time', () => {
    const pool = ids(9);
    let state = reconcileGallerySlots(null, pool, 4, 'a0');
    const everShown = new Set(slotIds(state));

    for (let step = 0; step < 12; step++) {
      const before = slotIds(state);
      state = advanceGalleryRotation(state, pool, 'a0', Math.random);
      const after = slotIds(state);
      const changed = after.filter((id, index) => id !== before[index]);

      expect(after[0]).toBe('a0');
      expect(changed).toHaveLength(1);
      expect(before).not.toContain(changed[0]);
      expect(new Set(after).size).toBe(4);
      after.forEach((id) => everShown.add(id));
    }

    expect([...everShown].sort()).toEqual([...pool].sort());
  });

  it('brings in the least recently shown cover first', () => {
    const pool = ids(6);
    let state = reconcileGallerySlots(null, pool, 3, 'a0');
    state = advanceGalleryRotation(state, pool, 'a0', sequence(0));
    expect(slotIds(state)).toEqual(['a0', 'a3', 'a2']);
    expect(state.slots[1].previousId).toBe('a1');
    state = advanceGalleryRotation(state, pool, 'a0', sequence(0));
    expect(slotIds(state)).toEqual(['a0', 'a3', 'a4']);
    state = advanceGalleryRotation(state, pool, 'a0', sequence(0));
    expect(slotIds(state)).toEqual(['a0', 'a5', 'a4']);
    state = advanceGalleryRotation(state, pool, 'a0', sequence(0));
    expect(slotIds(state)).toEqual(['a0', 'a5', 'a1']);
  });

  it('swaps two distinct non-pinned tiles when the whole pool is already on screen', () => {
    const pool = ids(4);
    let state = reconcileGallerySlots(null, pool, 4, 'a0');
    state = advanceGalleryRotation(state, pool, 'a0', sequence(0, 0.99));

    expect(slotIds(state)).toEqual(['a0', 'a3', 'a2', 'a1']);
    expect(state.slots[1].previousId).toBe('a1');
    expect(state.slots[3].previousId).toBe('a3');
  });

  it('leaves a single non-pinned tile alone when nothing else can rotate', () => {
    const pool = ids(2);
    const state = reconcileGallerySlots(null, pool, 2, 'a0');
    expect(advanceGalleryRotation(state, pool, 'a0', Math.random)).toBe(state);
  });

  it('rotates every tile when nothing is playing', () => {
    const pool = ids(3);
    let state = reconcileGallerySlots(null, pool, 2, null);
    state = advanceGalleryRotation(state, pool, null, sequence(0));
    expect(slotIds(state)).toEqual(['a2', 'a1']);
  });

  it('forgets albums that leave the pool so long sessions stay bounded', () => {
    let state = reconcileGallerySlots(null, ids(8), 2, null);
    for (let step = 0; step < 20; step++) state = advanceGalleryRotation(state, ids(8), null, Math.random);
    expect(Object.keys(state.lastShown).length).toBeGreaterThan(2);

    const trimmed = reconcileGallerySlots(state, ['a0', 'a1', 'a2'], 2, null);
    expect(Object.keys(trimmed.lastShown).every((id) => ['a0', 'a1', 'a2'].includes(id))).toBe(true);
  });

  it('clears finished flips without moving any tile', () => {
    const pool = ids(6);
    let state = reconcileGallerySlots(null, pool, 3, 'a0');
    state = advanceGalleryRotation(state, pool, 'a0', sequence(0));
    const settled = reconcileGallerySlots(state, pool, 3, 'a0', { settle: true });
    expect(slotIds(settled)).toEqual(slotIds(state));
    expect(settled.slots.every((slot) => slot.previousId === null)).toBe(true);
  });
});
