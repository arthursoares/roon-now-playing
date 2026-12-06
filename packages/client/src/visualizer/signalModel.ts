import type { AudioSignalFrame } from '@roon-screen-cover/shared';

export const BANDS = 24;
export const TEXTURE_WIDTH = 32;
/**
 * dBFS that reads 0 VU. The visualizer uses -14 rather than the broadcast -18: modern masters at full
 * digital volume average around -18 to -14 dBFS RMS and would otherwise sit pinned near +3 VU.
 */
export const VU_REFERENCE_DBFS = -14;
/** Frames older than this are treated as silence: the one freshness rule for the whole visualizer. */
export const FRAME_TTL_MS = 1000;
/** Level below which a channel counts as silent. */
const FLOOR_DBFS = -120;

/**
 * Needle position (0…1) for a VU reading, piecewise over −20…+3 VU like the app's DedicatedVu.
 */
export function vuScale(vuIn: number): number {
  const vu = Math.max(-20, Math.min(3, vuIn));
  if (vu <= -10) return ((vu + 20) / 10) * 0.24;
  if (vu <= -3) return 0.24 + ((vu + 10) / 7) * 0.29;
  return 0.53 + ((vu + 3) / 6) * 0.47;
}

export function vuPosition(dbfs: number): number {
  return vuScale(dbfs - VU_REFERENCE_DBFS);
}

export interface PlaybackSample {
  hasTrack: boolean;
  playing: boolean;
  elapsedSeconds: number;
  durationSeconds: number;
}

export type Rgb = readonly [number, number, number];

/**
 * Turns helper frames into the visual signal state and the 32×2 RGBA `sampler_spectrum` texture.
 *
 * Row 0, x 0–23: R level, G peak hold, B slow level (bass first).
 * x 24/25: left/right VU — R needle, G needle max hold, B clip lamp.
 * x 26: R progress, G playing, B has track. x 27–30: elapsed M M S S digits as (digit + 1) × 20 / 255, 0 = blank.
 * Row 1, x 0–23: cover palette ordered warm→cool, one colour per band.
 *
 * All times are milliseconds on one monotonic clock chosen by the caller.
 */
export class SignalModel {
  readonly levels = new Float32Array(BANDS);
  readonly peaks = new Float32Array(BANDS);
  readonly slow = new Float32Array(BANDS);
  readonly needle: [number, number] = [0, 0];
  readonly needleMax: [number, number] = [0, 0];
  readonly texture = new Uint8Array(TEXTURE_WIDTH * 2 * 4);

  private readonly targets = new Float32Array(BANDS);
  private readonly holdUntil = new Float64Array(BANDS);
  private readonly needleHoldUntil = [0, 0];
  private readonly clipUntil = [0, 0];
  private paletteCount = 0;
  private customPalette = false;
  private ref = -30;
  private lastStep: number | null = null;
  private frame: AudioSignalFrame | null = null;
  private frameAt = -Infinity;
  private playback: PlaybackSample = { hasTrack: false, playing: false, elapsedSeconds: 0, durationSeconds: 0 };

  constructor() {
    this.setPalette([]);
  }

  setFrame(frame: AudioSignalFrame | null, now: number): void {
    this.frame = frame;
    this.frameAt = now;
  }

  setPlayback(sample: PlaybackSample): void {
    this.playback = sample;
  }

  /** Increments whenever the palette is set, so consumers can re-read it only when it changed. */
  get paletteRevision(): number {
    return this.paletteCount;
  }

  /** True once a cover palette was set; false for the neutral grey ramp. */
  get hasPalette(): boolean {
    return this.customPalette;
  }

  /** One colour per band (row 1). An empty list resets to a neutral grey ramp. */
  setPalette(colours: readonly Rgb[]): void {
    this.paletteCount += 1;
    this.customPalette = colours.length > 0;
    for (let band = 0; band < BANDS; band += 1) {
      const colour = colours[band] ?? ([0.6, 0.6, 0.6] as const);
      this.setPixel(band, 1, colour[0], colour[1], colour[2]);
    }
  }

  /** Palette colour of a band scaled so its brightest channel is 1 (matches the shaders' `vivid`). */
  paletteColour(band: number): [number, number, number] {
    const i = (TEXTURE_WIDTH + band) * 4;
    const rgb: [number, number, number] = [this.texture[i] / 255, this.texture[i + 1] / 255, this.texture[i + 2] / 255];
    const max = Math.max(rgb[0], rgb[1], rgb[2], 0.35);
    return [rgb[0] / max, rgb[1] / max, rgb[2] / max];
  }

