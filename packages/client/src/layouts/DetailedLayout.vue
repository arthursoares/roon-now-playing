<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, watch } from 'vue';
import type { Track, PlaybackState, BackgroundType } from '@roon-screen-cover/shared';
import ProgressBar from '../components/ProgressBar.vue';
import type { PlaybackProgress } from '../utils/progress';
import DynamicBackground from '../components/DynamicBackground.vue';
import SignalPreview from '../components/SignalPreview.vue';
import AlbumRatingMetadata from '../components/AlbumRatingMetadata.vue';
import TrackFavoriteIcon from '../components/TrackFavoriteIcon.vue';
import UpNext from '../components/UpNext.vue';
import { useColorExtraction } from '../composables/useColorExtraction';
import { useBackgroundStyle } from '../composables/useBackgroundStyle';
import { isDynamicBackground } from '../utils/backgrounds';

const props = defineProps<{
  track: Track | null;
  state: PlaybackState;
  isPlaying: boolean;
  playback: PlaybackProgress;
  artworkUrl: string | null;
  zoneName: string;
  background: BackgroundType;
}>();

const backgroundRef = computed(() => props.background);
const artworkUrlRef = computed(() => props.artworkUrl);
const { colors, vibrantGradient, palette } = useColorExtraction(artworkUrlRef);
const { style: backgroundStyle } = useBackgroundStyle(backgroundRef, colors, vibrantGradient);

const usesDynamicBackground = computed(() =>
  isDynamicBackground(props.background)
);

const artworkImageRef = ref<HTMLImageElement | null>(null);
const albumRatingStyle = ref<Record<string, string>>({});
let artworkResizeObserver: ResizeObserver | null = null;

// Assign only real changes so measuring never schedules an extra layout render.
function setAlbumRatingStyle(next: Record<string, string>) {
  const current = albumRatingStyle.value;
  const keys = Object.keys(next);
  if (keys.length === Object.keys(current).length && keys.every((key) => current[key] === next[key])) return;
  albumRatingStyle.value = next;
}

function updateAlbumRatingPosition() {
  const image = artworkImageRef.value;
  const container = image?.parentElement;
  if (!image || !container || !image.naturalWidth || !image.naturalHeight) {
    setAlbumRatingStyle({});
    return;
  }

  const imageRect = image.getBoundingClientRect();
  const containerRect = container.getBoundingClientRect();
  if (!imageRect.width || !imageRect.height) return;

  // Match object-fit: contain's centered painted rectangle, not the full
  // square image box (which can include substantial letterboxing).
  const scale = Math.min(
    imageRect.width / image.naturalWidth,
    imageRect.height / image.naturalHeight,
  );
  const paintedWidth = image.naturalWidth * scale;
  const paintedHeight = image.naturalHeight * scale;
  setAlbumRatingStyle({
    left: `${imageRect.left - containerRect.left + (imageRect.width - paintedWidth) / 2}px`,
    top: `${imageRect.top - containerRect.top + (imageRect.height - paintedHeight) / 2 + paintedHeight + 8}px`,
    width: `${paintedWidth}px`,
  });
}

watch(
  [() => props.artworkUrl, usesDynamicBackground],
  async () => {
    await nextTick();
    artworkResizeObserver?.disconnect();
    artworkResizeObserver = null;
    const image = artworkImageRef.value;
    if (!image) {
      setAlbumRatingStyle({});
      return;
    }

    updateAlbumRatingPosition();
    if (typeof ResizeObserver !== 'undefined') {
      artworkResizeObserver = new ResizeObserver(updateAlbumRatingPosition);
      artworkResizeObserver.observe(image);
      if (image.parentElement) artworkResizeObserver.observe(image.parentElement);
    }
  },
  { immediate: true, flush: 'post' },
);

onUnmounted(() => {
  artworkResizeObserver?.disconnect();
  artworkResizeObserver = null;
});
</script>

