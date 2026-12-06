<script setup lang="ts">
import type { Track } from '@roon-screen-cover/shared';
import AlbumRatingMetadata from './AlbumRatingMetadata.vue';
import ProgressBar from './ProgressBar.vue';
import TrackFavoriteIcon from './TrackFavoriteIcon.vue';
import UpNext from './UpNext.vue';
import type { PlaybackProgress } from '../utils/progress';

defineProps<{
  track: Track | null;
  artworkUrl: string | null;
  zoneName: string;
  playback: PlaybackProgress;
  /** DAC/format summary shown under the zone name; omitted when empty. */
  signalOutput?: string;
}>();
</script>

<template>
  <footer class="instrument-strip" aria-label="Now playing">
    <div class="strip-cover">
      <img
        v-if="artworkUrl"
        class="artwork strip-artwork"
        :src="artworkUrl"
        :alt="track?.album || 'Album artwork'"
      />
      <div v-else class="strip-artwork strip-artwork--placeholder" aria-hidden="true" />
      <AlbumRatingMetadata />
    </div>

    <div class="strip-track">
      <template v-if="track">
        <h1 class="strip-title">{{ track.title }}<TrackFavoriteIcon /></h1>
        <p class="strip-artist">{{ track.artist }} · {{ track.album }}</p>
        <UpNext />
      </template>
      <template v-else>
        <h1 class="strip-title">No playback</h1>
        <p class="strip-artist">{{ zoneName }}</p>
      </template>
    </div>

    <div class="strip-progress">
      <ProgressBar
        :playback="playback"
        show-time
      />
    </div>

    <div class="strip-source" aria-live="polite">
      <span>{{ zoneName }}</span>
      <strong v-if="signalOutput">{{ signalOutput }}</strong>
    </div>
  </footer>
</template>

<style scoped>
.instrument-strip {
  display: grid;
  grid-template-columns: auto minmax(0, 1.2fr) minmax(170px, 0.7fr) minmax(0, auto);
  align-items: center;
  gap: clamp(10px, 1.5cqi, 58px);
  min-width: 0;
  padding-top: clamp(10px, 1.15cqi, 44px);
  border-top: 1px solid color-mix(in srgb, currentColor 20%, transparent);
}

.strip-artwork {
  display: block;
  width: clamp(52px, 6.3cqi, 240px);
  aspect-ratio: 1;
  object-fit: cover;
  border-radius: clamp(4px, 0.5cqi, 16px);
}

.strip-cover { min-width: 0; }
.strip-cover :deep(.album-rating-metadata) {
  --album-rating-font-size: clamp(9px, 0.72cqi, 25px);
  margin-top: 0.25rem;
}

.strip-artwork--placeholder {
  background: color-mix(in srgb, currentColor 8%, transparent);
}

.strip-track,
.strip-progress,
.strip-source {
  min-width: 0;
}

.strip-title {
  margin: 0;
  overflow-wrap: anywhere;
  color: var(--text-color, #fff);
  font-size: clamp(19px, 2.05cqi, 80px);
  font-weight: var(--font-semibold, 600);
  line-height: var(--leading-tight, 1.11);
  letter-spacing: -0.025em;
}

.strip-artist {
  margin: 0.24em 0 0;
  overflow-wrap: anywhere;
  color: var(--text-secondary, rgba(255, 255, 255, 0.77));
  font-size: clamp(12px, 1.22cqi, 47px);
  line-height: var(--leading-snug, 1.26);
}

.strip-progress {
  --progress-time-size: clamp(10px, 0.85cqi, 34px);
  --progress-bar-height: clamp(3px, 0.23cqi, 9px);
}

.strip-source {
  display: grid;
  justify-items: end;
  text-align: right;
  color: var(--text-secondary, rgba(255, 255, 255, 0.77));
  font-size: clamp(10px, 0.89cqi, 36px);
  font-variant-numeric: tabular-nums;
  line-height: 1.25;
  max-width: min(33vw, 42ch);
  overflow-wrap: anywhere;
}

.strip-source strong {
  color: var(--text-color, #fff);
  font-weight: var(--font-semibold, 600);
}

.strip-source > span:first-child {
  opacity: 0.76;
}

@media (max-width: 680px), (max-aspect-ratio: 3 / 4) {
  .instrument-strip {
    grid-template-columns: auto minmax(0, 1fr) auto;
    gap: 6px 9px;
  }

  .strip-track {
    grid-column: 2;
  }

  .strip-progress {
    grid-row: 2;
    grid-column: 1 / -1;
  }

  .strip-source {
    grid-row: 1;
    grid-column: 3;
    max-width: 30vw;
  }
}
</style>
