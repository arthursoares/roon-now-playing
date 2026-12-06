import type { AudioSignalFrame } from '@roon-screen-cover/shared';
import { describe, expect, it } from 'vitest';
import { BANDS, SignalModel, TEXTURE_WIDTH, VU_REFERENCE_DBFS, vuPosition, vuScale } from './signalModel';

function frame(overrides: Partial<AudioSignalFrame> = {}): AudioSignalFrame {
  return {
    sample_rate: 44_100,
    format: 'S32_LE',
    peak_dbfs: [-12, -12],
    rms_dbfs: [-18, -18],
    spectrum_dbfs: Array.from({ length: BANDS }, () => -30),
    ...overrides,
  };
}

const pixel = (model: SignalModel, x: number, y = 0) => {
  const i = (y * TEXTURE_WIDTH + x) * 4;
  return [model.texture[i], model.texture[i + 1], model.texture[i + 2]];
};

/** Feeds a steady frame for `ms` at ~60 fps, returning the final clock. */
function run(model: SignalModel, from: number, ms: number, source: AudioSignalFrame | null): number {
  let now = from;
  const end = from + ms;
  while (now < end) {
    now += 16;
    model.setFrame(source, now);
    model.step(now);
  }
  return now;
}

describe('vuScale', () => {
  it('follows the app piecewise scale', () => {
    expect(vuScale(-20)).toBe(0);
    expect(vuScale(-10)).toBeCloseTo(0.24);
    expect(vuScale(-3)).toBeCloseTo(0.53);
    expect(vuScale(0)).toBeCloseTo(0.765);
    expect(vuScale(3)).toBe(1);
    expect(vuScale(40)).toBe(1);
  });

  it('reads 0 VU at -14 dBFS', () => {
    expect(VU_REFERENCE_DBFS).toBe(-14);
    expect(vuPosition(-14)).toBeCloseTo(vuScale(0));
    expect(vuPosition(-14 - 3)).toBeCloseTo(vuScale(-3));
    expect(vuPosition(-14 - 3)).toBeCloseTo(0.53);
    expect(vuPosition(-18)).toBeCloseTo(vuScale(-4));
  });
});

describe('SignalModel', () => {
  it('attacks faster than it releases', () => {
    const model = new SignalModel();
    model.step(0);
    model.setFrame(frame({ spectrum_dbfs: Array(BANDS).fill(-10) }), 16);
    model.step(16);
    const risen = model.levels[0];
    expect(risen).toBeGreaterThan(0.3); // 1 - exp(-30 × 16 ms) of the way to the target

    // Settle fully loud, then drop out for the same single step.
    const settled = run(model, 16, 400, frame({ spectrum_dbfs: Array(BANDS).fill(-10) }));
    const loud = model.levels[0];
    expect(loud).toBeGreaterThan(0.95);
    model.setFrame(frame({ spectrum_dbfs: Array(BANDS).fill(-200) }), settled + 16);
    model.step(settled + 16);
    const fallen = loud - model.levels[0];
    expect(fallen).toBeGreaterThan(0);
    expect(fallen).toBeLessThan(risen);
  });

  it('holds the peak, then lets it decay', () => {
    const model = new SignalModel();
    const loud = frame({ spectrum_dbfs: Array(BANDS).fill(-10) });
    let now = run(model, 0, 300, loud);
    const peak = model.peaks[3];
    expect(peak).toBeGreaterThan(0.95);

    now = run(model, now, 400, null);
    expect(model.levels[3]).toBeLessThan(peak);
    expect(model.peaks[3]).toBeCloseTo(peak, 5); // still within the 600 ms hold

    run(model, now, 1500, null);
    expect(model.peaks[3]).toBeLessThan(peak - 0.2);
    expect(model.peaks[3]).toBeGreaterThanOrEqual(model.levels[3]);
  });

  it('puts the needle at 0 VU for -14 dBFS RMS', () => {
    const model = new SignalModel();
    run(model, 0, 2000, frame({ rms_dbfs: [-14, -14] }));
    expect(model.needle[0]).toBeCloseTo(vuScale(0), 2);
    expect(model.needle[1]).toBeCloseTo(vuScale(0), 2);
    expect(pixel(model, 24)[0]).toBe(Math.round(model.needle[0] * 255));
  });

  it('rises faster than it falls and keeps a needle max hold', () => {
    const model = new SignalModel();
    let now = run(model, 0, 1500, frame({ rms_dbfs: [-18, -18] }));
    const high = model.needle[0];
    now = run(model, now, 1000, null);
    expect(model.needle[0]).toBeLessThan(high);
    expect(model.needleMax[0]).toBeCloseTo(high, 2); // held for 1.5 s after the last rise
    run(model, now, 4000, null);
    expect(model.needleMax[0]).toBeLessThan(high - 0.1);
  });

  it('lights the clip lamp above -1 dBFS peak and holds it briefly', () => {
    const model = new SignalModel();
    let now = run(model, 0, 100, frame({ peak_dbfs: [-0.2, -6] }));
    expect(pixel(model, 24)[2]).toBe(255);
    expect(pixel(model, 25)[2]).toBe(0);

    now = run(model, now, 200, frame({ peak_dbfs: [-6, -6] }));
    expect(pixel(model, 24)[2]).toBe(255); // within the 400 ms hold
    run(model, now, 400, frame({ peak_dbfs: [-6, -6] }));
    expect(pixel(model, 24)[2]).toBe(0);
  });

  it('decays to silence when frames stop', () => {
    const model = new SignalModel();
    const now = run(model, 0, 500, frame({ spectrum_dbfs: Array(BANDS).fill(-10), rms_dbfs: [-10, -10] }));
    expect(model.levels[0]).toBeGreaterThan(0.9);
    expect(model.needle[0]).toBeGreaterThan(0.5);

    // No setFrame calls any more: the frame expires after a second.
    let t = now;
    while (t < now + 6000) {
      t += 16;
      model.step(t);
    }
    expect(model.levels[0]).toBeLessThan(0.01);
    expect(model.slow[0]).toBeLessThan(0.01);
    expect(model.needle[0]).toBeLessThan(0.01);
    expect(model.needle[1]).toBeLessThan(0.01);
  });

  it('writes playback state and elapsed digits', () => {
    const model = new SignalModel();
    model.setPlayback({ hasTrack: true, playing: true, elapsedSeconds: 125, durationSeconds: 250 });
    model.step(0);
    expect(pixel(model, 26)).toEqual([128, 255, 255]);
    // 02:05 → blank tens of minutes, 2, 0, 5 as (digit + 1) × 20
    expect(pixel(model, 27)[0]).toBe(0);
    expect(pixel(model, 28)[0]).toBe(60);
    expect(pixel(model, 29)[0]).toBe(20);
    expect(pixel(model, 30)[0]).toBe(120);

    model.setPlayback({ hasTrack: false, playing: false, elapsedSeconds: 0, durationSeconds: 0 });
    model.step(16);
    expect(pixel(model, 26)).toEqual([0, 0, 0]);
    expect(pixel(model, 28)[0]).toBe(0);
  });

  it('stores palette colours in row 1 and exposes them normalised', () => {
    const model = new SignalModel();
    model.setPalette(Array.from({ length: BANDS }, () => [0.5, 0.25, 0.1] as const));
    expect(pixel(model, 5, 1)).toEqual([128, 64, 26]);
    const [r, g, b] = model.paletteColour(5);
    expect(r).toBeCloseTo(1, 1);
    expect(g).toBeCloseTo(0.5, 1);
    expect(b).toBeCloseTo(0.2, 1);
  });
});
