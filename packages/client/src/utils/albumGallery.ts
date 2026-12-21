import { ALBUM_HISTORY_LIMIT, type RecentAlbum } from '@roon-screen-cover/shared';

/** Album Wall shows the hero plus at most this many earlier albums. */
export const WALL_OTHER_ALBUM_LIMIT = 11;
export const GALLERY_ROTATION_INTERVAL_MS = 5_000;
/** Full out-and-in flip; keep in sync with the gallery flip keyframes. */
export const GALLERY_FLIP_DURATION_MS = 1_200;

const MAX_GALLERY_SLOTS = 40;
const MIN_FULL_GRID_TILE = 96;
/** Sparse tiles may grow this much past "contain" before black bars win. */
const SPARSE_OVERSCAN = 1.15;
/** Largest share of an edge tile that may fall outside each viewport side. */
const MAX_EDGE_CROP = 0.25;
const CROP_PENALTY = 1.5;

export interface AlbumGalleryGeometry {
  slotCount: number;
  rowLengths: number[];
  tileSize: number;
  canvasWidth: number;
  canvasHeight: number;
}

interface GridCandidate extends AlbumGalleryGeometry {
  score: number;
}

function finitePositive(value: number): number {
  return Math.max(1, Number.isFinite(value) ? value : 1);
}

/** Splits `count` tiles into rows of near-equal length, longer rows first. */
function balancedRows(count: number, columns: number): number[] {
  const rows = Math.ceil(count / columns);
  const base = Math.floor(count / rows);
  const extra = count % rows;
  return Array.from({ length: rows }, (_, index) => base + (index < extra ? 1 : 0));
}

function evaluateGrid(rowLengths: number[], width: number, height: number, sparse: boolean): GridCandidate {
  const columns = Math.max(...rowLengths);
  const rows = rowLengths.length;
  const cover = Math.max(width / columns, height / rows);
  const contain = Math.min(width / columns, height / rows);
  const edgeLimit = Math.min(
    width / Math.max(0.5, columns - 2 * MAX_EDGE_CROP),
    height / Math.max(0.5, rows - 2 * MAX_EDGE_CROP)
  );
  const tileSize = sparse ? Math.min(cover, contain * SPARSE_OVERSCAN, edgeLimit) : cover;
  const slotCount = rowLengths.reduce((sum, length) => sum + length, 0);
  const top = (height - rows * tileSize) / 2;
  let visibleArea = 0;
  rowLengths.forEach((length, index) => {
    const rowTop = top + index * tileSize;
    const visibleHeight = Math.max(0, Math.min(height, rowTop + tileSize) - Math.max(0, rowTop));
    visibleArea += Math.min(width, length * tileSize) * visibleHeight;
  });
  const croppedArea = slotCount * tileSize * tileSize - visibleArea;

  return {
    slotCount,
    rowLengths,
    tileSize,
    canvasWidth: columns * tileSize,
    canvasHeight: rows * tileSize,
    score: (visibleArea - CROP_PENALTY * croppedArea) / (width * height),
  };
}

function withoutScore(candidate: GridCandidate): AlbumGalleryGeometry {
  const { slotCount, rowLengths, tileSize, canvasWidth, canvasHeight } = candidate;
  return { slotCount, rowLengths, tileSize, canvasWidth, canvasHeight };
}

/** Largest full-bleed grid of at most forty squares whose edge crop stays gentle. */
function fullGrid(width: number, height: number): GridCandidate | null {
  let best: GridCandidate | null = null;
  for (let columns = 1; columns <= MAX_GALLERY_SLOTS; columns++) {
    for (let rows = 1; columns * rows <= MAX_GALLERY_SLOTS; rows++) {
      const candidate = evaluateGrid(Array(rows).fill(columns), width, height, false);
      const sideCrop = Math.max(candidate.canvasWidth - width, candidate.canvasHeight - height) / 2;
      if (sideCrop > candidate.tileSize * MAX_EDGE_CROP + 1e-6) continue;
      if (candidate.tileSize < MIN_FULL_GRID_TILE && candidate.slotCount > 1) continue;
      if (
        !best
        || candidate.slotCount > best.slotCount
        || (candidate.slotCount === best.slotCount && candidate.score > best.score)
      ) {
        best = candidate;
      }
    }
  }
  return best;
}