<template>
  <DynamicBackground
    v-if="usesDynamicBackground"
    :type="background"
    :artwork-url="artworkUrl"
    :palette="palette"
    :vibrant-gradient="vibrantGradient"
    :style="backgroundStyle"
  >
    <div class="detailed-layout">
      <div class="artwork-container">
      <img
        v-if="artworkUrl"
        ref="artworkImageRef"
        :src="artworkUrl"
        :alt="track?.album || 'Album artwork'"
        class="artwork"
        @load="updateAlbumRatingPosition"
      />
      <div v-else class="artwork-placeholder">
        <svg viewBox="0 0 24 24" fill="currentColor">
          <path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z"/>
        </svg>
      </div>
      <AlbumRatingMetadata v-if="track" :style="albumRatingStyle" />
    </div>

    <div class="info-container">
      <div v-if="track" class="track-info">
        <h1 class="title">{{ track.title }}<TrackFavoriteIcon /></h1>
        <p class="artist">{{ track.artist }}</p>
        <p class="album">{{ track.album }}</p>
      </div>
      <div v-else class="no-playback">
        <p>No playback</p>
        <p class="zone-hint">{{ zoneName }}</p>
      </div>

      <div v-if="track" class="progress-container">
        <ProgressBar
          :playback="playback"
          :show-time="true"
        />
        <UpNext class="up-next-preview" show-artist />
      </div>

      <SignalPreview />

      <div class="zone-indicator">
        <span class="zone-name">{{ zoneName }}</span>
        <span v-if="isPlaying" class="playing-indicator">
          <span class="bar"></span>
          <span class="bar"></span>
          <span class="bar"></span>
        </span>
        <span v-else-if="state === 'paused'" class="paused-indicator">⏸</span>
      </div>
    </div>
    </div>
  </DynamicBackground>

  <div v-else class="detailed-layout" :style="backgroundStyle">
    <div class="artwork-container">
      <img
        v-if="artworkUrl"
        ref="artworkImageRef"
        :src="artworkUrl"
        :alt="track?.album || 'Album artwork'"
        class="artwork"
        @load="updateAlbumRatingPosition"
      />
      <div v-else class="artwork-placeholder">
        <svg viewBox="0 0 24 24" fill="currentColor">
          <path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z"/>
        </svg>
      </div>
      <AlbumRatingMetadata v-if="track" :style="albumRatingStyle" />
    </div>

    <div class="info-container">
      <div v-if="track" class="track-info">
        <h1 class="title">{{ track.title }}<TrackFavoriteIcon /></h1>
        <p class="artist">{{ track.artist }}</p>
        <p class="album">{{ track.album }}</p>
      </div>
      <div v-else class="no-playback">
        <p>No playback</p>
        <p class="zone-hint">{{ zoneName }}</p>
      </div>

      <div v-if="track" class="progress-container">
        <ProgressBar
          :playback="playback"
          :show-time="true"
        />
        <UpNext class="up-next-preview" show-artist />
      </div>

      <SignalPreview />

      <div class="zone-indicator">
        <span class="zone-name">{{ zoneName }}</span>
        <span v-if="isPlaying" class="playing-indicator">
          <span class="bar"></span>
          <span class="bar"></span>
          <span class="bar"></span>
        </span>
        <span v-else-if="state === 'paused'" class="paused-indicator">⏸</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
/*
 * ============================================
 * TYPOGRAPHY
 * Uses token-based container queries for responsive scaling.
 * See: packages/client/src/styles/tokens.css
 * ============================================
 */
