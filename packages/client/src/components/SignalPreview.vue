<script setup lang="ts">
import { computed, inject } from 'vue';
import { AUDIO_SIGNAL_CONTEXT, formatAudioSignalOutput } from './audioSignal';

const context = inject(AUDIO_SIGNAL_CONTEXT, null);
const meterSegments = Array.from({ length: 28 }, (_, index) => index + 1);
const meterScale = ['−60', '−48', '−36', '−24', '−12', '0'];
const frequencyLabels = ['60 Hz', '250', '1k', '4k', '16k'];

const mode = computed(() => context?.mode?.value ?? null);
const frame = computed(() => context?.signal?.value ?? null);
const isVisible = computed(() => {
  if (!frame.value) return false;
  if (mode.value === 'stereo') return true;
  return mode.value === 'spectrum' && frame.value.spectrum_dbfs?.length === 24;
});

function meterLevel(dbfs: number): number {
  return Math.max(0, Math.min(1, (dbfs + 60) / 60));
}

function spectrumLevel(dbfs: number): number {
  return Math.max(0, Math.min(1, (dbfs + 120) / 120));
}

function displayDb(dbfs: number): string {
  return `${dbfs.toFixed(1)} dBFS`;
}

const channels = computed(() => {
  const peaks = frame.value?.peak_dbfs ?? [-120, -120];
  const rms = frame.value?.rms_dbfs ?? [-120, -120];
  return [
    {
      name: 'L',
      rmsDbfs: rms[0],
      rmsLevel: meterLevel(rms[0]),
      peakLevel: meterLevel(peaks[0]),
    },
    {
      name: 'R',
      rmsDbfs: rms[1],
      rmsLevel: meterLevel(rms[1]),
      peakLevel: meterLevel(peaks[1]),
    },
  ];
});

const spectrumBands = computed(() =>
  (frame.value?.spectrum_dbfs ?? []).map(spectrumLevel)
);

const dacOutput = computed(() => frame.value ? formatAudioSignalOutput(frame.value) : '');
</script>

<template>
  <section
    v-if="isVisible"
    class="signal-preview"
    :class="`signal-preview--${mode}`"
  >
    <header class="signal-heading">
      <span>{{ mode === 'stereo' ? 'Level' : 'Spectrum' }}</span>
      <span v-if="mode === 'stereo'" class="signal-legend" aria-hidden="true">
        <span class="legend-sample legend-sample--rms"></span> RMS
        <span class="legend-sample legend-sample--peak"></span> Peak
      </span>
    </header>

    <div
      v-if="mode === 'stereo'"
      class="stereo-meters"
      role="img"
      aria-label="Live stereo level meters"
    >
      <div
        v-for="channel in channels"
        :key="channel.name"
        class="meter-row"
      >
        <span class="channel-label">{{ channel.name }}</span>
        <div class="meter-track" aria-hidden="true">
          <span
            v-for="segment in meterSegments"
            :key="segment"
            class="meter-segment"
            :class="{ 'meter-segment--active': segment / meterSegments.length <= channel.rmsLevel }"
          />
          <span
            class="peak-marker"
            :style="{ '--peak-level': channel.peakLevel }"
          />
        </div>
        <output class="level-readout">{{ displayDb(channel.rmsDbfs) }}</output>
      </div>

      <div class="meter-scale" aria-hidden="true">
        <span v-for="label in meterScale" :key="label">{{ label }}</span>
      </div>
    </div>

    <div v-else class="spectrum" role="img" aria-label="Live audio spectrum">
      <div class="spectrum-bars" aria-hidden="true">
        <span
          v-for="(level, index) in spectrumBands"
          :key="index"
          class="spectrum-band"
          :style="{ '--band-level': level }"
        />
      </div>
      <div class="frequency-scale" aria-hidden="true">
        <span v-for="label in frequencyLabels" :key="label">{{ label }}</span>
      </div>
    </div>

    <p class="signal-dac" aria-label="DAC output">{{ dacOutput }}</p>
  </section>
</template>

