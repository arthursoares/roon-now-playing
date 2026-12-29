<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import type {
  BackgroundType,
  PlaybackState,
  RecentAlbum,
  Track,
} from '@roon-screen-cover/shared';
import { getAlbumId } from '@roon-screen-cover/shared';
import DynamicBackground from '../components/DynamicBackground.vue';
import ProgressBar from '../components/ProgressBar.vue';
import AlbumRatingMetadata from '../components/AlbumRatingMetadata.vue';
import TrackFavoriteIcon from '../components/TrackFavoriteIcon.vue';
import UpNext from '../components/UpNext.vue';
import type { PlaybackProgress } from '../utils/progress';
import { useBackgroundStyle } from '../composables/useBackgroundStyle';
import { useColorExtraction } from '../composables/useColorExtraction';
import { isDynamicBackground } from '../utils/backgrounds';
import {
  advanceGalleryRotation,
  buildAlbumPool,
  calculateAlbumGalleryGeometry,
  GALLERY_FLIP_DURATION_MS,
  GALLERY_ROTATION_INTERVAL_MS,
  reconcileGallerySlots,
  WALL_OTHER_ALBUM_LIMIT,
  type GalleryRotationState,
  type GallerySlot,
} from '../utils/albumGallery';

const props = withDefaults(defineProps<{
  track: Track | null;
  state: PlaybackState;
  isPlaying: boolean;
  playback: PlaybackProgress;
  artworkUrl: string | null;
  zoneName: string;
  background: BackgroundType;
  albumHistory?: RecentAlbum[];
  galleryOnly?: boolean;
}>(), {
  albumHistory: () => [],
  galleryOnly: false,
});

const emit = defineEmits<{
  'artwork-error': [];
}>();

const backgroundRef = computed(() => props.galleryOnly ? 'black' : props.background);
const usesDynamicBackground = computed(() => !props.galleryOnly && isDynamicBackground(props.background));
const rootComponent = computed(() => usesDynamicBackground.value ? DynamicBackground : 'div');
const contentContrastStyle = computed(() => usesDynamicBackground.value
  ? {
      '--text-color': '#ffffff',
      '--text-secondary': 'rgba(255, 255, 255, 0.94)',
      '--text-tertiary': 'rgba(255, 255, 255, 0.88)',
      '--progress-bar-bg': 'rgba(255, 255, 255, 0.28)',
      '--progress-bar-fill': '#ffffff',
    }
  : undefined
);

const currentAlbum = computed<RecentAlbum | null>(() => props.track
  ? {
      id: getAlbumId(props.track.artist, props.track.album),
      artist: props.track.artist,
      album: props.track.album,
      artwork_key: props.track.artwork_key,
      last_played_at: 0,
    }
  : null
);

const failedArtworkKeys = ref<ReadonlySet<string>>(new Set());
// Hero URLs that failed since the live artwork last changed; each is tried once.
const failedHeroUrls = ref<ReadonlySet<string>>(new Set());

// Covers can fail transiently on always-on displays. One shared timer, started
// by the first failure, forgets all failures a minute later so each broken
// cover is retried at most once per window.
const ARTWORK_RETRY_MS = 60_000;
let artworkRetryTimer: ReturnType<typeof setTimeout> | null = null;

function scheduleArtworkRetry(): void {
  if (artworkRetryTimer) return;
  artworkRetryTimer = setTimeout(() => {
    artworkRetryTimer = null;
    failedArtworkKeys.value = new Set();
    failedHeroUrls.value = new Set();
  }, ARTWORK_RETRY_MS);
}

function recentArtworkUrl(album: RecentAlbum): string | null {
  if (!album.artwork_key) return null;
  const url = `/api/artwork/${album.artwork_key}`;
  // Once a failed cover loads again, use the URL that loaded rather than the one that failed.
  return props.artworkUrl?.startsWith(`${url}?`) ? props.artworkUrl : url;
}

function hasArtwork(album: RecentAlbum): boolean {
  return !!album.artwork_key && !failedArtworkKeys.value.has(album.artwork_key);
}

