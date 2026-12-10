import type { AudioQuality, AudioSource, DiscInfo } from '@roon-screen-cover/shared';

const SOURCE_NAMES: Record<AudioSource, string> = {
  library: 'Library',
  qobuz: 'Qobuz',
  tidal: 'TIDAL',
  streaming: 'Streaming',
};

const DSD_BASE_RATE = 44_100;

function isDsd(quality: AudioQuality): boolean {
  return quality.bitDepth === 1 || /^(dsf|dff|dsd)$/i.test(quality.format ?? '');
}

function formatRate(sampleRate: number): string {
  const khz = sampleRate / 1000;
  return `${Number.isInteger(khz) ? khz : khz.toFixed(1)} kHz`;
}

/** "Qobuz · FLAC 24-bit / 96 kHz", "Library · DSD128", or null when nothing is known. */
export function formatAudioQuality(quality: AudioQuality | null | undefined): string | null {
  if (!quality) return null;
  const parts: string[] = [];
  if (quality.source) parts.push(SOURCE_NAMES[quality.source]);

  if (isDsd(quality)) {
    parts.push(quality.sampleRate ? `DSD${Math.round(quality.sampleRate / DSD_BASE_RATE)}` : 'DSD');
  } else {
    const details = [
      quality.format?.toUpperCase(),
      quality.bitDepth ? `${quality.bitDepth}-bit` : null,
    ].filter(Boolean).join(' ');
    const rate = quality.sampleRate ? formatRate(quality.sampleRate) : null;
    const text = [details, rate].filter(Boolean).join(details && rate && quality.bitDepth ? ' / ' : ' ');
    if (text) parts.push(text);
  }
  return parts.length ? parts.join(' · ') : null;
}

/** "Disc 3 · Sessions and Demos", "Disc 3 of 4", or "Disc 3". */
export function formatDisc(disc: DiscInfo | null | undefined): string | null {
  if (!disc) return null;
  if (disc.title) return `Disc ${disc.number} · ${disc.title}`;
  return disc.count ? `Disc ${disc.number} of ${disc.count}` : `Disc ${disc.number}`;
}
