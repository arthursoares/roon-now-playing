<script setup lang="ts">
import { computed, inject } from 'vue';
import type { AudioSignalFrame, BackgroundType, PlaybackState, Track } from '@roon-screen-cover/shared';
import DedicatedSpectrum from '../components/DedicatedSpectrum.vue';
import DedicatedVu from '../components/DedicatedVu.vue';
import DynamicBackground from '../components/DynamicBackground.vue';
import NowPlayingStrip from '../components/NowPlayingStrip.vue';
import type { PlaybackProgress } from '../utils/progress';
import { AUDIO_SIGNAL_CONTEXT, formatAudioSignalOutput } from '../components/audioSignal';
import { useBackgroundStyle } from '../composables/useBackgroundStyle';
import { useColorExtraction } from '../composables/useColorExtraction';
import { isDynamicBackground } from '../utils/backgrounds';

const props = defineProps<{
  kind: 'vu' | 'spectrum';
  track: Track | null;
  state: PlaybackState;
  isPlaying: boolean;
  playback: PlaybackProgress;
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

      <NowPlayingStrip
        :track="track"
        :artwork-url="artworkUrl"
        :zone-name="zoneName"
        :playback="playback"
        :signal-output="signalOutput"
      />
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

@media (max-width: 680px), (max-aspect-ratio: 3 / 4) {
  .instrument-content {
    gap: 10px;
    padding: 11px 12px;
  }
}
</style>
