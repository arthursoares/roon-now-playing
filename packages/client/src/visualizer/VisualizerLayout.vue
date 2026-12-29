<script setup lang="ts">
import { computed, defineAsyncComponent, inject, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import type { BackgroundType, PlaybackState, Track, VisualizerScene, VisualizerRenderScale } from '@roon-screen-cover/shared';
import NowPlayingStrip from '../components/NowPlayingStrip.vue';
import ProgressBar from '../components/ProgressBar.vue';
import { AUDIO_SIGNAL_CONTEXT, formatAudioSignalOutput } from '../components/audioSignal';
import type { PlaybackProgress } from '../utils/progress';
import { createEngine, type VisualizerEngine } from './engines';
import { DEFAULT_RENDER_SCALE, TERRAIN_DEFAULT_RENDER_SCALE } from './engines/types';
import { paletteFromCanvas } from './palette';
import { resolveScene } from './scenes';
import { SignalModel } from './signalModel';
import { defaultTuning, loadTuning, presetTuningFor, saveTuning, type TuningState } from './tuning';
import { formatSampleRate } from './textures';
import { WaveformSynth } from './waveform';
import VisualizerFallback from './VisualizerFallback.vue';

// The tuning panel is only ever fetched when the page URL asks for it.
const VisualizerTuningPanel = defineAsyncComponent(() => import('./VisualizerTuningPanel.vue'));

const props = defineProps<{
  scene: VisualizerScene | null;
  renderScale?: VisualizerRenderScale | null;
  track: Track | null;
  state: PlaybackState;
  isPlaying: boolean;
  playback: PlaybackProgress;
  artworkUrl: string | null;
  zoneName: string;
  background: BackgroundType;
}>();

const emit = defineEmits<{
  'artwork-error': [];
}>();

/** Frame spacing while there is no live signal: the scene still decays to silence, just cheaply. */
const IDLE_FRAME_MS = 90;
const COVER_SIZE = 512;
const FONT_CHECK_MS = 1000;
/** A slider drag reloads the preset at most this often. */
const TUNING_DEBOUNCE_MS = 150;

// Tuned values exist only with ?tune=1: a kiosk without it always shows the defaults.
const tuneMode = new URLSearchParams(window.location.search).get('tune') === '1';
const tuning = shallowRef<TuningState>(tuneMode ? loadTuning() : defaultTuning());
/** The tuning the engine and overlay currently show; follows `tuning` after the debounce. */
const appliedTuning = shallowRef<TuningState>(tuning.value);

const signalContext = inject(AUDIO_SIGNAL_CONTEXT, null);
const definition = computed(() => resolveScene(props.scene));
const renderScale = computed(() => props.renderScale ??
  (definition.value.engine === 'terrain' ? TERRAIN_DEFAULT_RENDER_SCALE : DEFAULT_RENDER_SCALE));
const presetTuning = computed(() => presetTuningFor(appliedTuning.value, definition.value.id));
// Overlay geometry follows the shader's COVER_SIZE / COVER_OFFSET (see VisualizerLayout styles).
const coverStyle = computed(() => ({
  '--visualizer-cover-size': String(appliedTuning.value.coverSize),
  '--visualizer-cover-offset': String(appliedTuning.value.coverOffset),
}));
const activeFrame = computed(() => (props.isPlaying ? signalContext?.signal.value ?? null : null));
const signalOutput = computed(() => (activeFrame.value ? formatAudioSignalOutput(activeFrame.value) : ''));
const fallbackStatus = computed(() => {
  if (props.isPlaying) return 'Waiting for live audio';
  if (props.state === 'paused') return 'Paused';
  return props.track ? 'Stopped' : 'No playback';
});

const signal = new SignalModel();
const synth = new WaveformSynth();
const root = ref<HTMLElement | null>(null);
const canvasEl = ref<HTMLCanvasElement | null>(null);
const canvasKey = ref(0);
const failed = ref(false);

let engine: VisualizerEngine | null = null;
let engineToken = 0;
let frameRequest = 0;
let lastDraw = 0;
let lastFontCheck = 0;
let unmounted = false;
let cover: HTMLCanvasElement | null = null;
let coverToken = 0;
let rateLabel = '';

function fontFamily(): string {
  return root.value ? getComputedStyle(root.value).fontFamily : '';
}

const trackText = computed(() => (props.track ? `${props.track.artist} - ${props.track.title}` : 'NOW PLAYING'));

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('artwork failed to load'));
    image.src = url;
  });
}