<style scoped>
.signal-preview {
  --channel-width: clamp(1rem, 1.15cqi, 2.5rem);
  --readout-width: clamp(4.6rem, 5.2cqi, 10rem);
  --meter-column-gap: clamp(0.4rem, 0.62cqi, 1.4rem);
  width: 100%;
  min-width: 0;
  margin: 0 0 clamp(1rem, 2vw, 2rem);
  color: var(--text-color, #fff);
  font: inherit;
}

.signal-heading {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  margin-bottom: clamp(0.35rem, 0.55cqi, 1.2rem);
  color: var(--text-secondary, rgba(255, 255, 255, 0.72));
  font-size: clamp(0.65rem, 0.76cqi, 1.65rem);
  font-weight: 600;
  letter-spacing: 0.09em;
  line-height: 1;
  text-transform: uppercase;
}

.signal-legend {
  display: inline-flex;
  align-items: center;
  gap: 0.3em;
  font-size: 0.82em;
  font-weight: 500;
  letter-spacing: 0.06em;
  opacity: 0.68;
}

.legend-sample {
  display: inline-block;
  color: currentColor;
}

.legend-sample--rms {
  width: 0.75em;
  height: 0.42em;
  margin-left: 0.35em;
  background: currentColor;
  opacity: 0.76;
}

.legend-sample--peak {
  width: 1px;
  height: 0.75em;
  margin-left: 0.45em;
  background: currentColor;
  opacity: 0.72;
}

.stereo-meters,
.spectrum {
  border-top: 1px solid color-mix(in srgb, currentColor 20%, transparent);
  border-bottom: 1px solid color-mix(in srgb, currentColor 12%, transparent);
  padding: clamp(0.5rem, 0.9vw, 0.85rem) 0;
}

.meter-row {
  display: grid;
  grid-template-columns: var(--channel-width) minmax(0, 1fr) var(--readout-width);
  align-items: center;
  column-gap: var(--meter-column-gap);
}

.meter-row + .meter-row {
  margin-top: clamp(0.32rem, 0.45cqi, 1rem);
}

.channel-label,
.level-readout,
.meter-scale,
.frequency-scale {
  color: var(--text-secondary, rgba(255, 255, 255, 0.72));
  font-size: clamp(0.62rem, 0.68cqi, 1.4rem);
  font-variant-numeric: tabular-nums;
}

.channel-label {
  font-weight: 700;
}

.level-readout {
  text-align: right;
}

.meter-track {
  position: relative;
  display: grid;
  grid-template-columns: repeat(28, minmax(1px, 1fr));
  gap: clamp(1px, 0.16cqi, 6px);
  height: clamp(0.48rem, 0.72cqi, 1.5rem);
}

.meter-segment {
  min-width: 1px;
  background: currentColor;
  opacity: 0.11;
}

.meter-segment--active {
  opacity: 0.76;
}

.peak-marker {
  position: absolute;
  top: -1px;
  bottom: -1px;
  left: calc(var(--peak-level) * (100% - 1px));
  width: 1px;
  background: currentColor;
  box-shadow: 0 0 0 1px color-mix(in srgb, currentColor 12%, transparent);
  opacity: 0.72;
  pointer-events: none;
}

.meter-scale {
  display: flex;
  justify-content: space-between;
  margin: 0.38rem calc(var(--readout-width) + var(--meter-column-gap))
    0 calc(var(--channel-width) + var(--meter-column-gap));
  opacity: 0.68;
}

.spectrum-bars {
  display: grid;
  grid-template-columns: repeat(24, minmax(2px, 1fr));
  align-items: end;
  gap: clamp(2px, 0.32cqi, 10px);
  height: clamp(3.2rem, 5.1cqi, 11.5rem);
  background-image: linear-gradient(
    to bottom,
    transparent 32%,
    color-mix(in srgb, currentColor 10%, transparent) 33%,
    transparent 34%,
    transparent 65%,
    color-mix(in srgb, currentColor 8%, transparent) 66%,
    transparent 67%
  );
}

.spectrum-band {
  height: calc(var(--band-level) * 100%);
  min-height: 2px;
  background: currentColor;
  opacity: 0.68;
  transform-origin: bottom;
  transition: height 120ms linear;
}

.frequency-scale {
  display: flex;
  justify-content: space-between;
  margin-top: 0.38rem;
  opacity: 0.68;
}

.signal-dac {
  margin: clamp(0.35rem, 0.5cqi, 0.9rem) 0 0;
  color: var(--text-secondary, rgba(255, 255, 255, 0.72));
  font-size: clamp(0.6rem, 0.64cqi, 1.3rem);
  font-variant-numeric: tabular-nums;
  line-height: 1.25;
  opacity: 0.7;
  overflow-wrap: anywhere;
}

@media (max-width: 399px) {
  .signal-preview {
    --channel-width: 0.8rem;
    --readout-width: 4rem;
    --meter-column-gap: 0.3rem;
    margin: 0.65rem 0 0.85rem;
  }

  .signal-heading {
    margin-bottom: 0.3rem;
  }

  .signal-dac {
    margin-top: 0.3rem;
  }

  .meter-track {
    grid-template-columns: repeat(14, minmax(1px, 1fr));
  }

  .meter-segment:nth-child(even) {
    display: none;
  }

  .meter-scale span:nth-child(2),
  .meter-scale span:nth-child(4) {
    visibility: hidden;
  }

  .spectrum-bars {
    height: 3rem;
    gap: 2px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .spectrum-band {
    transition: none;
  }
}
</style>