  /** Mean of both needles, 0…1. */
  get level(): number {
    return (this.needle[0] + this.needle[1]) / 2;
  }

  /** True while the last frame is non-null and younger than {@link FRAME_TTL_MS}. */
  isLive(now: number): boolean {
    return this.frame !== null && now - this.frameAt < FRAME_TTL_MS;
  }

  step(now: number): void {
    const dt = this.lastStep === null ? 0 : Math.min(0.1, Math.max(0, (now - this.lastStep) / 1000));
    this.lastStep = now;
    const frame = this.isLive(now) ? this.frame : null;

    const bands = frame?.spectrum_dbfs;
    if (bands && bands.length === BANDS) {
      // Auto-range: follow the loudest band, fall back slowly, show a 40 dB window under it.
      let loudest = -Infinity;
      for (const db of bands) loudest = Math.max(loudest, db);
      this.ref = Math.max(loudest, this.ref - 4 * dt);
      for (let b = 0; b < BANDS; b += 1) {
        this.targets[b] = Math.max(0, Math.min(1, (bands[b] - (this.ref - 40)) / 40));
      }
    } else {
      this.targets.fill(0);
    }

    for (let b = 0; b < BANDS; b += 1) {
      const target = this.targets[b];
      const rise = target > this.levels[b];
      this.levels[b] += (target - this.levels[b]) * (1 - Math.exp(-dt * (rise ? 30 : 7)));
      if (this.levels[b] >= this.peaks[b]) {
        this.peaks[b] = this.levels[b];
        this.holdUntil[b] = now + 600;
      } else if (now > this.holdUntil[b]) {
        this.peaks[b] = Math.max(this.levels[b], this.peaks[b] - dt * 0.7);
      }
      this.slow[b] += (target - this.slow[b]) * (1 - Math.exp(-dt * (target > this.slow[b] ? 9 : 3)));
      this.setPixel(b, 0, this.levels[b], this.peaks[b], this.slow[b]);
    }

    // VU: smooth needle (slower fall than rise), max hold from the needle, clip lamp from sample peaks.
    for (let ch = 0; ch < 2; ch += 1) {
      const rms = frame && Number.isFinite(frame.rms_dbfs[ch]) ? frame.rms_dbfs[ch] : FLOOR_DBFS;
      const peak = frame && Number.isFinite(frame.peak_dbfs[ch]) ? frame.peak_dbfs[ch] : FLOOR_DBFS;
      const target = vuPosition(rms);
      const tau = target > this.needle[ch] ? 0.12 : 0.3;
      this.needle[ch] += (target - this.needle[ch]) * (1 - Math.exp(-dt / tau));
      const needle = this.needle[ch];
      if (needle >= this.needleMax[ch]) {
        this.needleMax[ch] = needle;
        this.needleHoldUntil[ch] = now + 1500;
      } else if (now > this.needleHoldUntil[ch]) {
        this.needleMax[ch] = Math.max(needle, this.needleMax[ch] - dt * 0.35);
      }
      if (peak > -1) this.clipUntil[ch] = now + 400;
      this.setPixel(24 + ch, 0, needle, this.needleMax[ch], now < this.clipUntil[ch] ? 1 : 0);
    }

    this.writePlayback();
  }

  private writePlayback(): void {
    const { hasTrack, playing, durationSeconds } = this.playback;
    const elapsed = hasTrack ? Math.max(0, this.playback.elapsedSeconds) : 0;
    this.setPixel(26, 0, durationSeconds ? Math.min(1, elapsed / durationSeconds) : 0, playing ? 1 : 0, hasTrack ? 1 : 0);
    const seconds = Math.floor(Math.min(elapsed, durationSeconds || elapsed));
    const minutes = Math.min(99, Math.floor(seconds / 60));
    const digits = [minutes >= 10 ? Math.floor(minutes / 10) : -1, minutes % 10, Math.floor((seconds % 60) / 10), seconds % 10];
    digits.forEach((digit, i) => {
      this.setPixel(27 + i, 0, hasTrack && digit >= 0 ? ((digit + 1) * 20) / 255 : 0, 0, 0);
    });
  }

  private setPixel(x: number, y: number, r: number, g: number, b: number): void {
    const i = (y * TEXTURE_WIDTH + x) * 4;
    this.texture[i] = Math.round(Math.max(0, Math.min(1, r)) * 255);
    this.texture[i + 1] = Math.round(Math.max(0, Math.min(1, g)) * 255);
    this.texture[i + 2] = Math.round(Math.max(0, Math.min(1, b)) * 255);
    this.texture[i + 3] = 255;
  }
}
