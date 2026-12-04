<script setup lang="ts">
import { computed } from 'vue';
import type { Track, PlaybackState, BackgroundType } from '@roon-screen-cover/shared';
import DynamicBackground from '../components/DynamicBackground.vue';
import AlbumRatingMetadata from '../components/AlbumRatingMetadata.vue';
import TrackFavoriteIcon from '../components/TrackFavoriteIcon.vue';
import UpNext from '../components/UpNext.vue';
import { useColorExtraction } from '../composables/useColorExtraction';
import { isDynamicBackground } from '../utils/backgrounds';
import { getProgressTransform } from '../utils/progress';

const props = defineProps<{
  track: Track | null;
  state: PlaybackState;
  isPlaying: boolean;
  progress: number;
  currentTime: string;
  duration: string;
  artworkUrl: string | null;
  zoneName: string;
  background: BackgroundType;
}>();

const artworkUrlRef = computed(() => props.artworkUrl);
const { palette, vibrantGradient } = useColorExtraction(artworkUrlRef);

const usesDynamicBackground = computed(() =>
  isDynamicBackground(props.background)
);
const rootComponent = computed(() => usesDynamicBackground.value ? DynamicBackground : 'div');
const backgroundBindings = computed(() => usesDynamicBackground.value
  ? {
      type: props.background,
      artworkUrl: props.artworkUrl,
      palette: palette.value,
      vibrantGradient: vibrantGradient.value,
    }
  : {}
);
</script>

<template>
  <component :is="rootComponent" v-bind="backgroundBindings" class="minimal-layout">
    <!-- The classic background (including legacy aliases) uses full artwork under the overlay. -->
    <div v-if="!usesDynamicBackground" class="artwork-background">
      <img
        v-if="artworkUrl"
        :src="artworkUrl"
        :alt="track?.album || 'Album artwork'"
        class="artwork"
      />
      <div v-else class="artwork-placeholder">
        <svg viewBox="0 0 24 24" fill="currentColor">
          <path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z"/>
        </svg>
      </div>
    </div>

    <div class="overlay">
      <div v-if="track" class="track-info">
        <h1 class="title">{{ track.title }}<TrackFavoriteIcon /></h1>
        <p class="artist">{{ track.artist }}</p>
        <div class="album-details">
          <p class="album">{{ track.album }}</p>
          <AlbumRatingMetadata />
        </div>
        <UpNext class="up-next-preview" />
      </div>
      <div v-else class="no-playback">
        <p>No playback</p>
      </div>

      <div class="progress-line">
        <div class="progress-fill" :style="{ transform: getProgressTransform(progress) }"></div>
      </div>
    </div>
  </component>
</template>

<style scoped>
/*
 * ============================================
 * TYPOGRAPHY
 * Uses token-based container queries for responsive scaling.
 * See: packages/client/src/styles/tokens.css
 * ============================================
 */
.minimal-layout {
  container-type: inline-size;
  container-name: layout;

  /* Base styles */
  width: 100%;
  height: 100%;
  position: relative;
  background: #000;
  color: #fff;
}

.artwork-background {
  position: absolute;
  inset: 0;
}

.artwork {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.artwork-placeholder {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  background: #1a1a1a;
  color: #333;
}

.artwork-placeholder svg {
  width: 30%;
  height: 30%;
  max-width: 200px;
  max-height: 200px;
}

.overlay {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
  background: linear-gradient(
    to top,
    rgba(0, 0, 0, 0.8) 0%,
    rgba(0, 0, 0, 0.4) 30%,
    transparent 60%
  );
  padding: 2rem;
}

.track-info {
  margin-bottom: 1rem;
}

.title {
  font-size: calc(var(--text-xl) * var(--font-scale, 1));
  font-weight: var(--font-semibold);
  line-height: var(--leading-tight);
  margin-bottom: 0.25rem;
  text-shadow: 0 2px 8px rgba(0, 0, 0, 0.5);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.artist {
  font-size: calc(var(--text-lg) * var(--font-scale, 1));
  font-weight: var(--font-normal);
  line-height: var(--leading-snug);
  color: rgba(255, 255, 255, 0.8);
  text-shadow: 0 1px 4px rgba(0, 0, 0, 0.5);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.album-details {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  width: fit-content;
  max-width: min(100%, 32rem);
  color: rgba(255, 255, 255, 0.7);
  text-shadow: 0 1px 4px rgba(0, 0, 0, 0.5);
}

.album {
  min-width: 0;
  margin: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: calc(var(--text-base) * var(--font-scale, 1));
}

/* Size comes from the shared rating component; only lay it out here. */
.album-details :deep(.album-rating-metadata) {
  flex: 0 0 auto;
  gap: 0.6em;
  margin-top: 0;
}

/* Full-bleed artwork: pin the queue to this layout's white palette and
   reuse the artist line's shadow so it stays readable over bright covers. */
.track-info :deep(.up-next-preview) {
  --text-color: #fff;
  --text-secondary: rgba(255, 255, 255, 0.8);
  --text-tertiary: rgba(255, 255, 255, 0.7);
  margin-top: 0.45rem;
  font-size: calc(var(--text-sm) * var(--font-scale, 1));
  text-shadow: 0 1px 4px rgba(0, 0, 0, 0.5);
}

.no-playback {
  margin-bottom: 1rem;
}

.no-playback p {
  font-size: calc(var(--text-xl) * var(--font-scale, 1));
  font-weight: var(--font-normal);
  line-height: var(--leading-snug);
  color: rgba(255, 255, 255, 0.6);
}

.progress-line {
  height: 3px;
  background: rgba(255, 255, 255, 0.2);
  border-radius: 2px;
  overflow: hidden;
}

.progress-fill {
  width: 100%;
  height: 100%;
  background: rgba(255, 255, 255, 0.9);
  transform-origin: left center;
  transition: transform 0.1s linear;
  will-change: transform;
}

/* Container Query Typography Scaling */
@container layout (min-width: 500px) {
  .title {
    font-size: calc(var(--text-2xl) * var(--font-scale, 1));
  }

  .artist {
    font-size: calc(var(--text-xl) * var(--font-scale, 1));
  }

  .no-playback p {
    font-size: calc(var(--text-2xl) * var(--font-scale, 1));
  }
}

@container layout (min-width: 700px) {
  .title {
    font-size: calc(var(--text-3xl) * var(--font-scale, 1));
  }

  .artist {
    font-size: calc(var(--text-2xl) * var(--font-scale, 1));
  }

  .no-playback p {
    font-size: calc(var(--text-3xl) * var(--font-scale, 1));
  }
}

@container layout (min-width: 1000px) {
  .title {
    font-size: calc(var(--text-4xl) * var(--font-scale, 1));
  }

  .artist {
    font-size: calc(var(--text-3xl) * var(--font-scale, 1));
  }

  .no-playback p {
    font-size: calc(var(--text-4xl) * var(--font-scale, 1));
  }
}
</style>
