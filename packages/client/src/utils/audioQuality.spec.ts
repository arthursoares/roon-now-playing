import { describe, expect, it } from 'vitest';
import { formatAudioQuality, formatDisc } from './audioQuality';

describe('formatAudioQuality', () => {
  it.each([
    [{ source: 'qobuz', format: 'Flac', sampleRate: 96000, bitDepth: 24 }, 'Qobuz · FLAC 24-bit / 96 kHz'],
    [{ source: 'library', format: 'Flac', sampleRate: 44100, bitDepth: 16 }, 'Library · FLAC 16-bit / 44.1 kHz'],
    [{ source: 'library', format: 'Dsf', sampleRate: 5644800, bitDepth: 1 }, 'Library · DSD128'],
    [{ source: 'library', format: 'Dsf', sampleRate: 3072000, bitDepth: 1 }, 'Library · DSD64 (48 kHz)'],
    [{ source: 'library', format: 'Dff', sampleRate: 12288000, bitDepth: 1 }, 'Library · DSD256 (48 kHz)'],
    [{ source: null, format: 'Dsf', sampleRate: 3000000, bitDepth: 1 }, 'DSD 3.0 MHz'],
    [{ source: 'tidal', format: 'Flac', sampleRate: 48000, bitDepth: null }, 'TIDAL · FLAC 48 kHz'],
    [{ source: null, format: 'Mp3', sampleRate: null, bitDepth: null }, 'MP3'],
    [{ source: 'streaming', format: null, sampleRate: null, bitDepth: null }, 'Streaming'],
  ] as const)('formats %o', (quality, expected) => {
    expect(formatAudioQuality(quality)).toBe(expected);
  });

  it('is null when nothing is known', () => {
    expect(formatAudioQuality(null)).toBeNull();
    expect(formatAudioQuality({ source: null, format: null, sampleRate: null, bitDepth: null })).toBeNull();
  });
});

describe('formatDisc', () => {
  it('names a disc by title, then by count, then by number', () => {
    expect(formatDisc({ number: 3, count: 4, title: 'Sessions and Demos', artworkKey: null })).toBe('Disc 3 · Sessions and Demos');
    expect(formatDisc({ number: 3, count: 4, title: null, artworkKey: null })).toBe('Disc 3 of 4');
    expect(formatDisc({ number: 2, count: null, title: null, artworkKey: null })).toBe('Disc 2');
    expect(formatDisc(null)).toBeNull();
  });
});
