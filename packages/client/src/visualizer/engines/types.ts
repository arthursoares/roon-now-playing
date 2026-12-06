import type { ButterchurnPreset } from '../presets/shared';
import type { SignalModel } from '../signalModel';
import type { PresetTuning } from '../tuning';
import type { WaveformSynth } from '../waveform';

/** Fraction of the layout's device-pixel size Butterchurn renders at. */
export const DEFAULT_RENDER_SCALE = 0.5;
/** Terrain defaults to a higher resolution to reduce wireframe aliasing. */
export const TERRAIN_DEFAULT_RENDER_SCALE = 0.75;
export const MAX_PIXEL_RATIO = 2;

export interface EngineOptions {
  signal: SignalModel;
  synth: WaveformSynth;
  renderScale: number;
  fontFamily: string;
  /** Cover geometry and the active scene's tuned parameters (defaults unless tuning is on). */
  tuning: PresetTuning;
  /** Initial layout size in CSS pixels. */
  width: number;
  height: number;
}

export interface VisualizerEngine {
  /**
   * Draws one frame. `fullSpeed` is false while the layout throttles to idle rates (silence or
   * paused), so frame-rate probes ignore those frames.
   */
  render(now: number, fullSpeed: boolean): void;
  /** Layout size in CSS pixels; the engine applies device-pixel ratio and render scale. */
  resize(width: number, height: number): void;
  /** The current cover, or null while the track has no artwork. */
  setCover(cover: HTMLCanvasElement | null): void;
  /** Line shown on the VFD dot-matrix display. */
  setTrackText(text: string): void;
  /** Sample-rate legend shown on the VFD, e.g. "44.1 kHz". */
  setSampleRate(label: string): void;
  /**
   * Swaps in a rebuilt preset (blend 0) on the same WebGL context. Used by the tuning panel;
   * engines without a tunable preset ignore it.
   */
  setPreset(preset: ButterchurnPreset): void;
  /** Redraws the label textures in the display font. */
  setFontFamily(family: string): void;
  dispose(): void;
}

export function renderSize(width: number, height: number, scale: number): [number, number] {
  const ratio = Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO);
  return [Math.max(1, Math.round(width * ratio * scale)), Math.max(1, Math.round(height * ratio * scale))];
}
