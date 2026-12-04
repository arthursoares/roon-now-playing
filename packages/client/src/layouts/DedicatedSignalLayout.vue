<script setup lang="ts">
import { computed, inject } from 'vue';
import type { AudioSignalFrame, BackgroundType, PlaybackState, Track } from '@roon-screen-cover/shared';
import DedicatedSpectrum from '../components/DedicatedSpectrum.vue';
import DedicatedVu from '../components/DedicatedVu.vue';
import DynamicBackground from '../components/DynamicBackground.vue';
import ProgressBar from '../components/ProgressBar.vue';
import AlbumRatingMetadata from '../components/AlbumRatingMetadata.vue';
import TrackFavoriteIcon from '../components/TrackFavoriteIcon.vue';
import UpNext from '../components/UpNext.vue';
import { AUDIO_SIGNAL_CONTEXT, formatAudioSignalOutput } from '../components/audioSignal';
import { useBackgroundStyle } from '../composables/useBackgroundStyle';
import { useColorExtraction } from '../composables/useColorExtraction';
import { isDynamicBackground } from '../utils/backgrounds';

const props = defineProps<{
  kind: 'vu' | 'spectrum';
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

const signalContext = inject(AUDIO_SIGNAL_CONTEXT, null);
const frame = computed(() => signalContext?.signal.value ?? null);
const artwork = computed(() => props.artworkUrl);
const background = computed(() => props.background);
const { colors, vibrantGradient, palette } = useColorExtraction(artwork);
const { style: backgroundStyle } = useBackgroundStyle(background, colors, vibrantGradient);

const usesDynamicBackground = computed(() => isDynamicBackground(props.background));

function isFinitePair(value: unknown): value is [number, number] {
  return Array.isArray(value)
    && value.length === 2
    && value.every((level) => typeof level === 'number' && Number.isFinite(level));
}

function hasValidSpectrum(value: unknown): value is number[] {
  return Array.isArray(value)
    && value.length === 24
    && value.every((level) => typeof level === 'number' && Number.isFinite(level));
}

const activeFrame = computed<AudioSignalFrame | null>(() => {
  if (!props.isPlaying || !frame.value) return null;
  if (props.kind === 'vu') {
    return isFinitePair(frame.value.rms_dbfs) ? frame.value : null;
  }
  return hasValidSpectrum(frame.value.spectrum_dbfs) ? frame.value : null;
});

const vuLevels = computed<readonly [number, number]>(() =>
  activeFrame.value?.rms_dbfs ?? [-120, -120]
);
const spectrumBands = computed<readonly number[]>(() =>
  activeFrame.value?.spectrum_dbfs ?? []
);
const signalOutput = computed(() =>
  activeFrame.value ? formatAudioSignalOutput(activeFrame.value) : ''
);
const fallbackStatus = computed(() => {
  if (props.isPlaying) return 'Waiting for live audio';
  if (props.state === 'paused') return 'Paused';
  return props.track ? 'Stopped' : 'No playback';
});
</script>

<template>
  <section
    class="instrument-layout"
    :class="[`${kind}-layout`, `instrument-layout--${kind}`]"
    :style="backgroundStyle"
  >
    <DynamicBackground
      v-if="usesDynamicBackground"
      class="background-effect"
      :type="background"
      :artwork-url="artworkUrl"
      :palette="palette"
      :vibrant-gradient="vibrantGradient"
      aria-hidden="true"
    />

    <div class="instrument-content">
      <main class="instrument-stage">
        <DedicatedVu
          v-if="kind === 'vu' && activeFrame"
          :levels="vuLevels"
        />
        <DedicatedSpectrum
          v-else-if="kind === 'spectrum' && activeFrame"
          :bands="spectrumBands"
        />
        <div v-else class="stage-fallback">
          <img
            v-if="artworkUrl"
            class="artwork stage-artwork"
            :src="artworkUrl"
            :alt="track?.album || 'Album artwork'"
          />
          <div v-else class="artwork-placeholder" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="currentColor">
              <path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z" />
            </svg>
          </div>
          <p class="fallback-status">{{ fallbackStatus }}</p>
        </div>
      </main>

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
            :progress="progress"
            :current-time="currentTime"
            :duration="duration"
            show-time
          />
        </div>

        <div class="strip-source" aria-live="polite">
          <span>{{ zoneName }}</span>
          <strong v-if="signalOutput">{{ signalOutput }}</strong>
        </div>
      </footer>
    </div>
  </section>
</template>

<style scoped>
.instrument-layout {
  position: relative;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  color: var(--text-color, #fff);
  container-type: inline-size;
}

.background-effect {
  position: absolute;
  inset: 0;
}

.instrument-content {
  position: relative;
  z-index: 1;
  display: grid;
  grid-template-rows: minmax(0, 1fr) auto;
  gap: clamp(12px, 1.4cqi, 52px);
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  padding: clamp(14px, 2.8cqi, 110px) clamp(14px, 3.8cqi, 145px);
}

.instrument-stage {
  display: grid;
  min-width: 0;
  min-height: 0;
  align-items: stretch;
  overflow: hidden;
}

.stage-fallback {
  position: relative;
  display: grid;
  min-width: 0;
  min-height: 0;
  place-items: center;
}

.stage-artwork {
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  object-fit: contain;
}

.artwork-placeholder {
  display: grid;
  width: min(52%, 420px);
  aspect-ratio: 1;
  place-items: center;
  color: var(--text-tertiary, rgba(255, 255, 255, 0.35));
}

.artwork-placeholder svg {
  width: 44%;
}

.fallback-status {
  position: absolute;
  right: clamp(8px, 1cqi, 28px);
  bottom: clamp(8px, 1cqi, 28px);
  margin: 0;
  padding: 0.45em 0.7em;
  border: 1px solid color-mix(in srgb, currentColor 18%, transparent);
  border-radius: 999px;
  color: var(--text-secondary, rgba(255, 255, 255, 0.78));
  background: color-mix(in srgb, var(--text-color, #fff) 8%, transparent);
  font-size: clamp(11px, 0.82cqi, 30px);
  line-height: 1;
}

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
  .instrument-content {
    gap: 10px;
    padding: 11px 12px;
  }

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
