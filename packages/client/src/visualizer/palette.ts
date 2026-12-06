import { BANDS, type Rgb } from './signalModel';

/** Side of the thumbnail the palette is read from. */
export const PALETTE_SAMPLE_SIZE = 48;
const CLUSTERS = 7;
const NEUTRAL_STOPS: Rgb[] = [[0.6, 0.6, 0.6], [1, 1, 1]];

const luminance = (p: Rgb) => 0.299 * p[0] + 0.587 * p[1] + 0.114 * p[2];

function hsl([r, g, b]: Rgb) {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  let h = 0;
  if (d) h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: (h * 60 + 360) % 360, s, l };
}

/**
 * k-means on RGBA pixels (0–255). Saturated colours are ordered by hue from red (bass) to violet
 * (treble); covers without enough colour fall back to dark→light.
 */
export function paletteStops(rgba: ArrayLike<number>): Rgb[] {
  const pixels: Rgb[] = [];
  for (let i = 0; i + 3 < rgba.length; i += 4) pixels.push([rgba[i] / 255, rgba[i + 1] / 255, rgba[i + 2] / 255]);
  if (!pixels.length) return NEUTRAL_STOPS;

  const sorted = [...pixels].sort((a, b) => luminance(a) - luminance(b));
  let centers: Rgb[] = Array.from({ length: CLUSTERS }, (_, k) => sorted[Math.floor(((k + 0.5) / CLUSTERS) * sorted.length)]);
  let counts: number[] = new Array(CLUSTERS).fill(0);
  for (let iteration = 0; iteration < 10; iteration += 1) {
    const sums = centers.map(() => [0, 0, 0]);
    counts = new Array(CLUSTERS).fill(0);
    for (const p of pixels) {
      let best = 0;
      let bestDistance = Infinity;
      centers.forEach((c, k) => {
        const d = (p[0] - c[0]) ** 2 + (p[1] - c[1]) ** 2 + (p[2] - c[2]) ** 2;
        if (d < bestDistance) {
          bestDistance = d;
          best = k;
        }
      });
      sums[best][0] += p[0];
      sums[best][1] += p[1];
      sums[best][2] += p[2];
      counts[best] += 1;
    }
    centers = centers.map((c, k) => (counts[k] ? [sums[k][0] / counts[k], sums[k][1] / counts[k], sums[k][2] / counts[k]] as Rgb : c));
  }

  const clusters = centers
    .map((rgb, k) => ({ rgb, share: counts[k] / pixels.length, ...hsl(rgb) }))
    .filter((c) => c.share > 0.025);
  const colourful = clusters.filter((c) => c.s > 0.2 && c.l > 0.12 && c.l < 0.92);
  const ordered = colourful.length >= 2
    ? colourful.sort((a, b) => ((a.h + 30) % 360) - ((b.h + 30) % 360))
    : clusters.sort((a, b) => a.l - b.l);
  return ordered.length ? ordered.map((c) => c.rgb) : NEUTRAL_STOPS;
}

/** One colour per band: the stops blended evenly from bass (first stop) to treble (last stop). */
export function bandColours(stops: readonly Rgb[]): Rgb[] {
  return Array.from({ length: BANDS }, (_, band) => {
    const t = stops.length === 1 ? 0 : (band / (BANDS - 1)) * (stops.length - 1);
    const i0 = Math.min(stops.length - 1, Math.floor(t));
    const i1 = Math.min(stops.length - 1, i0 + 1);
    const f = t - i0;
    const a = stops[i0];
    const b = stops[i1];
    return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f] as Rgb;
  });
}

export function extractPalette(rgba: ArrayLike<number>): Rgb[] {
  return bandColours(paletteStops(rgba));
}

/** Reads the palette from a drawn cover; null when the canvas cannot be read. */
export function paletteFromCanvas(source: HTMLCanvasElement): Rgb[] | null {
  try {
    const thumb = document.createElement('canvas');
    thumb.width = PALETTE_SAMPLE_SIZE;
    thumb.height = PALETTE_SAMPLE_SIZE;
    const context = thumb.getContext('2d', { willReadFrequently: true });
    if (!context) return null;
    context.drawImage(source, 0, 0, PALETTE_SAMPLE_SIZE, PALETTE_SAMPLE_SIZE);
    return extractPalette(context.getImageData(0, 0, PALETTE_SAMPLE_SIZE, PALETTE_SAMPLE_SIZE).data);
  } catch {
    return null;
  }
}
