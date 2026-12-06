import type { AudioSignalFrame } from '@roon-screen-cover/shared';
import { describe, expect, it } from 'vitest';
import { BANDS } from './signalModel';
import { createWaveformBuffers, WAVE_SAMPLES, WaveformSynth } from './waveform';

function frame(rms: [number, number], spectrum: number[] = Array.from({ length: BANDS }, (_, band) => -20 - band)): AudioSignalFrame {
  return { sample_rate: 44_100, format: 'S32_LE', peak_dbfs: [-3, -3], rms_dbfs: rms, spectrum_dbfs: spectrum };
}

function rmsOf(bytes: Uint8Array): number {
  let sum = 0;
  for (const byte of bytes) sum += ((byte - 128) / 128) ** 2;
  return Math.sqrt(sum / bytes.length);
}

describe('WaveformSynth', () => {
  it('renders 1024 samples per channel whose RMS follows the frame RMS', () => {
    const synth = new WaveformSynth();
    const out = createWaveformBuffers();
    synth.setFrame(frame([-18, -24]), 1000);
    synth.render(1200, out); // spectrum crossfade done

    expect(out.left).toHaveLength(WAVE_SAMPLES);
    expect(rmsOf(out.left)).toBeCloseTo(10 ** (-18 / 20), 2);
    expect(rmsOf(out.right)).toBeCloseTo(10 ** (-24 / 20), 2);
    // Mono is the mean of both channels: bounded by them.
    expect(rmsOf(out.mono)).toBeLessThanOrEqual(rmsOf(out.left) + 0.005);
    expect(rmsOf(out.mono)).toBeGreaterThanOrEqual(rmsOf(out.right) - 0.005);
  });

  it('is 128-centred silence without a frame', () => {
    const synth = new WaveformSynth();
    const out = createWaveformBuffers();
    synth.render(10, out);
    for (const channel of [out.left, out.right, out.mono]) {
      expect(new Set(channel)).toEqual(new Set([128]));
    }
  });

  it('returns to silence when the frame goes stale or is cleared', () => {
    const synth = new WaveformSynth();
    const out = createWaveformBuffers();
    synth.setFrame(frame([-12, -12]), 0);
    synth.render(150, out);
    expect(rmsOf(out.left)).toBeGreaterThan(0.1);

    synth.render(1500, out); // no frame for over a second
    expect(new Set(out.left)).toEqual(new Set([128]));

    synth.setFrame(frame([-12, -12]), 2000);
    synth.render(2150, out);
    expect(rmsOf(out.left)).toBeGreaterThan(0.1);
    synth.setFrame(null, 2200);
    synth.render(2250, out);
    expect(new Set(out.right)).toEqual(new Set([128]));
  });

  it('shapes the waveform by band: bass-heavy and treble-heavy spectra differ', () => {
    const bass = Array.from({ length: BANDS }, (_, band) => (band < 4 ? -10 : -90));
    const treble = Array.from({ length: BANDS }, (_, band) => (band > 19 ? -10 : -90));
    const roughness = (bytes: Uint8Array) => {
      let sum = 0;
      for (let i = 1; i < bytes.length; i += 1) sum += Math.abs(bytes[i] - bytes[i - 1]);
      return sum / bytes.length;
    };
    const measure = (spectrum: number[]) => {
      const synth = new WaveformSynth();
      const out = createWaveformBuffers();
      synth.setFrame(frame([-12, -12], spectrum), 0);
      synth.render(200, out);
      return roughness(out.left);
    };
    expect(measure(treble)).toBeGreaterThan(measure(bass) * 3);
  });
});
