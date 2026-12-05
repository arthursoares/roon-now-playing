<script setup lang="ts">
import { computed } from 'vue';
import type { Track, PlaybackState, BackgroundType } from '@roon-screen-cover/shared';
import ProgressBar from '../components/ProgressBar.vue';
import AlbumRatingMetadata from '../components/AlbumRatingMetadata.vue';
import TrackFavoriteIcon from '../components/TrackFavoriteIcon.vue';
import UpNext from '../components/UpNext.vue';
import type { PlaybackProgress } from '../utils/progress';
import { useColorExtraction } from '../composables/useColorExtraction';
import { getEffectiveBackground } from '../utils/layoutOptions';

const props = defineProps<{
  track: Track | null;
  state: PlaybackState;
  isPlaying: boolean;
  playback: PlaybackProgress;
  artworkUrl: string | null;
  zoneName: string;
  background: BackgroundType;
}>();

const artworkUrlRef = computed(() => props.artworkUrl);
const { colors } = useColorExtraction(artworkUrlRef);

// Only support basic backgrounds for legacy compatibility
const effectiveBackground = computed(() => getEffectiveBackground('basic', props.background));
const backgroundColor = computed(() => {
  switch (effectiveBackground.value) {
    case 'white':
      return '#ffffff';
    case 'dominant':
      return colors.value.background || '#000000';
    case 'black':
    default:
      return '#000000';
  }
});

const textColor = computed(() => {
  if (effectiveBackground.value === 'white') return '#000000';
  if (effectiveBackground.value === 'dominant' && colors.value.mode === 'light') return '#000000';
  return '#ffffff';
});

const secondaryTextColor = computed(() => {
  if (effectiveBackground.value === 'white') return 'rgba(0, 0, 0, 0.7)';
  if (effectiveBackground.value === 'dominant' && colors.value.mode === 'light') return 'rgba(0, 0, 0, 0.7)';
  return 'rgba(255, 255, 255, 0.7)';
});
</script>

<template>
  <div
    class="basic-layout"
    :style="{
      backgroundColor: backgroundColor,
      color: textColor,
      '--text-secondary': secondaryTextColor,
      '--progress-bar-bg': textColor === '#000000' ? 'rgba(0,0,0,0.1)' : 'rgba(255,255,255,0.2)',
      '--progress-bar-fill': textColor,
    }"
  >
    <div class="content">
      <!-- Artwork -->
      <div class="artwork-wrapper">
        <div class="artwork-inner">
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
        <AlbumRatingMetadata />
      </div>

      <!-- Track Info -->
      <div class="info">
        <div v-if="track" class="track-info">
          <h1 class="title">{{ track.title }}<TrackFavoriteIcon /></h1>
          <p class="artist">{{ track.artist }}</p>
          <p class="album">{{ track.album }}</p>
          <UpNext />
        </div>
        <div v-else class="no-playback">
          <p>No playback</p>
          <p class="zone-hint">{{ zoneName }}</p>
        </div>

        <!-- Progress Bar -->
        <div v-if="track" class="progress-section">
          <ProgressBar :playback="playback" />
          <div class="time-display">
            <span>{{ playback.elapsed.value }}</span>
            <span>{{ playback.duration.value }}</span>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
/*
 * Legacy fallback. BasicLayout targets old browsers (iOS 9/12, etc.) that don't
 * support clamp()/container-query units. The shared --text-* tokens are fluid
 * (clamp + cqi), which those browsers can't resolve — leaving font-size invalid.
 * Restore the fixed scale here so titles/artist/timestamps stay sized.
 */
@supports not (font-size: clamp(1rem, 1cqi, 2rem)) {
  .basic-layout {
    --text-xs: 0.64rem;
    --text-sm: 0.8rem;
    --text-base: 1rem;
    --text-lg: 1.25rem;
    --text-xl: 1.563rem;
    --text-2xl: 1.953rem;
    --text-3xl: 2.441rem;
    --text-4xl: 3.052rem;
    --text-5xl: 3.815rem;
  }
}

/* Base layout - no CSS gap, no aspect-ratio, no clamp() */
.basic-layout {
  width: 100%;
  height: 100%;
  display: -webkit-box;
  display: -webkit-flex;
  display: flex;
  -webkit-box-align: center;
  -webkit-align-items: center;
  align-items: center;
  -webkit-box-pack: center;
  -webkit-justify-content: center;
  justify-content: center;
  padding: 2rem;
  box-sizing: border-box;
  overflow: hidden;
  container-type: inline-size;
}

.content {
  display: -webkit-box;
  display: -webkit-flex;
  display: flex;
  -webkit-box-orient: vertical;
  -webkit-box-direction: normal;
  -webkit-flex-direction: column;
  flex-direction: column;
  -webkit-box-align: center;
  -webkit-align-items: center;
  align-items: center;
  -webkit-box-pack: center;
  -webkit-justify-content: center;
  justify-content: center;
  width: 100%;
  height: 100%;
  max-height: 100%;
}

/* Artwork - using padding-bottom hack for aspect ratio */
.artwork-wrapper {
  width: calc(100% * var(--artwork-scale, 1));
  max-width: 100%;
  -webkit-flex-shrink: 0;
  flex-shrink: 0;
}

.artwork-inner {
  position: relative;
  width: 100%;
  padding-bottom: 100%; /* 1:1 aspect ratio */
}