function markArtworkFailed(album: RecentAlbum): void {
  if (!album.artwork_key || failedArtworkKeys.value.has(album.artwork_key)) return;
  failedArtworkKeys.value = new Set(failedArtworkKeys.value).add(album.artwork_key);
  scheduleArtworkRetry();
  // A tile may leave the page before its error fires, and then no ancestor hears it.
  if (album.artwork_key === props.track?.artwork_key) emit('artwork-error');
}

// Album Wall: the current album is the hero; earlier albums rotate through
// up to eleven tiles, with placeholders for covers that are missing.
const wallPool = computed(() => props.galleryOnly
  ? []
  : buildAlbumPool(props.albumHistory, currentAlbum.value, { failedArtworkKeys: failedArtworkKeys.value })
);
const previousAlbums = computed(() => currentAlbum.value ? wallPool.value.slice(1) : wallPool.value);
const currentPoolAlbum = computed(() => currentAlbum.value ? wallPool.value[0] ?? null : null);
// Live artwork first, then the first working cached cover for the same album.
const heroArtworkUrl = computed(() => {
  const cached = currentPoolAlbum.value;
  const candidates = [props.artworkUrl, cached && hasArtwork(cached) ? recentArtworkUrl(cached) : null];
  return candidates.find((url): url is string => !!url && !failedHeroUrls.value.has(url)) ?? null;
});

function markHeroArtworkFailed(event: Event): void {
  const url = (event.target as HTMLImageElement | null)?.getAttribute('src');
  if (!url || failedHeroUrls.value.has(url)) return;
  failedHeroUrls.value = new Set(failedHeroUrls.value).add(url);
  scheduleArtworkRetry();
  // Let the pool move on to the next cached cover for this album.
  for (const album of [currentAlbum.value, currentPoolAlbum.value]) {
    if (album && recentArtworkUrl(album) === url) markArtworkFailed(album);
  }
}
const artworkUrlRef = computed(() => props.galleryOnly ? null : heroArtworkUrl.value);
const { colors, vibrantGradient, palette } = useColorExtraction(artworkUrlRef);
const { style: backgroundStyle } = useBackgroundStyle(backgroundRef, colors, vibrantGradient);
const rootBindings = computed(() => usesDynamicBackground.value
  ? {
      type: props.background,
      artworkUrl: heroArtworkUrl.value,
      palette: palette.value,
      vibrantGradient: vibrantGradient.value,
      style: backgroundStyle.value,
    }
  : { style: backgroundStyle.value }
);

// New live artwork earns a fresh attempt; fallbacks never reset this, so it cannot loop.
watch(() => props.artworkUrl, (url) => {
  failedHeroUrls.value = new Set();
  // A retry URL means this cover loads again, so its tile can return.
  const key = props.track?.artwork_key;
  if (!key || !failedArtworkKeys.value.has(key) || !url?.startsWith(`/api/artwork/${key}?`)) return;
  const failed = new Set(failedArtworkKeys.value);
  failed.delete(key);
  failedArtworkKeys.value = failed;
});

// Album Gallery: one tile per album with artwork, current album pinned first.
const galleryAlbums = computed(() => props.galleryOnly
  ? buildAlbumPool(props.albumHistory, currentAlbum.value, {
      requireArtwork: true,
      failedArtworkKeys: failedArtworkKeys.value,
    })
  : []
);
const galleryPinnedId = computed(() => {
  const first = galleryAlbums.value[0];
  return first && currentAlbum.value && first.id === currentAlbum.value.id ? first.id : null;
});

const galleryViewportRef = ref<HTMLElement | null>(null);
const galleryViewportSize = ref({
  width: typeof window === 'undefined' ? 1 : Math.max(1, window.innerWidth),
  height: typeof window === 'undefined' ? 1 : Math.max(1, window.innerHeight),
});
const galleryGeometry = computed(() => calculateAlbumGalleryGeometry(
  galleryAlbums.value.length,
  galleryViewportSize.value.width,
  galleryViewportSize.value.height
));

const reducedMotionQuery = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
  ? window.matchMedia('(prefers-reduced-motion: reduce)')
  : null;
const prefersReducedMotion = ref(!!reducedMotionQuery?.matches);
const updateReducedMotion = (event: { matches: boolean }) => {
  prefersReducedMotion.value = event.matches;
};

function coversCanMove(): boolean {
  return !prefersReducedMotion.value
    && (typeof document === 'undefined' || document.visibilityState !== 'hidden');
}