.detailed-layout {
  container-type: inline-size;
  container-name: layout;

  /* Base styles */
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  justify-content: center;
  padding: 2rem;
  gap: 2rem;
  color: var(--text-color, #fff);
  transition: background 0.5s ease-out;
}

@media (min-width: 768px) and (min-aspect-ratio: 1/1) {
  .detailed-layout {
    flex-direction: row;
    padding: 3rem;
    gap: 3rem;
  }
}

.artwork-container {
  position: relative;
  flex-shrink: 0;
  aspect-ratio: 1;
  max-height: 70vh;
  width: calc(100% * var(--artwork-scale, 1));
  max-width: 100%;
  align-self: center;
}

.artwork-container :deep(.album-rating-metadata) {
  position: absolute;
  margin-top: 0;
}

@media (min-width: 768px) and (min-aspect-ratio: 1/1) {
  .artwork-container {
    max-height: none;
    height: 100%;
    width: auto;
    max-width: calc(50% * var(--artwork-scale, 1));
  }
}

.artwork {
  width: 100%;
  height: 100%;
  object-fit: contain;
  border-radius: 8px;
}

.artwork-placeholder {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  background: #1a1a1a;
  border-radius: 8px;
  color: #444;
}

.artwork-placeholder svg {
  width: 40%;
  height: 40%;
}

.info-container {
  flex: 1;
  display: flex;
  flex-direction: column;
  justify-content: center;
  min-width: 0;
}

.track-info {
  margin-bottom: 2rem;
}

.title {
  font-size: calc(var(--text-xl) * var(--font-scale, 1));
  font-weight: var(--font-semibold);
  line-height: var(--leading-tight);
  margin-bottom: 0.5rem;
  overflow: hidden;
  text-overflow: ellipsis;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}

.artist {
  font-size: calc(var(--text-lg) * var(--font-scale, 1));
  font-weight: var(--font-normal);
  line-height: var(--leading-snug);
  color: var(--text-secondary, rgba(255, 255, 255, 0.8));
  margin-bottom: 0.25rem;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.album {
  font-size: calc(var(--text-base) * var(--font-scale, 1));
  font-weight: var(--font-normal);
  line-height: var(--leading-snug);
  color: var(--text-tertiary, rgba(255, 255, 255, 0.5));
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.no-playback {
  text-align: center;
}

.no-playback p {
  font-size: calc(var(--text-xl) * var(--font-scale, 1));
  color: var(--text-tertiary);
}

.no-playback .zone-hint {
  font-size: calc(var(--text-base) * var(--font-scale, 1));
  margin-top: 0.5rem;
}

.progress-container {
  margin-bottom: 2rem;
}

.progress-container :deep(.up-next-preview) {
  margin-top: 0.4rem;
  font-size: calc(var(--text-sm) * var(--font-scale, 1));
}

.zone-indicator {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  color: var(--text-tertiary, rgba(255, 255, 255, 0.5));
  font-size: calc(var(--text-sm) * var(--font-scale, 1));
}

.zone-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.playing-indicator {
  display: flex;
  align-items: flex-end;
  gap: 2px;
  height: 14px;
}

.playing-indicator .bar {
  width: 3px;
  background: #4ade80;
  border-radius: 1px;
  animation: equalizer 0.8s ease-in-out infinite;
}

.playing-indicator .bar:nth-child(1) {
  height: 40%;
  animation-delay: 0s;
}

.playing-indicator .bar:nth-child(2) {
  height: 100%;
  animation-delay: 0.2s;
}

.playing-indicator .bar:nth-child(3) {
  height: 60%;
  animation-delay: 0.4s;
}

@keyframes equalizer {
  0%, 100% {
    transform: scaleY(0.3);
  }
  50% {
    transform: scaleY(1);
  }
}

.paused-indicator {
  font-size: calc(var(--text-xs) * var(--font-scale, 1));
}

/* Container Query Typography Scaling */
@container layout (min-width: 500px) {
  .title {
    font-size: calc(var(--text-2xl) * var(--font-scale, 1));
  }

  .artist {
    font-size: calc(var(--text-xl) * var(--font-scale, 1));
  }

  .album {
    font-size: calc(var(--text-lg) * var(--font-scale, 1));
  }

  .zone-indicator {
    font-size: calc(var(--text-base) * var(--font-scale, 1));
  }
}

@container layout (min-width: 700px) {
  .title {
    font-size: calc(var(--text-3xl) * var(--font-scale, 1));
  }

  .artist {
    font-size: calc(var(--text-2xl) * var(--font-scale, 1));
  }

  .album {
    font-size: calc(var(--text-xl) * var(--font-scale, 1));
  }
}

@container layout (min-width: 1000px) {
  .title {
    font-size: calc(var(--text-4xl) * var(--font-scale, 1));
  }

  .artist {
    font-size: calc(var(--text-3xl) * var(--font-scale, 1));
  }

  .album {
    font-size: calc(var(--text-2xl) * var(--font-scale, 1));
  }
}
</style>
