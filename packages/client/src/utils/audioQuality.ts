import type { AudioQuality, AudioSource, DiscInfo } from '@roon-screen-cover/shared';

const SOURCE_NAMES: Record<AudioSource, string> = {
  library: 'Library',
  qobuz: 'Qobuz',
  tidal: 'TIDAL',
  streaming: 'Streaming',
};

// DSD rates are multiples of 64 × 44.1 kHz (DSD64 = 2.8224 MHz) or of 64 × 48 kHz.
const DSD64_RATE = 2_822_400;
const DSD64_48K_RATE = 3_072_000;

function isDsd(quality: AudioQuality): boolean {
  return quality.bitDepth === 1 || /^(dsf|dff|dsd)$/i.test(quality.format ?? '');
}

/** "DSD128", or "DSD64 (48 kHz)" for the 48 kHz family, or the rate in MHz otherwise. */
function formatDsdRate(sampleRate: number): string {
  for (const [base, suffix] of [[DSD64_RATE, ''], [DSD64_48K_RATE, ' (48 kHz)']] as const) {
    const multiple = (sampleRate / base) * 64;
    if (Number.isInteger(multiple / 64) && multiple >= 64) return `DSD${multiple}${suffix}`;
  }
  return `DSD ${(sampleRate / 1_000_000).toFixed(1)} MHz`;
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
    parts.push(quality.sampleRate ? formatDsdRate(quality.sampleRate) : 'DSD');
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