interface CoverTile {
  index: number;
  slot: GallerySlot;
  album: RecentAlbum;
  outgoing: RecentAlbum | null;
}

/** Tiles that cycle through a pool of albums; shared by the wall and the gallery. */
function useCoverRotation(
  albums: () => RecentAlbum[],
  slotCount: () => number,
  pinnedId: () => string | null
) {
  const state = ref<GalleryRotationState | null>(null);
  const poolIds = computed(() => albums().map((album) => album.id));
  let settleTimer: ReturnType<typeof setTimeout> | null = null;

  const reconcile = (options: { animate?: boolean; settle?: boolean } = {}) => {
    state.value = reconcileGallerySlots(state.value, poolIds.value, slotCount(), pinnedId(), options);
  };
  const scheduleSettle = () => {
    if (settleTimer) clearTimeout(settleTimer);
    settleTimer = setTimeout(() => {
      settleTimer = null;
      reconcile({ settle: true });
    }, GALLERY_FLIP_DURATION_MS + 50);
  };

  // Keyed on identities only, so seeks, new tracks from the same album and
  // refreshed history objects leave the arrangement alone.
  watch(
    () => `${poolIds.value.join('\n')}|${slotCount()}|${pinnedId() ?? ''}`,
    () => {
      reconcile({ animate: !!state.value && coversCanMove() });
      if (state.value?.slots.some((slot) => slot.previousId)) scheduleSettle();
    },
    { immediate: true }
  );

  const tiles = computed<CoverTile[]>(() => {
    const byId = new Map(albums().map((album) => [album.id, album]));
    return (state.value?.slots ?? []).flatMap((slot, index) => {
      const album = byId.get(slot.id);
      if (!album) return [];
      const outgoing = slot.previousId ? byId.get(slot.previousId) ?? null : null;
      return [{ index, slot, album, outgoing }];
    });
  });

  return {
    tiles,
    advance() {
      if (!state.value || !coversCanMove()) return;
      const next = advanceGalleryRotation(state.value, poolIds.value, pinnedId());
      if (next === state.value) return;
      state.value = next;
      scheduleSettle();
    },
    stop() {
      if (settleTimer) clearTimeout(settleTimer);
      settleTimer = null;
    },
  };
}

// Mirrors the wall's breakpoints: two columns on phones, two rows on short landscape screens.
const wallSlotCount = computed(() => {
  const { width, height } = galleryViewportSize.value;
  const limit = width <= 620 ? 6
    : height <= 600 && width / height >= 6 / 5 ? 8
      : WALL_OTHER_ALBUM_LIMIT;
  return Math.min(limit, previousAlbums.value.length);
});
const wallRotation = useCoverRotation(
  () => previousAlbums.value,
  () => wallSlotCount.value,
  () => null
);
const galleryRotation = useCoverRotation(
  () => galleryAlbums.value,
  () => galleryGeometry.value.slotCount,
  () => galleryPinnedId.value
);
const wallTiles = wallRotation.tiles;
const rotationTimer = setInterval(() => {
  (props.galleryOnly ? galleryRotation : wallRotation).advance();
}, GALLERY_ROTATION_INTERVAL_MS);

const galleryRows = computed(() => {
  const tiles = galleryRotation.tiles.value;
  let offset = 0;
  return galleryGeometry.value.rowLengths.map((length) => {
    const row = tiles.slice(offset, offset + length);
    offset += length;
    return row;
  }).filter((row) => row.length);
});
const galleryCanvasStyle = computed(() => ({
  width: `${galleryGeometry.value.canvasWidth}px`,
  height: `${galleryGeometry.value.canvasHeight}px`,
}));
const galleryTileStyle = computed(() => ({
  width: `${galleryGeometry.value.tileSize}px`,
  height: `${galleryGeometry.value.tileSize}px`,
}));

let galleryResizeObserver: ResizeObserver | null = null;

function updateGalleryViewportSize(): void {
  const viewport = galleryViewportRef.value;
  if (!viewport) return;
  galleryViewportSize.value = {
    width: Math.max(1, viewport.clientWidth || window.innerWidth),
    height: Math.max(1, viewport.clientHeight || window.innerHeight),
  };
}

