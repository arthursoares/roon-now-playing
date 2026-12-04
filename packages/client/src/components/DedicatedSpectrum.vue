<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from 'vue';

const props = defineProps<{
  bands: readonly number[];
}>();

const BAND_COUNT = 24;
const MIN_FREQUENCY = 60;
const MAX_FREQUENCY = 16_000;
const DRAW_INTERVAL = 1_000 / 30;
const LEVEL_TRANSITION_MS = 105;
const PEAK_HOLD_MS = 500;
const PEAK_DECAY_PER_MS = 0.001;
const MAX_CANVAS_WIDTH = 1_600;
const MAX_CANVAS_HEIGHT = 900;

const dbTicks = ['0', '−12', '−24', '−36', '−48', '−60'].map((label, index) => ({
  label,
  position: index * 20,
}));
const frequencyTicks = [60, 125, 250, 500, 1_000, 2_000, 4_000, 8_000, 16_000].map(
  (frequency) => ({
    frequency,
    label: frequency >= 1_000 ? `${frequency / 1_000}k` : String(frequency),
    position:
      Math.log(frequency / MIN_FREQUENCY) /
      Math.log(MAX_FREQUENCY / MIN_FREQUENCY),
  })
);

type Geometry = {
  width: number;
  height: number;
  laneWidth: number;
  laneXs: number[];
  peakHeight: number;
  gradient: CanvasGradient;
};

const canvas = ref<HTMLCanvasElement | null>(null);
let context: CanvasRenderingContext2D | null = null;
let geometry: Geometry | null = null;
let resizeObserver: ResizeObserver | undefined;
let animationFrame: number | undefined;
let peakWakeTimer: number | undefined;
let lastDrawTime = Number.NEGATIVE_INFINITY;
let transitionStart: number | undefined;
let levelsTransitioning = false;
let targetLevels = normalizeBands(props.bands);
let startLevels = [...targetLevels];
let displayedLevels = [...targetLevels];
const peaks = [...targetLevels];
const peakHoldUntil: Array<number | undefined> = Array(BAND_COUNT).fill(undefined);
const peakDecayTime: Array<number | undefined> = Array(BAND_COUNT).fill(undefined);

function normalizeLevel(dbfs: number): number {
  if (!Number.isFinite(dbfs)) return 0;
  return Math.max(0, Math.min(1, (dbfs + 60) / 60));
}

function normalizeBands(bands: readonly number[]): number[] {
  return Array.from({ length: BAND_COUNT }, (_, index) => normalizeLevel(bands[index] ?? -60));
}

function levelsMatch(left: readonly number[], right: readonly number[]): boolean {
  return left.length === right.length && left.every((level, index) => level === right[index]);
}

function updateBands(nextBands: readonly number[]) {
  const nextLevels = normalizeBands(nextBands);
  if (levelsMatch(nextLevels, targetLevels)) return;

  startLevels = [...displayedLevels];
  targetLevels = nextLevels;
  transitionStart = undefined;
  levelsTransitioning = true;
  requestDraw();
}

function requestDraw() {
  if (!context || animationFrame !== undefined) return;
  if (peakWakeTimer !== undefined) {
    window.clearTimeout(peakWakeTimer);
    peakWakeTimer = undefined;
  }
  animationFrame = window.requestAnimationFrame(renderFrame);
}

function schedulePeakWake(delay: number) {
  if (peakWakeTimer !== undefined) window.clearTimeout(peakWakeTimer);
  peakWakeTimer = window.setTimeout(() => {
    peakWakeTimer = undefined;
    requestDraw();
  }, Math.max(0, delay));
}