.artwork {
  position: absolute;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
  -o-object-fit: cover;
  object-fit: cover;
  border-radius: 8px;
}

.artwork-placeholder {
  position: absolute;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
  display: -webkit-box;
  display: -webkit-flex;
  display: flex;
  -webkit-box-align: center;
  -webkit-align-items: center;
  align-items: center;
  -webkit-box-pack: center;
  -webkit-justify-content: center;
  justify-content: center;
  background: rgba(128, 128, 128, 0.2);
  border-radius: 8px;
}

.artwork-placeholder svg {
  width: 30%;
  height: 30%;
  opacity: 0.5;
}

/* Track info - using margins instead of gap */
.info {
  width: 100%;
  text-align: center;
  margin-top: 1.5rem;
  -webkit-flex-shrink: 1;
  flex-shrink: 1;
  min-height: 0;
  overflow: hidden;
}

.track-info > * + * {
  margin-top: 0.25rem;
}

.title {
  font-size: calc(var(--text-xl) * var(--font-scale, 1));
  font-weight: var(--font-semibold);
  margin: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.artist {
  font-size: calc(var(--text-lg) * var(--font-scale, 1));
  margin: 0;
  margin-top: 0.25rem;
  color: var(--text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.album {
  font-size: calc(var(--text-base) * var(--font-scale, 1));
  margin: 0;
  margin-top: 0.25rem;
  color: var(--text-secondary);
  opacity: 0.8;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* Basic only defines --text-secondary; keep the queue label legible on the
   white and light-dominant backgrounds instead of the white fallback. */
.track-info :deep(.up-next-label) {
  color: var(--text-secondary);
}

.no-playback {
  font-size: calc(var(--text-lg) * var(--font-scale, 1));
  opacity: 0.6;
}

.no-playback p {
  margin: 0;
}

.no-playback p + p {
  margin-top: 0.5rem;
}

.zone-hint {
  font-size: calc(var(--text-base) * var(--font-scale, 1));
  opacity: 0.8;
}

/* Progress section */
.progress-section {
  width: 100%;
  max-width: calc(100% * var(--artwork-scale, 1));
  margin-top: 1.5rem;
  margin-left: auto;
  margin-right: auto;
}

.time-display {
  display: -webkit-box;
  display: -webkit-flex;
  display: flex;
  -webkit-box-pack: justify;
  -webkit-justify-content: space-between;
  justify-content: space-between;
  font-size: calc(var(--text-sm) * var(--font-scale, 1));
  color: var(--text-secondary);
  margin-top: 0.5rem;
}

/* Portrait: center "UP NEXT" and the title as one compact group. Uses
   block/inline-block rather than flex so older browsers center it too. */
@media (orientation: portrait) {
  .track-info :deep(.up-next) {
    display: block;
    text-align: center;
  }

  .track-info :deep(.up-next-label),
  .track-info :deep(.up-next-item) {
    display: inline-block;
    vertical-align: middle;
  }

  .track-info :deep(.up-next-item) {
    max-width: 70%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
}

/* Landscape orientation */
@media (orientation: landscape) {
  .content {
    -webkit-box-orient: horizontal;
    -webkit-box-direction: normal;
    -webkit-flex-direction: row;
    flex-direction: row;
    -webkit-box-align: center;
    -webkit-align-items: center;
    align-items: center;
    /* scale the whole row with the viewport so it fills 1440p/4K instead of
       sitting in a fixed 1200px island */
    max-width: 90vw;
  }

  .artwork-wrapper {
    width: calc(40% * var(--artwork-scale, 1));
    max-width: 40%;
    height: 80%;
    /* scale the album with viewport height instead of a fixed 500px cap */
    max-height: 80vh;
  }

  .artwork-inner {
    height: 100%;
    padding-bottom: 0;
  }

  .artwork,
  .artwork-placeholder {
    height: 100%;
    width: auto;
    max-width: 100%;
  }

  .artwork {
    position: relative;
  }

  .artwork-placeholder {
    position: relative;
    aspect-ratio: 1;
  }

  .info {
    width: 50%;
    margin-top: 0;
    margin-left: 2rem;
    text-align: left;
  }

  .progress-section {
    max-width: none;
    margin-left: 0;
  }

  .title {
    font-size: calc(var(--text-2xl) * var(--font-scale, 1));
  }

  .artist {
    font-size: calc(var(--text-lg) * var(--font-scale, 1));
  }

  .album {
    font-size: calc(var(--text-lg) * var(--font-scale, 1));
  }
}

/* Small screens */
@media (max-width: 480px) {
  .basic-layout {
    padding: 1rem;
  }

  .title {
    font-size: calc(var(--text-lg) * var(--font-scale, 1));
  }

  .artist {
    font-size: calc(var(--text-base) * var(--font-scale, 1));
  }

  .album {
    font-size: calc(var(--text-sm) * var(--font-scale, 1));
  }
}

/* Large screens */
@media (min-width: 1200px) and (orientation: landscape) {
  .title {
    font-size: calc(var(--text-3xl) * var(--font-scale, 1));
  }

  .artist {
    font-size: calc(var(--text-xl) * var(--font-scale, 1));
  }

  .album {
    font-size: calc(var(--text-lg) * var(--font-scale, 1));
  }
}
</style>
