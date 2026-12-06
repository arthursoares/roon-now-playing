import type { AudioSignalFrame } from '@roon-screen-cover/shared';
import { BANDS, FRAME_TTL_MS } from './signalModel';

/** Butterchurn consumes 1024 time-domain bytes per channel. */
export const WAVE_SAMPLES = 1024;
/** Butterchurn assumes 44.1 kHz when it has no AudioContext; the synthesis uses the same rate. */
const SAMPLE_RATE = 44_100;
const F_MIN = 60;
const F_MAX = 16_000;
/** Band amplitudes crossfade over this long so the ~8 Hz spectrum feed does not step. */
const CROSSFADE_MS = 105;

const RATIO = (F_MAX / F_MIN) ** (1 / BANDS);
export const BAND_CENTERS: readonly number[] = Array.from({ length: BANDS }, (_, band) => F_MIN * RATIO ** (band + 0.5));

export interface WaveformBuffers {
  left: Uint8Array;
  right: Uint8Array;
  mono: Uint8Array;
}

export function createWaveformBuffers(): WaveformBuffers {
  const silent = () => new Uint8Array(WAVE_SAMPLES).fill(128);
  return { left: silent(), right: silent(), mono: silent() };
}

function toByte(value: number): number {
  return Math.max(0, Math.min(255, Math.round(128 + value * 128)));
}

/**
 * Rebuilds a plausible waveform from helper data: the band shape from the 24-band spectrum and the
 * loudness from the per-channel RMS. Butterchurn only needs something with the right energy per band.
 */
export class WaveformSynth {
  private readonly phases = Float64Array.from(BAND_CENTERS, () => Math.random() * Math.PI * 2);
  private from = new Float32Array(BANDS).fill(1);
  private to = new Float32Array(BANDS).fill(1);
  private changedAt = 0;
  private rms: [number, number] = [0, 0];
  private lastRender = 0;
  private frameAt = -Infinity;
  private readonly wave = new Float32Array(WAVE_SAMPLES);
  private readonly amps = new Float32Array(BANDS);

  setFrame(frame: AudioSignalFrame | null, now: number): void {
    this.frameAt = now;
    if (!frame) {
      this.rms = [0, 0];
      return;
    }
    this.rms = [dbToLinear(frame.rms_dbfs[0]), dbToLinear(frame.rms_dbfs[1])];
    const spectrum = frame.spectrum_dbfs;
    if (spectrum && spectrum.length === BANDS) {
      this.from = Float32Array.from(this.currentAmps(now));
      this.to = Float32Array.from(spectrum, dbToLinear);
      this.changedAt = now;
    }
  }

  render(now: number, out: WaveformBuffers): void {
    const rms: [number, number] = now - this.frameAt > FRAME_TTL_MS ? [0, 0] : this.rms;
    if (rms[0] === 0 && rms[1] === 0) {
      out.left.fill(128);
      out.right.fill(128);
      out.mono.fill(128);
      this.lastRender = now;
      return;
    }
    const amps = this.currentAmps(now);
    const dt = this.lastRender ? Math.max(0, (now - this.lastRender) / 1000) : 0;
    this.lastRender = now;
    const wave = this.wave.fill(0);
    for (let band = 0; band < BANDS; band += 1) {
      if (amps[band] <= 0) continue;
      const step = (2 * Math.PI * BAND_CENTERS[band]) / SAMPLE_RATE;
      this.phases[band] = (this.phases[band] + 2 * Math.PI * BAND_CENTERS[band] * dt) % (2 * Math.PI);
      const phase = this.phases[band];
      for (let i = 0; i < WAVE_SAMPLES; i += 1) wave[i] += amps[band] * Math.sin(phase + step * i);
    }
    let energy = 0;
    for (let i = 0; i < WAVE_SAMPLES; i += 1) energy += wave[i] * wave[i];
    const norm = Math.sqrt(energy / WAVE_SAMPLES) || 1;
    for (let i = 0; i < WAVE_SAMPLES; i += 1) {
      const l = (wave[i] / norm) * rms[0];
      const r = (wave[i] / norm) * rms[1];
      out.left[i] = toByte(l);
      out.right[i] = toByte(r);
      out.mono[i] = toByte((l + r) / 2);
    }
  }

  private currentAmps(now: number): Float32Array {
    const k = Math.max(0, Math.min(1, (now - this.changedAt) / CROSSFADE_MS));
    for (let band = 0; band < BANDS; band += 1) {
      this.amps[band] = this.from[band] + (this.to[band] - this.from[band]) * k;
    }
    return this.amps;
  }
}

function dbToLinear(db: number): number {
  return Number.isFinite(db) ? 10 ** (db / 20) : 0;
}