function renderFrame(time: number) {
  animationFrame = undefined;
  if (!context || !geometry) return;

  if (time - lastDrawTime < DRAW_INTERVAL) {
    requestDraw();
    return;
  }

  if (levelsTransitioning && transitionStart === undefined) transitionStart = time;
  const progress = levelsTransitioning
    ? Math.min(1, (time - (transitionStart ?? time)) / LEVEL_TRANSITION_MS)
    : 1;
  const levelsMoving = progress < 1;
  let peaksDecaying = false;
  let nextPeakWake = Number.POSITIVE_INFINITY;

  for (let index = 0; index < BAND_COUNT; index += 1) {
    const level = startLevels[index] + (targetLevels[index] - startLevels[index]) * progress;
    displayedLevels[index] = level;

    if (level >= peaks[index]) {
      peaks[index] = level;
      peakHoldUntil[index] = undefined;
      peakDecayTime[index] = undefined;
      continue;
    }

    if (peakHoldUntil[index] === undefined) {
      peakHoldUntil[index] = time + PEAK_HOLD_MS;
      peakDecayTime[index] = peakHoldUntil[index];
    }

    const holdUntil = peakHoldUntil[index] ?? time;
    if (time < holdUntil) {
      nextPeakWake = Math.min(nextPeakWake, holdUntil - time);
      continue;
    }

    const decayStart = peakDecayTime[index] ?? time;
    peaks[index] = Math.max(level, peaks[index] - (time - decayStart) * PEAK_DECAY_PER_MS);
    peakDecayTime[index] = time;
    if (peaks[index] > level) {
      peaksDecaying = true;
    } else {
      peakHoldUntil[index] = undefined;
      peakDecayTime[index] = undefined;
    }
  }

  drawSpectrum();
  lastDrawTime = time;

  if (!levelsMoving) {
    displayedLevels = [...targetLevels];
    startLevels = [...targetLevels];
    transitionStart = undefined;
    levelsTransitioning = false;
  }
  if (levelsMoving || peaksDecaying) requestDraw();
  else if (Number.isFinite(nextPeakWake)) schedulePeakWake(nextPeakWake);
}

function drawSpectrum() {
  if (!context || !geometry) return;
  const { width, height, laneWidth, laneXs, peakHeight, gradient } = geometry;
  context.clearRect(0, 0, width, height);

  for (let index = 0; index < BAND_COUNT; index += 1) {
    const barHeight = Math.max(2, displayedLevels[index] * height);
    context.globalAlpha = 0.83;
    context.fillStyle = gradient;
    context.fillRect(laneXs[index], height - barHeight, laneWidth, barHeight);

    context.globalAlpha = 0.86;
    context.fillStyle = '#e4cfb5';
    context.fillRect(
      laneXs[index],
      height - peaks[index] * height - peakHeight / 2,
      laneWidth,
      peakHeight,
    );
  }
  context.globalAlpha = 1;
}

function resizeCanvas() {
  if (!canvas.value || !context) return;
  const bounds = canvas.value.getBoundingClientRect();
  if (bounds.width < 2 || bounds.height < 2) return;

  const scale = Math.min(
    window.devicePixelRatio || 1,
    1,
    MAX_CANVAS_WIDTH / bounds.width,
    MAX_CANVAS_HEIGHT / bounds.height,
  );
  const backingWidth = Math.max(1, Math.round(bounds.width * scale));
  const backingHeight = Math.max(1, Math.round(bounds.height * scale));
  if (canvas.value.width === backingWidth && canvas.value.height === backingHeight && geometry) return;

  canvas.value.width = backingWidth;
  canvas.value.height = backingHeight;
  context.setTransform(scale, 0, 0, scale, 0, 0);

  const gap = window.innerWidth <= 520
    ? 2
    : Math.max(2, Math.min(10, window.innerWidth * 0.0042));
  const laneWidth = Math.max(2, (bounds.width - gap * (BAND_COUNT - 1)) / BAND_COUNT);
  const gradient = context.createLinearGradient(0, bounds.height, 0, 0);
  gradient.addColorStop(0, '#b17b64');
  gradient.addColorStop(0.72, '#cfa285');
  gradient.addColorStop(1, '#ddc3a5');
  geometry = {
    width: bounds.width,
    height: bounds.height,
    laneWidth,
    laneXs: Array.from({ length: BAND_COUNT }, (_, index) => index * (laneWidth + gap)),
    peakHeight: Math.max(1, Math.min(3, window.innerHeight * 0.0018)),
    gradient,
  };
  drawSpectrum();
}

watch(() => props.bands, updateBands);

onMounted(() => {
  if (!canvas.value) return;
  context = canvas.value.getContext('2d');
  if (!context) return;
  resizeObserver = new ResizeObserver(resizeCanvas);
  resizeObserver.observe(canvas.value);
  resizeCanvas();
});

onUnmounted(() => {
  if (animationFrame !== undefined) window.cancelAnimationFrame(animationFrame);
  if (peakWakeTimer !== undefined) window.clearTimeout(peakWakeTimer);
  resizeObserver?.disconnect();
});
</script>