function sparseGrid(count: number, width: number, height: number): GridCandidate {
  let best: GridCandidate | null = null;
  for (let columns = 1; columns <= count; columns++) {
    const candidate = evaluateGrid(balancedRows(count, columns), width, height, true);
    if (!best || candidate.score > best.score + 1e-9) best = candidate;
  }
  return best!;
}

/**
 * Lays out one square tile per album. Large pools fill a full-bleed grid of up
 * to forty slots (8×5 at 16:9); smaller pools get fewer, larger tiles with a
 * balance of light edge cropping and black space instead of repeated covers.
 */
export function calculateAlbumGalleryGeometry(
  itemCount: number,
  viewportWidth: number,
  viewportHeight: number
): AlbumGalleryGeometry {
  const count = Math.max(0, Math.floor(Number.isFinite(itemCount) ? itemCount : 0));
  const width = finitePositive(viewportWidth);
  const height = finitePositive(viewportHeight);

  if (count === 0) {
    return { slotCount: 0, rowLengths: [], tileSize: 0, canvasWidth: width, canvasHeight: height };
  }

  const full = fullGrid(width, height);
  const capacity = full?.slotCount ?? MAX_GALLERY_SLOTS;
  if (full && count >= capacity) return withoutScore(full);
  return withoutScore(sparseGrid(Math.min(count, capacity), width, height));
}

/** Matches albums regardless of case, spacing or Unicode width variants. */
export function albumIdentity(artist: string, album: string): string {
  const normalize = (value: string) => value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
  return JSON.stringify([normalize(artist), normalize(album)]);
}

export interface AlbumPoolOptions {
  /** Gallery mode: leave out albums without usable artwork. */
  requireArtwork?: boolean;
  failedArtworkKeys?: ReadonlySet<string>;
}

/**
 * One entry per album: the current album first, then history in server order.
 * An album is a duplicate when its normalized artist+album or its artwork key
 * has already been used, including by the current album.
 */
export function buildAlbumPool(
  history: readonly RecentAlbum[],
  current: RecentAlbum | null,
  options: AlbumPoolOptions = {}
): RecentAlbum[] {
  const failed = options.failedArtworkKeys;
  const usable = (key: string | null): key is string => !!key && !failed?.has(key);

  // Group every entry for an album first, so a newer missing or failed cover
  // cannot hide an older working one for the same album.
  const groups = new Map<string, RecentAlbum[]>();
  for (const album of current ? [current, ...history] : history) {
    const identity = albumIdentity(album.artist, album.album);
    const group = groups.get(identity);
    if (group) group.push(album);
    else groups.set(identity, [album]);
  }

  const seenArtwork = new Set<string>();
  const pool: RecentAlbum[] = [];
  for (const [first, ...rest] of groups.values()) {
    const keys = [first, ...rest].map((album) => album.artwork_key);
    const artwork = keys.find(usable) ?? (options.requireArtwork ? null : keys.find(Boolean) ?? null);
    if (options.requireArtwork && !artwork) continue;
    if (artwork && seenArtwork.has(artwork)) continue;
    if (artwork) seenArtwork.add(artwork);
    pool.push(artwork === first.artwork_key ? first : { ...first, artwork_key: artwork });
  }

  return pool.slice(0, ALBUM_HISTORY_LIMIT + 1);
}

export interface GallerySlot {
  id: string;
  /** Album flipping out of this tile, until the flip settles. */
  previousId: string | null;
  /** Increments whenever the tile flips, so the face can restart its animation. */
  flip: number;
  /** Rotation tick when the current album arrived in this tile. */
  since: number;
}

export interface GalleryRotationState {
  slots: GallerySlot[];
  /** Rotation tick when each album last left the screen. */
  lastShown: Record<string, number>;
  tick: number;
}

/** Off-screen albums, least recently shown first; never-shown keep pool order. */
function offscreenAlbums(state: GalleryRotationState, poolIds: readonly string[], onScreen: ReadonlySet<string>): string[] {
  return poolIds
    .map((id, index) => ({ id, index, shown: state.lastShown[id] ?? -1 }))
    .filter((entry) => !onScreen.has(entry.id))
    .sort((a, b) => a.shown - b.shown || a.index - b.index)
    .map((entry) => entry.id);
}

function changeSlot(slot: GallerySlot, id: string, tick: number, animate: boolean): GallerySlot {
  return { id, previousId: animate ? slot.id : null, flip: slot.flip + 1, since: tick };
}

/**
 * Fits the tiles to a changed pool without rebuilding them: the current album
 * moves into tile 0 (swapping with whatever held it), removed albums are
 * replaced in place, and everything else stays where it is.
 */