watch(galleryViewportRef, (viewport) => {
  galleryResizeObserver?.disconnect();
  galleryResizeObserver = null;
  if (!viewport) return;
  updateGalleryViewportSize();
  if (typeof ResizeObserver !== 'undefined') {
    galleryResizeObserver = new ResizeObserver(updateGalleryViewportSize);
    galleryResizeObserver.observe(viewport);
  }
}, { flush: 'post' });

onMounted(() => {
  if (typeof ResizeObserver === 'undefined') {
    window.addEventListener('resize', updateGalleryViewportSize);
  }
  reducedMotionQuery?.addEventListener?.('change', updateReducedMotion);
});

onUnmounted(() => {
  clearInterval(rotationTimer);
  if (artworkRetryTimer) clearTimeout(artworkRetryTimer);
  artworkRetryTimer = null;
  wallRotation.stop();
  galleryRotation.stop();
  galleryResizeObserver?.disconnect();
  galleryResizeObserver = null;
  window.removeEventListener('resize', updateGalleryViewportSize);
  reducedMotionQuery?.removeEventListener?.('change', updateReducedMotion);
});
</script>

<template>
  <component
    :is="rootComponent"
    v-bind="rootBindings"
    :class="galleryOnly ? 'album-gallery-layout' : 'album-wall-layout'"
  >
    <main
      ref="galleryViewportRef"
      class="album-wall-content"
      :class="{
        'dynamic-contrast': usesDynamicBackground && (!galleryOnly || galleryAlbums.length === 0),
        'album-gallery-content': galleryOnly,
      }"
      :style="contentContrastStyle"
    >
      <template v-if="galleryOnly">
        <section
          v-if="galleryAlbums.length"
          class="gallery-canvas"
          :style="galleryCanvasStyle"
          aria-label="Album gallery"
        >
          <div v-for="(row, rowIndex) in galleryRows" :key="rowIndex" class="gallery-row">
            <article
              v-for="tile in row"
              :key="tile.index"
              class="gallery-card"
              :class="{ 'is-flipping': tile.outgoing }"
              :style="galleryTileStyle"
              :title="`${tile.album.album} — ${tile.album.artist}`"
              :aria-label="`${tile.album.album} by ${tile.album.artist}`"
              :aria-current="tile.slot.id === galleryPinnedId ? 'true' : undefined"
            >
              <div :key="`${tile.slot.id}:${tile.slot.flip}`" class="cover-face cover-face-in">
                <img
                  :src="recentArtworkUrl(tile.album)!"
                  :alt="`${tile.album.album} by ${tile.album.artist}`"
                  class="album-cover artwork"
                  loading="eager"
                  @error="markArtworkFailed(tile.album)"
                />
              </div>
              <div v-if="tile.outgoing" class="cover-face cover-face-out" aria-hidden="true">
                <img :src="recentArtworkUrl(tile.outgoing)!" alt="" class="album-cover artwork" />
              </div>
            </article>
          </div>
        </section>

        <section v-else class="empty-history gallery-empty" aria-label="Album gallery">
          <span class="empty-mark">◎</span>
          <p>Play an album to begin your gallery.</p>
        </section>
      </template>

      <section v-if="!galleryOnly" class="hero" aria-label="Now playing">
        <div class="hero-cover">
          <div class="hero-artwork-frame">
            <img
              v-if="heroArtworkUrl"
              :src="heroArtworkUrl"
              :alt="track?.album ? `${track.album} album cover` : 'Current album cover'"
              class="hero-artwork artwork"
              @error="markHeroArtworkFailed"
            />
            <div v-else class="cover-placeholder hero-placeholder" aria-hidden="true">
              <span>♪</span>
            </div>
          </div>
          <AlbumRatingMetadata class="hero-rating" />
        </div>

        <div class="now-playing-copy">
          <p class="eyebrow">{{ isPlaying ? 'Now playing' : state === 'paused' ? 'Paused' : 'Selected' }}</p>
          <template v-if="track">
            <h1 :title="track.title">{{ track.title }}<TrackFavoriteIcon /></h1>
            <p class="artist" :title="track.artist">{{ track.artist }}</p>
            <p class="album" :title="track.album">{{ track.album }}</p>
            <ProgressBar
              class="progress"
              :playback="playback"
              :show-time="true"
            />
            <UpNext :limit="2" />
          </template>
          <div v-else class="empty-hero">
            <h1>No music playing</h1>
            <p>Your recent albums will gather here as you listen.</p>
          </div>
          <p class="zone">{{ zoneName }}</p>
        </div>
      </section>

      <section v-if="!galleryOnly" class="history" aria-label="Recently played albums">
        <header>
          <p class="eyebrow">Recently played</p>
          <p v-if="previousAlbums.length" class="history-count">{{ previousAlbums.length }}</p>
        </header>

        <div v-if="wallTiles.length" class="album-grid">
          <article
            v-for="tile in wallTiles"
            :key="tile.index"
            class="album-card"
            :class="{ 'is-flipping': tile.outgoing }"
            :title="`${tile.album.album} — ${tile.album.artist}`"
          >
            <div class="album-cover-frame">
              <div :key="`${tile.slot.id}:${tile.slot.flip}`" class="cover-face cover-face-in">
                <img
                  v-if="hasArtwork(tile.album)"
                  :src="recentArtworkUrl(tile.album)!"
                  :alt="`${tile.album.album} by ${tile.album.artist}`"
                  class="album-cover"
                  loading="eager"
                  @error="markArtworkFailed(tile.album)"
                />
                <div v-else class="cover-placeholder" aria-hidden="true"><span>♪</span></div>
              </div>
              <div v-if="tile.outgoing" class="cover-face cover-face-out" aria-hidden="true">
                <img v-if="hasArtwork(tile.outgoing)" :src="recentArtworkUrl(tile.outgoing)!" alt="" class="album-cover" />
                <div v-else class="cover-placeholder"><span>♪</span></div>
              </div>
            </div>
            <div :key="`${tile.slot.id}:${tile.slot.flip}`" class="album-copy">
              <p class="album-name">{{ tile.album.album }}</p>
              <p class="album-artist">{{ tile.album.artist }}</p>
            </div>
          </article>
        </div>

        <div v-else class="empty-history">
          <span class="empty-mark">◎</span>
          <p>{{ track ? 'More albums will appear as the music continues.' : 'Play an album to begin your wall.' }}</p>
        </div>
      </section>
    </main>
  </component>