// Texture and palette follow the artwork. The moment the artwork changes the neutral cover and palette take
// over, so the previous album never lingers while the next one loads (or if it fails to load). The new
// artwork is applied only if it is still the current one when it arrives.
async function loadCover(url: string | null): Promise<void> {
  const token = ++coverToken;
  cover = null;
  signal.setPalette([]);
  engine?.setCover(null);
  if (!url) return;
  try {
    const image = await loadImage(url);
    if (token !== coverToken || unmounted) return;
    const canvas = document.createElement('canvas');
    canvas.width = COVER_SIZE;
    canvas.height = COVER_SIZE;
    const context = canvas.getContext('2d');
    if (!context) return;
    context.drawImage(image, 0, 0, COVER_SIZE, COVER_SIZE);
    cover = canvas;
    signal.setPalette(paletteFromCanvas(canvas) ?? []);
    engine?.setCover(canvas);
  } catch {
    // Stay on the neutral cover until a retry or the next artwork arrives.
    if (token === coverToken && !unmounted) emit('artwork-error');
  }
}

function syncPlayback(): void {
  const duration = props.track?.duration_seconds ?? 0;
  signal.setPlayback({
    hasTrack: !!props.track,
    playing: props.isPlaying,
    durationSeconds: duration,
    elapsedSeconds: (props.playback.percent.value / 100) * duration,
  });
}

function loop(): void {
  frameRequest = requestAnimationFrame(loop);
  if (!engine) return;
  const now = performance.now();
  // One freshness rule (the signal model's TTL) drives both throttling and the slow-preset probe.
  const live = signal.isLive(now);
  if (!live && now - lastDraw < IDLE_FRAME_MS) return;
  lastDraw = now;
  if (now - lastFontCheck > FONT_CHECK_MS) {
    lastFontCheck = now;
    engine.setFontFamily(fontFamily());
  }
  try {
    syncPlayback();
    signal.step(now);
    engine.render(now, live);
  } catch {
    stopEngine();
    failed.value = true;
  }
}

function startLoop(): void {
  if (frameRequest || document.hidden || !engine) return;
  frameRequest = requestAnimationFrame(loop);
}

function stopLoop(): void {
  if (frameRequest) cancelAnimationFrame(frameRequest);
  frameRequest = 0;
}

function stopEngine(): void {
  engineToken += 1;
  stopLoop();
  engine?.dispose();
  engine = null;
}

async function startEngine(): Promise<void> {
  const token = ++engineToken;
  const canvas = canvasEl.value;
  const host = root.value;
  if (!canvas || !host) return;
  try {
    // Labels are drawn in the display font, so wait until it is available.
    await document.fonts?.ready;
    if (token !== engineToken) return;
    const rect = host.getBoundingClientRect();
    const created = await createEngine(definition.value, canvas, {
      signal,
      synth,
      renderScale: renderScale.value,
      fontFamily: fontFamily(),
      tuning: presetTuning.value,
      width: rect.width || window.innerWidth,
      height: rect.height || window.innerHeight,
    });
    if (token !== engineToken) {
      created.dispose();
      return;
    }
    engine = created;
    created.setCover(cover);
    created.setTrackText(trackText.value);
    created.setSampleRate(rateLabel);
    lastDraw = 0;
    startLoop();
  } catch {
    if (token === engineToken) failed.value = true;
  }
}

async function restartEngine(): Promise<void> {
  stopEngine();
  failed.value = false;
  canvasKey.value += 1; // a canvas cannot switch context type, so each engine gets a fresh one
  await nextTick();
  if (!unmounted) void startEngine();
}

let tuningTimer: ReturnType<typeof setTimeout> | null = null;

function applyTuning(): void {
  tuningTimer = null;
  appliedTuning.value = tuning.value;
  // Same WebGL context, new preset: never an engine restart per slider move.
  const build = definition.value.preset;
  if (engine && build) engine.setPreset(build(presetTuning.value));
}

function onTuningUpdate(next: TuningState): void {
  tuning.value = next;
  saveTuning(next);
  if (tuningTimer) clearTimeout(tuningTimer);
  tuningTimer = setTimeout(applyTuning, TUNING_DEBOUNCE_MS);
}

function resize(): void {
  const host = root.value;
  if (!engine || !host) return;
  engine.resize(host.clientWidth, host.clientHeight);
}

function onVisibility(): void {
  if (document.hidden) stopLoop();
  else startLoop();
}

function onFontsLoaded(): void {
  engine?.setFontFamily(fontFamily());
}

watch(activeFrame, (frame) => {
  const now = performance.now();
  signal.setFrame(frame, now);
  synth.setFrame(frame, now);
  if (frame) {
    rateLabel = formatSampleRate(frame.sample_rate);
    engine?.setSampleRate(rateLabel);
  }
}, { immediate: true, flush: 'sync' });
watch([() => definition.value.id, renderScale], () => { void restartEngine(); });
watch(() => props.artworkUrl, (url) => { void loadCover(url); });
watch(trackText, (text) => engine?.setTrackText(text));