<template>
  <div class="dedicated-spectrum" role="img" aria-label="Spectrum analyzer">
    <div class="plot-shell">
      <div class="db-unit" aria-hidden="true">dBFS</div>
      <div class="db-scale" aria-hidden="true">
        <span v-for="tick in dbTicks" :key="tick.label">{{ tick.label }}</span>
      </div>

      <div class="spectrum-plot" aria-hidden="true">
        <span
          v-for="tick in dbTicks"
          :key="tick.label"
          class="grid-line"
          :style="{ '--grid-position': `${tick.position}%` }"
        />
        <div class="bands">
          <canvas ref="canvas" class="spectrum-canvas" />
        </div>
      </div>

      <div class="frequency-scale" aria-hidden="true">
        <span
          v-for="tick in frequencyTicks"
          :key="tick.frequency"
          :style="{ '--tick-position': `${tick.position * 100}%` }"
        >{{ tick.label }}</span>
      </div>
      <div class="frequency-unit" aria-hidden="true">Hz</div>
    </div>
  </div>
</template>

<style scoped>
.dedicated-spectrum {
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  color: #e6e1d8;
  background:
    radial-gradient(ellipse at 48% 112%, rgba(128, 69, 37, 0.14), transparent 58%),
    linear-gradient(180deg, #0c0e10 0%, #08090a 100%);
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.045);
}

.plot-shell {
  position: relative;
  box-sizing: border-box;
  display: grid;
  grid-template-columns: clamp(2.2rem, 3.4vw, 4.5rem) minmax(0, 1fr);
  grid-template-rows: minmax(0, 1fr) clamp(1.7rem, 3.2vh, 3rem);
  width: 100%;
  height: 100%;
  min-height: 0;
  padding: clamp(1rem, 2.7vh, 2.6rem) clamp(1rem, 2.5vw, 3.4rem) clamp(0.7rem, 1.6vh, 1.6rem);
}

.db-unit,
.frequency-unit,
.db-scale,
.frequency-scale {
  color: color-mix(in srgb, currentColor 60%, transparent);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: clamp(0.58rem, 0.63vw, 1.65rem);
  font-variant-numeric: tabular-nums;
  letter-spacing: 0.04em;
  line-height: 1;
}

.db-unit {
  position: absolute;
  top: clamp(0.4rem, 1vh, 0.8rem);
  left: clamp(0.7rem, 1.3vw, 1.5rem);
  font-size: clamp(0.52rem, 0.55vw, 1.3rem);
  letter-spacing: 0.1em;
  text-transform: uppercase;
  opacity: 0.68;
}

.db-scale {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  justify-content: space-between;
  padding-right: clamp(0.55rem, 0.8vw, 1.1rem);
}

.db-scale span {
  transform: translateY(-50%);
}

.db-scale span:last-child {
  transform: translateY(50%);
}

.spectrum-plot {
  position: relative;
  min-width: 0;
  min-height: 0;
  border-left: 1px solid color-mix(in srgb, currentColor 17%, transparent);
  border-bottom: 1px solid color-mix(in srgb, currentColor 21%, transparent);
}

.grid-line {
  position: absolute;
  z-index: 0;
  top: var(--grid-position);
  right: 0;
  left: 0;
  height: 1px;
  background: color-mix(in srgb, currentColor 11%, transparent);
}

.grid-line:first-child,
.grid-line:last-child {
  background: color-mix(in srgb, currentColor 17%, transparent);
}

.bands {
  position: absolute;
  z-index: 1;
  inset: 0 clamp(0.15rem, 0.35vw, 0.55rem) 0;
}

.spectrum-canvas {
  display: block;
  width: 100%;
  height: 100%;
}

.frequency-scale {
  position: relative;
  grid-column: 2;
  min-width: 0;
  padding-top: clamp(0.5rem, 1.1vh, 0.85rem);
}

.frequency-scale span {
  position: absolute;
  left: var(--tick-position);
  transform: translateX(-50%);
}

.frequency-scale span:first-child {
  transform: none;
}

.frequency-scale span:last-child {
  transform: translateX(-100%);
}

.frequency-unit {
  position: absolute;
  right: clamp(0.7rem, 1.3vw, 1.5rem);
  bottom: clamp(0.35rem, 0.8vh, 0.7rem);
  font-size: clamp(0.52rem, 0.55vw, 1.3rem);
  letter-spacing: 0.1em;
  opacity: 0.68;
}

@media (max-width: 520px) {
  .plot-shell {
    grid-template-columns: 2rem minmax(0, 1fr);
    grid-template-rows: minmax(0, 1fr) 1.55rem;
    padding: 1.6rem 0.75rem 0.55rem 0.45rem;
  }

  .bands {
    inset-inline: 2px;
  }

  .frequency-scale span:nth-child(even) {
    display: none;
  }

  .db-unit {
    top: 0.55rem;
    left: 0.45rem;
  }

  .frequency-unit {
    right: 0.75rem;
    bottom: 0.22rem;
  }
}

</style>