export function reconcileGallerySlots(
  previous: GalleryRotationState | null,
  poolIds: readonly string[],
  slotCount: number,
  pinnedId: string | null,
  options: { animate?: boolean; settle?: boolean } = {}
): GalleryRotationState {
  const state: GalleryRotationState = previous ?? { slots: [], lastShown: {}, tick: 0 };
  const pool = new Set(poolIds);
  // Only remember albums still in the pool, so long sessions stay bounded.
  const lastShown: Record<string, number> = {};
  for (const [id, shown] of Object.entries(state.lastShown)) {
    if (pool.has(id)) lastShown[id] = shown;
  }
  const count = Math.max(0, Math.min(slotCount, poolIds.length));
  const slots: (GallerySlot | null)[] = state.slots.slice(0, count).map((slot) => {
    if (!pool.has(slot.id)) return null;
    return options.settle && slot.previousId ? { ...slot, previousId: null } : slot;
  });
  while (slots.length < count) slots.push(null);
  state.slots.slice(count).forEach((slot) => {
    if (pool.has(slot.id)) lastShown[slot.id] = state.tick;
  });

  const blank = (index: number): GallerySlot => state.slots[index]
    ?? { id: '', previousId: null, flip: 0, since: state.tick };
  const place = (index: number, id: string, animate: boolean) => {
    const base = slots[index] ?? blank(index);
    const canFlip = animate && !!base.id && pool.has(base.id) && base.id !== id;
    slots[index] = changeSlot(base, id, state.tick, canFlip);
  };

  if (pinnedId && pool.has(pinnedId) && count > 0 && slots[0]?.id !== pinnedId) {
    const displaced = slots[0];
    const pinnedIndex = slots.findIndex((slot) => slot?.id === pinnedId);
    place(0, pinnedId, !!options.animate);
    if (pinnedIndex > 0) {
      if (displaced) place(pinnedIndex, displaced.id, !!options.animate);
      else slots[pinnedIndex] = null;
    } else if (displaced) {
      lastShown[displaced.id] = state.tick;
    }
  }

  const onScreen = new Set(slots.flatMap((slot) => slot ? [slot.id] : []));
  const incoming = offscreenAlbums({ ...state, lastShown }, poolIds, onScreen);
  slots.forEach((slot, index) => {
    if (slot) return;
    const id = incoming.shift();
    if (id) place(index, id, false);
  });

  const next = slots.filter((slot): slot is GallerySlot => !!slot);
  const unchanged = next.length === state.slots.length
    && next.every((slot, index) => slot === state.slots[index])
    && Object.keys(lastShown).length === Object.keys(state.lastShown).length;
  return unchanged && previous ? previous : { slots: next, lastShown, tick: state.tick };
}

/**
 * One gentle step: flip a long-standing tile to the least recently shown album,
 * or—when every album is already visible—swap two tiles. Tile 0 stays pinned
 * to the current album.
 */
export function advanceGalleryRotation(
  state: GalleryRotationState,
  poolIds: readonly string[],
  pinnedId: string | null,
  random: () => number = Math.random
): GalleryRotationState {
  const tick = state.tick + 1;
  const movable = state.slots
    .map((slot, index) => ({ slot, index }))
    .filter(({ slot, index }) => !(index === 0 && pinnedId && slot.id === pinnedId));
  const pick = <T>(items: T[]) => items[Math.min(items.length - 1, Math.floor(random() * items.length))];
  const onScreen = new Set(state.slots.map((slot) => slot.id));
  const incoming = offscreenAlbums(state, poolIds, onScreen)[0];

  if (incoming && movable.length > 0) {
    const oldest = [...movable].sort((a, b) => a.slot.since - b.slot.since || a.index - b.index);
    const { slot, index } = pick(oldest.slice(0, Math.ceil(oldest.length / 2)));
    const slots = [...state.slots];
    slots[index] = changeSlot(slot, incoming, tick, true);
    return { slots, lastShown: { ...state.lastShown, [slot.id]: tick }, tick };
  }

  if (movable.length < 2) return state;
  const first = pick(movable);
  const second = pick(movable.filter((entry) => entry !== first));
  const slots = [...state.slots];
  slots[first.index] = changeSlot(first.slot, second.slot.id, tick, true);
  slots[second.index] = changeSlot(second.slot, first.slot.id, tick, true);
  return { slots, lastShown: state.lastShown, tick };
}
