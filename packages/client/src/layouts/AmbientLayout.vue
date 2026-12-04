<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { Track, PlaybackState, BackgroundType } from '@roon-screen-cover/shared';
import { useColorExtraction } from '../composables/useColorExtraction';
import { useBackgroundStyle } from '../composables/useBackgroundStyle';
import { isDynamicBackground } from '../utils/backgrounds';
import ProgressBar from '../components/ProgressBar.vue';
import DynamicBackground from '../components/DynamicBackground.vue';
import SignalPreview from '../components/SignalPreview.vue';
import AlbumRatingMetadata from '../components/AlbumRatingMetadata.vue';
import TrackFavoriteIcon from '../components/TrackFavoriteIcon.vue';
import UpNext from '../components/UpNext.vue';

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

const backgroundRef = computed(() => props.background);
const artworkUrlRef = computed(() => props.artworkUrl);
const { colors, vibrantGradient, palette, isTransitioning } = useColorExtraction(artworkUrlRef);
const { style: backgroundStyle } = useBackgroundStyle(backgroundRef, colors, vibrantGradient);

const usesDynamicBackground = computed(() =>
  isDynamicBackground(props.background)
);

// Track previous artwork for crossfade
const displayedArtwork = ref<string | null>(null);
const previousArtwork = ref<string | null>(null);
const artworkTransitioning = ref(false);

watch(
  () => props.artworkUrl,
  (newUrl, oldUrl) => {
    if (newUrl !== oldUrl) {
      previousArtwork.value = displayedArtwork.value;
      displayedArtwork.value = newUrl;
      artworkTransitioning.value = true;

      setTimeout(() => {
        artworkTransitioning.value = false;
        previousArtwork.value = null;
      }, 500);
    }
  },
  { immediate: true }
);

const ambientStyle = computed(() => {
  // CSS variables for ambient-specific styling (used by all background types)
  const cssVariables = {
    '--bg-color': colors.value.background,
    '--bg-edge': colors.value.backgroundEdge,
    '--shadow-color': colors.value.shadow,
    // Progress bar customization
    '--progress-bar-height': '6px',
    '--progress-time-size': 'clamp(14px, 1.5vw, 18px)',
    '--progress-bar-bg': colors.value.text === '#1a1a1a'
      ? 'rgba(0, 0, 0, 0.15)'
      : 'rgba(255, 255, 255, 0.15)',
    '--progress-bar-fill': colors.value.text === '#1a1a1a'
      ? 'rgba(0, 0, 0, 0.6)'
      : 'rgba(255, 255, 255, 0.8)',
  };

  // For new background types, DynamicBackground handles the background
  // We only provide CSS variables
  if (usesDynamicBackground.value) {
    return cssVariables;
  }

  // For original types, include the background styling
  const baseStyle = { ...backgroundStyle.value };

  // For ambient layout, use radial gradient when gradient-radial or dominant is selected
  if (props.background === 'gradient-radial' || props.background === 'dominant') {
    baseStyle.background = `radial-gradient(ellipse 120% 100% at 30% 50%, ${colors.value.background} 0%, ${colors.value.backgroundEdge} 100%)`;
  }

  return {
    ...baseStyle,
    ...cssVariables,
  };
});
</script>

