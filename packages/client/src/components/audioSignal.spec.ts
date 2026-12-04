import { describe, expect, it } from 'vitest';
import type { AudioSignalFrame } from '@roon-screen-cover/shared';
import { formatAudioSignalOutput } from './audioSignal';

function frame(overrides: Partial<AudioSignalFrame> = {}): AudioSignalFrame {
  return {
    sample_rate: 44_100,
    format: 'S32_LE',
    peak_dbfs: [-2, -3],
    rms_dbfs: [-18, -19],
    ...overrides,
  };
}

describe('formatAudioSignalOutput', () => {
  it('formats the DAC name, sample rate, and advertised sample width', () => {
    expect(formatAudioSignalOutput(frame({
      dac: { name: 'Topping D10s', bit_depth: 32 },
    }))).toBe('Topping D10s · 44.1 kHz · 32-bit PCM');
  });

  it('keeps useful output metadata when DAC details are unavailable', () => {
    expect(formatAudioSignalOutput(frame({ sample_rate: 48_000 })))
      .toBe('48 kHz PCM');
  });
});
