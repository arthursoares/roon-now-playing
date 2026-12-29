<script setup lang="ts">
import { computed, defineAsyncComponent, onUnmounted, watch } from 'vue';
import type {
  Zone, NowPlaying as NowPlayingType, LayoutType, BackgroundType, RecentAlbum, VisualizerScene, VisualizerRenderScale,
} from '@roon-screen-cover/shared';
import { useNowPlaying } from '../composables/useNowPlaying';
import { useArtworkRetry } from '../composables/useArtworkRetry';
import type { PlaybackProgress } from '../utils/progress';
import MinimalLayout from '../layouts/MinimalLayout.vue';
import DetailedLayout from '../layouts/DetailedLayout.vue';
import BoxsetLayout from '../layouts/BoxsetLayout.vue';
import FullscreenLayout from '../layouts/FullscreenLayout.vue';
import AmbientLayout from '../layouts/AmbientLayout.vue';
import CoverLayout from '../layouts/CoverLayout.vue';
import FactsColumnsLayout from '../layouts/FactsColumnsLayout.vue';
import FactsOverlayLayout from '../layouts/FactsOverlayLayout.vue';
import FactsCarouselLayout from '../layouts/FactsCarouselLayout.vue';
import BasicLayout from '../layouts/BasicLayout.vue';
import AlbumWallLayout from '../layouts/AlbumWallLayout.vue';
import DedicatedSignalLayout from '../layouts/DedicatedSignalLayout.vue';

const VisualizerLayout = defineAsyncComponent(() => import('../visualizer/VisualizerLayout.vue'));

const props = withDefaults(defineProps<{
  nowPlaying: NowPlayingType | null;
  albumHistory?: RecentAlbum[];
  zone: Zone;
  layout: LayoutType;
  background: BackgroundType;
  scene?: VisualizerScene | null;
  renderScale?: VisualizerRenderScale | null;
  lockInteractions?: boolean;
}>(), {
  albumHistory: () => [],
  scene: null,
  lockInteractions: false,
});

const emit = defineEmits<{
  'change-zone': [];
  'cycle-layout': [];
}>();

const DOUBLE_CLICK_WINDOW_MS = 275;
let pendingClickTimer: ReturnType<typeof setTimeout> | null = null;

function clearPendingClick(): void {
  if (pendingClickTimer === null) return;
  clearTimeout(pendingClickTimer);
  pendingClickTimer = null;
}

const {
  track,
  state,
  isPlaying,
  progress,
  currentTimeFormatted,
  durationFormatted,
  artworkUrl: sourceArtworkUrl,
} = useNowPlaying(() => props.nowPlaying);
const { url: artworkUrl, markArtworkFailed, onImageError } = useArtworkRetry(sourceArtworkUrl);

// Pass refs without reading them here: the fill and timestamps update independently.
const playback: PlaybackProgress = {
  percent: progress,
  elapsed: currentTimeFormatted,
  duration: durationFormatted,
};

const layoutComponent = computed(() => {
  switch (props.layout) {
    case 'minimal':
      return MinimalLayout;
    case 'fullscreen':
      return FullscreenLayout;
    case 'ambient':
      return AmbientLayout;
    case 'cover':
      return CoverLayout;
    case 'facts-columns':
      return FactsColumnsLayout;
    case 'facts-overlay':
      return FactsOverlayLayout;
    case 'facts-carousel':
      return FactsCarouselLayout;
    case 'basic':
      return BasicLayout;
    case 'boxset':
      return BoxsetLayout;
    case 'album-wall':
    case 'album-gallery':
      return AlbumWallLayout;
    case 'vu':
    case 'spectrum':
      return DedicatedSignalLayout;
    case 'visualizer':
      return VisualizerLayout;
    default:
      return DetailedLayout;
  }
});

function handleClick(): void {
  if (props.lockInteractions) return;
  clearPendingClick();
  pendingClickTimer = setTimeout(() => {
    pendingClickTimer = null;
    if (!props.lockInteractions) emit('cycle-layout');
  }, DOUBLE_CLICK_WINDOW_MS);
}

function handleDoubleClick(): void {
  clearPendingClick();
  if (props.lockInteractions) return;
  emit('change-zone');
}

watch(() => props.lockInteractions, (locked) => {
  if (locked) clearPendingClick();
});

onUnmounted(clearPendingClick);
</script>

<template>
  <div
    class="now-playing"
    @click="handleClick"
    @dblclick="handleDoubleClick"
    @error.capture="onImageError"
  >
    <component
      :is="layoutComponent"
      :track="track"
      :state="state"
      :is-playing="isPlaying"
      :artwork-url="artworkUrl"
      :zone-name="zone.display_name"
      :background="background"
      v-bind="layout === 'album-wall' || layout === 'album-gallery'
        ? { playback, albumHistory, galleryOnly: layout === 'album-gallery', onArtworkError: markArtworkFailed }
        : layout === 'vu' || layout === 'spectrum'
          ? { playback, kind: layout }
          : layout === 'visualizer'
            ? { playback, scene, renderScale, onArtworkError: markArtworkFailed }
            : layout === 'cover' || layout === 'fullscreen' ? {} : { playback }"
    />
  </div>
</template>

<style scoped>
.now-playing {
  width: 100%;
  height: 100%;
  cursor: pointer;
  user-select: none;
}
</style>