<template>
  <DynamicBackground
    v-if="usesDynamicBackground"
    :type="background"
    :artwork-url="artworkUrl"
    :palette="palette"
    :vibrant-gradient="vibrantGradient"
    class="ambient-layout"
    :class="{ transitioning: isTransitioning }"
    :style="ambientStyle"
  >
    <div class="safe-zone">
      <div class="content">
        <!-- Left column: Artwork -->
        <div class="artwork-column">
          <div class="artwork-wrapper">
            <!-- Previous artwork (for crossfade) -->
            <img
              v-if="previousArtwork && artworkTransitioning"
              :src="previousArtwork"
              alt=""
              class="artwork artwork-previous"
            />
            <!-- Current artwork -->
            <img
              v-if="displayedArtwork"
              :src="displayedArtwork"
              :alt="track?.album || 'Album artwork'"
              class="artwork"
              :class="{ 'artwork-entering': artworkTransitioning }"
            />
            <div v-else class="artwork-placeholder">
              <svg viewBox="0 0 24 24" fill="currentColor">
                <path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z"/>
              </svg>
            </div>
          </div>
          <AlbumRatingMetadata v-if="track" />
        </div>

        <!-- Right column: Metadata -->
        <div class="metadata-column">
          <div v-if="track" class="track-info">
            <h1 class="title">{{ track.title }}<TrackFavoriteIcon /></h1>
            <p class="artist">{{ track.artist }}</p>
            <p class="album">{{ track.album }}</p>
          </div>
          <div v-else class="no-playback">
            <p class="no-playback-text">No playback</p>
            <p class="zone-hint">{{ zoneName }}</p>
          </div>

          <!-- Progress bar -->
          <div v-if="track" class="progress-container">
            <ProgressBar
              :progress="progress"
              :current-time="currentTime"
              :duration="duration"
              :show-time="true"
            />
            <UpNext class="up-next-preview" show-artist />
          </div>

          <SignalPreview />

          <!-- Zone indicator -->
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
    </div>
  </DynamicBackground>

  <div
    v-else
    class="ambient-layout"
    :class="{ transitioning: isTransitioning }"
    :style="ambientStyle"
  >
    <div class="safe-zone">
      <div class="content">
        <!-- Left column: Artwork -->
        <div class="artwork-column">
          <div class="artwork-wrapper">
            <!-- Previous artwork (for crossfade) -->
            <img
              v-if="previousArtwork && artworkTransitioning"
              :src="previousArtwork"
              alt=""
              class="artwork artwork-previous"
            />
            <!-- Current artwork -->
            <img
              v-if="displayedArtwork"
              :src="displayedArtwork"
              :alt="track?.album || 'Album artwork'"
              class="artwork"
              :class="{ 'artwork-entering': artworkTransitioning }"
            />
            <div v-else class="artwork-placeholder">
              <svg viewBox="0 0 24 24" fill="currentColor">
                <path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z"/>
              </svg>
            </div>
          </div>
          <AlbumRatingMetadata v-if="track" />
        </div>

        <!-- Right column: Metadata -->
        <div class="metadata-column">
          <div v-if="track" class="track-info">
            <h1 class="title">{{ track.title }}<TrackFavoriteIcon /></h1>
            <p class="artist">{{ track.artist }}</p>
            <p class="album">{{ track.album }}</p>
          </div>
          <div v-else class="no-playback">
            <p class="no-playback-text">No playback</p>
            <p class="zone-hint">{{ zoneName }}</p>
          </div>

          <!-- Progress bar -->
          <div v-if="track" class="progress-container">
            <ProgressBar
              :progress="progress"
              :current-time="currentTime"
              :duration="duration"
              :show-time="true"
            />
            <UpNext class="up-next-preview" show-artist />
          </div>

          <SignalPreview />

          <!-- Zone indicator -->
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
.ambient-layout {
  container-type: inline-size;
  container-name: layout;

  /* Base styles */
  width: 100%;
  height: 100%;
  color: var(--text-color);
  transition: background 0.5s ease-out;
  overflow: hidden;
}

.ambient-layout.transitioning {
  transition: background 0.5s ease-out;
}

.safe-zone {
  width: 100%;
  height: 100%;
  padding: 5%; /* Overscan safe */
  box-sizing: border-box;
}

.content {
  width: 100%;
  height: 100%;
  padding: 2.5%; /* Content safe = 7.5% total */
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 2rem;
}

@media (min-width: 900px) and (min-aspect-ratio: 1/1) {
  .content {
    flex-direction: row;
    align-items: center;
    gap: 5%;
  }
}

/* Artwork Column */
.artwork-column {
  flex: 0 0 auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  align-self: center;
  width: calc(100% * var(--artwork-scale, 1));
  max-width: 100%;
}

@media (min-width: 900px) and (min-aspect-ratio: 1/1) {
  .artwork-column {
    width: calc(55% * var(--artwork-scale, 1));
    max-width: 55%;
    flex: 0 0 auto;
  }
}

/* The wrapper is the visible square cover (object-fit: cover), so stretch the
   rating row to it: stars on the left edge, heart on the right edge. */
.artwork-column :deep(.album-rating-metadata) {
  align-self: stretch;
}

.artwork-wrapper {
  position: relative;
  width: 100%;
  aspect-ratio: 1;
  border-radius: 8px;
  overflow: hidden;
  box-shadow:
    0 8px 30px var(--shadow-color),
    0 4px 15px var(--shadow-color);
}