</template>

<style scoped>
.album-wall-layout,
.album-gallery-layout {
  width: 100%;
  height: 100%;
  overflow: hidden;
  color: var(--text-color, #fff);
  transition: background 500ms ease-out;
}

.album-wall-content {
  box-sizing: border-box;
  width: 100%;
  height: 100%;
  display: grid;
  grid-template-columns: minmax(0, 1.35fr) minmax(20rem, 0.9fr);
  padding: clamp(1.5rem, 3.4vw, 5rem);
  column-gap: clamp(2rem, 4vw, 6rem);
}

.album-wall-content.dynamic-contrast {
  background: rgba(0, 0, 0, 0.58);
}

.album-gallery-content {
  position: relative;
  display: block;
  padding: 0;
  overflow: hidden;
}

.gallery-canvas {
  position: absolute;
  left: 50%;
  top: 50%;
  display: flex;
  flex-direction: column;
  align-items: center;
  transform: translate(-50%, -50%);
}

.gallery-row {
  display: flex;
  flex: 0 0 auto;
  justify-content: center;
}

/* One square per album; sparse collections leave quiet black around larger tiles. */
.gallery-card {
  position: relative;
  flex: 0 0 auto;
  overflow: hidden;
  background: #000;
  perspective: 1600px;
}

.cover-face {
  position: absolute;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
  backface-visibility: hidden;
  -webkit-backface-visibility: hidden;
}

.gallery-card .album-cover {
  object-fit: contain;
  background: #000;
}

/* A slow card turn: the old cover folds away, then the new one unfolds. */
.is-flipping .cover-face-out {
  animation: cover-flip-out 600ms cubic-bezier(0.45, 0, 0.8, 0.35) both;
}

.is-flipping .cover-face-in {
  animation: cover-flip-in 600ms cubic-bezier(0.2, 0.65, 0.3, 1) 600ms both;
}

.album-card.is-flipping .album-copy {
  animation: copy-arrive 500ms ease-out 700ms both;
}

@keyframes cover-flip-out {
  from { transform: rotateY(0deg); filter: brightness(1); }
  to { transform: rotateY(90deg); filter: brightness(0.4); }
}

@keyframes cover-flip-in {
  from { transform: rotateY(-90deg); filter: brightness(0.4); }
  to { transform: rotateY(0deg); filter: brightness(1); }
}

@keyframes copy-arrive {
  from { opacity: 0; transform: translateY(0.3rem); }
  to { opacity: 1; transform: translateY(0); }
}

.gallery-empty {
  box-sizing: border-box;
  width: 100%;
  height: 100%;
  border: 0;
  border-radius: 0;
}

.hero {
  min-width: 0;
  display: grid;
  grid-template-columns: minmax(16rem, 1.12fr) minmax(14rem, 0.88fr);
  align-items: center;
  gap: clamp(1.5rem, 3vw, 4.5rem);
}

.hero-artwork-frame,
.album-cover-frame {
  position: relative;
  overflow: hidden;
  aspect-ratio: 1;
  background: color-mix(in srgb, var(--text-color, #fff) 7%, transparent);
}
.hero-cover { min-width: 0; justify-self: end; width: min(100%, 66vh); }
.hero-cover .hero-artwork-frame { width: 100%; }
.hero-rating { padding: 0 0.25rem; }

.hero-artwork-frame {
  width: min(100%, 66vh);
  justify-self: end;
  border-radius: clamp(0.5rem, 0.8vw, 1.25rem);
  box-shadow: 0 2rem 5rem rgba(0, 0, 0, 0.28);
}

.hero-artwork,
.album-cover {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.now-playing-copy {
  min-width: 0;
}

.eyebrow {
  margin: 0;
  color: var(--text-tertiary, rgba(255, 255, 255, 0.6));
  font-size: calc(clamp(0.68rem, 0.7vw, 1rem) * var(--font-scale, 1));
  font-weight: 600;
  letter-spacing: 0.16em;
  text-transform: uppercase;
}

h1 {
  margin: clamp(0.7rem, 1.4vw, 1.6rem) 0 0;
  font-size: calc(clamp(2rem, 3.3vw, 5.8rem) * var(--font-scale, 1));
  font-weight: 600;
  line-height: 0.98;
  letter-spacing: -0.04em;
  overflow-wrap: anywhere;
  overflow: hidden;
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
}

.artist,
.album,
.zone,
.album-name,
.album-artist,
.empty-hero p,
.empty-history p {
  overflow: hidden;
  text-overflow: ellipsis;
}

.artist {
  margin: clamp(1rem, 1.6vw, 1.8rem) 0 0;
  color: var(--text-secondary, rgba(255, 255, 255, 0.8));
  font-size: calc(clamp(1.1rem, 1.55vw, 2.4rem) * var(--font-scale, 1));
  white-space: nowrap;
}

.album {
  margin: 0.3rem 0 0;
  color: var(--text-tertiary, rgba(255, 255, 255, 0.6));
  font-size: calc(clamp(0.9rem, 1vw, 1.5rem) * var(--font-scale, 1));
  white-space: nowrap;
}

.progress {
  margin-top: clamp(1.5rem, 2.5vw, 3rem);
  --progress-bar-height: 3px;
}

.zone {
  margin: clamp(1.1rem, 1.7vw, 2rem) 0 0;
  color: var(--text-tertiary, rgba(255, 255, 255, 0.6));
  font-size: calc(clamp(0.72rem, 0.75vw, 1.05rem) * var(--font-scale, 1));
  white-space: nowrap;
}

.empty-hero p {
  margin: 1rem 0 0;
  color: var(--text-secondary, rgba(255, 255, 255, 0.8));
  line-height: 1.5;
}

.history {
  min-width: 0;
  display: flex;
  flex-direction: column;
  justify-content: center;
}

.history header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: clamp(1rem, 1.5vw, 2rem);
}

.history-count {
  margin: 0;
  color: var(--text-tertiary, rgba(255, 255, 255, 0.6));
  font-variant-numeric: tabular-nums;
}

.album-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: clamp(0.8rem, 1.25vw, 1.8rem);
}

.album-card {
  min-width: 0;
  animation: album-enter 500ms ease-out both;
}

.album-card:nth-child(2n) { animation-delay: 40ms; }
.album-card:nth-child(3n) { animation-delay: 80ms; }

.album-cover-frame {
  perspective: 1200px;
  border-radius: clamp(0.3rem, 0.5vw, 0.75rem);
  box-shadow: 0 0.7rem 1.8rem rgba(0, 0, 0, 0.18);
}

.album-copy {
  padding: clamp(0.45rem, 0.65vw, 0.8rem) 0.1rem 0;
}

.album-name,
.album-artist {
  margin: 0;
  white-space: nowrap;
}

.album-name {
  font-size: calc(clamp(0.72rem, 0.75vw, 2rem) * var(--font-scale, 1));
  font-weight: 550;
}

.album-artist {
  margin-top: 0.16rem;
  color: var(--text-tertiary, rgba(255, 255, 255, 0.6));
  font-size: calc(clamp(0.64rem, 0.6vw, 1.5rem) * var(--font-scale, 1));
}

.cover-placeholder {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--text-tertiary, rgba(255, 255, 255, 0.4));
  background:
    radial-gradient(circle at 50% 50%, transparent 0 18%, currentColor 19% 20%, transparent 21%),
    linear-gradient(145deg, rgba(127, 127, 127, 0.12), rgba(127, 127, 127, 0.03));
}

.cover-placeholder span {
  font-size: clamp(1.4rem, 2.5vw, 4rem);
  opacity: 0.55;
}

.empty-history {
  min-height: 14rem;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 2rem;
  border: 1px solid color-mix(in srgb, var(--text-color, #fff) 12%, transparent);
  border-radius: 1rem;
  color: var(--text-tertiary, rgba(255, 255, 255, 0.6));
  text-align: center;
}

.empty-mark {
  font-size: 2.5rem;
  opacity: 0.45;
}

.empty-history p {
  max-width: 20rem;
  margin: 1rem 0 0;
  line-height: 1.5;
}

@keyframes album-enter {
  from { opacity: 0; transform: translateY(0.75rem); }
  to { opacity: 1; transform: translateY(0); }
}

@media (max-width: 1050px), (max-aspect-ratio: 6/5) {
  .album-wall-content:not(.album-gallery-content) {
    grid-template-columns: 1fr;
    grid-template-rows: minmax(0, 1.18fr) minmax(0, 0.82fr);
    row-gap: clamp(1.5rem, 3vh, 3rem);
    overflow-y: auto;
  }

  .hero {
    grid-template-columns: minmax(12rem, 0.9fr) minmax(12rem, 1.1fr);
  }

  .hero-artwork-frame {
    width: min(100%, 44vh);
  }
  .hero-cover { width: min(100%, 44vh); justify-self: center; }

  .history { justify-content: start; }
  .album-grid { grid-template-columns: repeat(4, minmax(0, 1fr)); }
}

@media (max-aspect-ratio: 6/5) {
  .album-wall-content:not(.album-gallery-content) {
    grid-template-rows: minmax(0, 27vh) minmax(0, 1fr);
    row-gap: clamp(1rem, 2vh, 1.5rem);
    overflow: hidden;
  }

  .hero-artwork-frame {
    width: min(100%, 25vh);
  }
  .hero-cover { width: min(100%, 25vh); }

  .history {
    min-height: 0;
  }

  .history header {
    margin-bottom: clamp(0.6rem, 1vh, 0.9rem);
  }

  .album-grid {
    gap: clamp(0.5rem, 1.2vw, 0.8rem);
  }

  .album-copy {
    padding-top: clamp(0.3rem, 0.5vh, 0.5rem);
  }

}

@media (max-width: 620px) {
  .album-wall-content:not(.album-gallery-content) {
    display: block;
    padding: 1.25rem;
  }

  .hero {
    display: flex;
    flex-direction: column;
    align-items: stretch;
  }

  .hero-artwork-frame {
    width: min(100%, 48vh);
    align-self: center;
  }
  .hero-cover { width: min(100%, 48vh); align-self: center; }

  .now-playing-copy { text-align: center; }
  .history { margin-top: 2.5rem; }
  .album-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }

}

@media (prefers-reduced-motion: reduce) {
  .album-wall-layout,
  .album-gallery-layout,
  .album-card,
  .is-flipping .cover-face,
  .album-card.is-flipping .album-copy {
    transition: none;
    animation: none;
  }
}
</style>