let resizeObserver: ResizeObserver | null = null;
onMounted(() => {
  unmounted = false;
  void loadCover(props.artworkUrl);
  void startEngine();
  document.addEventListener('visibilitychange', onVisibility);
  document.fonts?.addEventListener?.('loadingdone', onFontsLoaded);
  if (typeof ResizeObserver !== 'undefined' && root.value) {
    resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(root.value);
  } else {
    window.addEventListener('resize', resize);
  }
});

onBeforeUnmount(() => {
  unmounted = true;
  coverToken += 1;
  if (tuningTimer) clearTimeout(tuningTimer);
  stopEngine();
  document.removeEventListener('visibilitychange', onVisibility);
  document.fonts?.removeEventListener?.('loadingdone', onFontsLoaded);
  window.removeEventListener('resize', resize);
  resizeObserver?.disconnect();
  resizeObserver = null;
});
</script>

<template>
  <section
    ref="root"
    class="visualizer-layout"
    :class="`visualizer-layout--${definition.overlay}`"
    :data-scene="definition.id"
    :style="coverStyle"
  >
    <canvas
      v-if="!failed"
      :key="canvasKey"
      ref="canvasEl"
      class="visualizer-canvas"
      aria-hidden="true"
    />

    <VisualizerTuningPanel
      v-if="tuneMode"
      :state="tuning"
      :scene-id="definition.id"
      :scene-name="definition.name"
      @update="onTuningUpdate"
    />

    <VisualizerFallback
      v-if="failed"
      :track="track"
      :artwork-url="artworkUrl"
      :zone-name="zoneName"
      :playback="playback"
      :background="background"
      :status="fallbackStatus"
      :signal-output="signalOutput"
    />

    <div v-else-if="definition.overlay === 'under'" class="visualizer-under">
      <template v-if="track">
        <h1 class="visualizer-title">{{ track.title }}</h1>
        <p class="visualizer-artist">{{ track.artist }}</p>
        <ProgressBar :playback="playback" />
      </template>
      <template v-else>
        <h1 class="visualizer-title">No playback</h1>
        <p class="visualizer-artist">{{ zoneName }}</p>
      </template>
    </div>

    <div v-else-if="definition.overlay === 'strip'" class="visualizer-strip">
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
.visualizer-layout {
  position: relative;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  background: #000;
  color: var(--text-color, #fff);
  container-type: size;
}

.visualizer-canvas {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  display: block;
}

/*
 * Centred below the shared cover. The cover is --visualizer-cover-size of the short side (default 0.7) with its
 * centre raised by --visualizer-cover-offset (default -0.06); both are also the shader's COVER_SIZE / COVER_OFFSET.
 */
.visualizer-under {
  --progress-bar-height: 0.45vmin;
  --progress-bar-height: 0.45cqmin;
  --progress-bar-bg: rgba(255, 255, 255, 0.22);
  --progress-bar-fill: rgba(255, 255, 255, 0.9);
  position: absolute;
  z-index: 1;
  top: calc(50% + (var(--visualizer-cover-offset, -0.06) + var(--visualizer-cover-size, 0.7) / 2 + 0.026) * 100vmin);
  top: calc(50cqh + (var(--visualizer-cover-offset, -0.06) + var(--visualizer-cover-size, 0.7) / 2 + 0.026) * 100cqmin);
  left: 50%;
  width: calc(var(--visualizer-cover-size, 0.7) * 100vmin);
  width: calc(var(--visualizer-cover-size, 0.7) * 100cqmin);
  transform: translateX(-50%);
  text-align: center;
  text-shadow: 0 1px 12px rgba(0, 0, 0, 0.65);
}

.visualizer-title,
.visualizer-artist {
  margin: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.visualizer-title {
  font-size: 3.6vmin;
  font-size: 3.6cqmin;
  font-weight: 700;
  letter-spacing: -0.01em;
  line-height: 1.1;
}

.visualizer-artist {
  margin-top: 0.3em;
  font-size: 2.5vmin;
  font-size: 2.5cqmin;
  opacity: 0.92;
}

.visualizer-under :deep(.progress-bar-container) {
  margin-top: 1.6vmin;
  margin-top: 1.6cqmin;
}

.visualizer-strip {
  position: absolute;
  z-index: 1;
  right: 0;
  bottom: 0;
  left: 0;
  padding: clamp(40px, 7cqi, 180px) clamp(14px, 3.8cqi, 145px) clamp(14px, 2.8cqi, 110px);
  background: linear-gradient(to top, rgba(0, 0, 0, 0.85), rgba(0, 0, 0, 0.55) 60%, transparent);
}
</style>