.artwork {
  width: 100%;
  height: 100%;
  object-fit: cover;
  transition: opacity 0.5s ease-out;
}

.artwork-previous {
  position: absolute;
  inset: 0;
  z-index: 1;
  opacity: 1;
  animation: fadeOut 0.5s ease-out forwards;
}

.artwork-entering {
  animation: fadeIn 0.5s ease-out;
}

@keyframes fadeOut {
  from { opacity: 1; }
  to { opacity: 0; }
}

@keyframes fadeIn {
  from { opacity: 0; }
  to { opacity: 1; }
}

.artwork-placeholder {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--bg-edge);
  color: var(--text-tertiary);
}

.artwork-placeholder svg {
  width: 30%;
  height: 30%;
  opacity: 0.5;
}

/* Metadata Column */
.metadata-column {
  flex: 1;
  display: flex;
  flex-direction: column;
  justify-content: center;
  min-width: 0;
  padding-right: 2.5%; /* Extra text safe margin */
}

@media (min-width: 900px) and (min-aspect-ratio: 1/1) {
  .metadata-column {
    flex: 0 0 40%;
  }
}

.track-info {
  margin-bottom: 2rem;
}

/* Typography - 10ft UI Scale, Title-first like Detailed */
.title {
  font-size: calc(var(--text-xl) * var(--font-scale, 1));
  font-weight: var(--font-semibold);
  line-height: var(--leading-tight);
  margin: 0;
  margin-bottom: 0.4em;
  color: var(--text-color);

  /* Two lines with ellipsis */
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
  margin: 0;
  margin-bottom: 0.2em;
  color: var(--text-secondary);

  /* Single line with ellipsis */
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.album {
  font-size: calc(var(--text-base) * var(--font-scale, 1));
  font-weight: var(--font-normal);
  line-height: var(--leading-snug);
  margin: 0;
  color: var(--text-tertiary);

  /* Single line with ellipsis */
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* Progress Bar */
.progress-container {
  margin-bottom: 2rem;
}

.progress-container :deep(.up-next-preview) {
  margin-top: 0.4rem;
  font-size: calc(var(--text-sm) * var(--font-scale, 1));
}

/* Zone Indicator */
.zone-indicator {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  color: var(--text-tertiary);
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
  gap: 3px;
  height: 18px;
}

.playing-indicator .bar {
  width: 4px;
  background: currentColor;
  border-radius: 2px;
  animation: equalizer 0.8s ease-in-out infinite;
  opacity: 0.8;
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
  font-size: 1em;
  opacity: 0.8;
}

/* No playback state */
.no-playback {
  text-align: left;
}

.no-playback-text {
  font-size: calc(var(--text-xl) * var(--font-scale, 1));
  color: var(--text-tertiary);
  margin: 0;
}

.zone-hint {
  font-size: calc(var(--text-base) * var(--font-scale, 1));
  color: var(--text-tertiary);
  margin: 0;
  margin-top: 0.5em;
  opacity: 0.7;
}

/* Mobile adjustments */
@media (max-width: 899px) {
  .content {
    justify-content: center;
  }

  .metadata-column {
    text-align: center;
    padding-right: 0;
  }

  .title,
  .artist,
  .album {
    max-width: 100%;
  }

  .track-info {
    display: flex;
    flex-direction: column;
    align-items: center;
  }

  .zone-indicator {
    justify-content: center;
  }

  .no-playback {
    text-align: center;
  }

  /* Keep the label and title together as one centered group. */
  .progress-container :deep(.up-next-preview) {
    justify-content: center;
  }

  .progress-container :deep(.up-next-item) {
    flex: 0 1 auto;
  }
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

  .no-playback-text {
    font-size: calc(var(--text-2xl) * var(--font-scale, 1));
  }

  .zone-hint {
    font-size: calc(var(--text-lg) * var(--font-scale, 1));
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

  .no-playback-text {
    font-size: calc(var(--text-3xl) * var(--font-scale, 1));
  }

  .zone-hint {
    font-size: calc(var(--text-2xl) * var(--font-scale, 1));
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

  .no-playback-text {
    font-size: calc(var(--text-4xl) * var(--font-scale, 1));
  }

  .zone-hint {
    font-size: calc(var(--text-3xl) * var(--font-scale, 1));
  }
}
</style>
