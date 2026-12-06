// Canvas-drawn textures the scenes sample. Labels use the display's font family; the shaders do the lighting.
import { vuScale } from './signalModel';

const FALLBACK_FONT = 'system-ui, sans-serif';

function createCanvas(width: number, height: number): { canvas: HTMLCanvasElement; g: CanvasRenderingContext2D | null } {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return { canvas, g: canvas.getContext('2d') };
}

const fontOf = (family: string) => family.trim() || FALLBACK_FONT;

function needleAngle(position: number): number {
  return ((-48 + position * 96) * Math.PI) / 180;
}

/**
 * Analog VU faces for `sampler_vuface`: two 2:1 faces side by side (L | R). Paper and ink only.
 * Geometry shared with the analog scene: pivot (0.5, 1.30), radius 0.98 × height, ±48°.
 */
export function drawVuFaces(fontFamily: string): HTMLCanvasElement {
  const W = 600;
  const H = 300;
  const { canvas, g } = createCanvas(W * 2, H);
  if (!g) return canvas;
  const INK = '#1d1813';
  const RED = '#d23a22';
  const font = (weight: number, size: number) => `${weight} ${size}px ${fontOf(fontFamily)}`;
  for (const [i, label] of [[0, 'L'], [1, 'R']] as const) {
    const x0 = i * W;
    const px = x0 + W * 0.5;
    const py = H * 1.3;
    const R = H * 0.98;
    const at = (pos: number, r: number): [number, number] => {
      const a = needleAngle(pos);
      return [px + Math.sin(a) * r, py - Math.cos(a) * r];
    };
    g.fillStyle = '#fffaf0';
    g.fillRect(x0, 0, W, H);
    // red zone 0 → +3
    g.strokeStyle = RED;
    g.lineWidth = 10;
    g.lineCap = 'butt';
    g.beginPath();
    g.arc(px, py, R + 2, needleAngle(vuScale(0)) - Math.PI / 2, needleAngle(1) - Math.PI / 2);
    g.stroke();
    // outer ticks and VU numbers
    for (const vu of [-20, -10, -7, -5, -3, -2, -1, 0, 1, 2, 3]) {
      const pos = vuScale(vu);
      g.strokeStyle = vu > 0 ? RED : INK;
      g.lineWidth = 3.5;
      g.beginPath();
      g.moveTo(...at(pos, R + 6));
      g.lineTo(...at(pos, R + 30));
      g.stroke();
      g.fillStyle = vu > 0 ? RED : INK;
      g.font = font(600, 30);
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(String(Math.abs(vu)), ...at(pos, R + 56));
    }
    for (const vu of [-15, -9, -8, -6, -4]) {
      g.strokeStyle = INK;
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(...at(vuScale(vu), R + 8));
      g.lineTo(...at(vuScale(vu), R + 22));
      g.stroke();
    }
    // inner percentage scale (dots + labels)
    for (const pct of [0, 20, 40, 60, 80, 100]) {
      const pos = pct === 0 ? 0 : vuScale(20 * Math.log10(pct / 100));
      const [dx, dy] = at(pos, R - 18);
      g.fillStyle = INK;
      g.beginPath();
      g.arc(dx, dy, 4.5, 0, Math.PI * 2);
      g.fill();
      g.font = font(500, 17);
      g.fillText(String(pct), ...at(pos, R - 42));
    }
    g.font = font(700, 38);
    g.fillStyle = INK;
    g.fillText('−', x0 + 40, 30);
    g.fillStyle = RED;
    g.fillText('+', x0 + W - 40, 30);
    g.font = font(800, 54);
    g.fillStyle = INK;
    g.textAlign = 'right';
    g.fillText('vu', x0 + W - 30, H - 42);
    g.font = font(600, 20);
    g.textAlign = 'left';
    g.fillStyle = '#6a5d4d';
    g.fillText(label, x0 + 24, H - 30);
  }
  return canvas;
}

/**
 * LED ladder scale for `sampler_ladderlabels`: maps sq space x −0.9…0.9, y −0.5…0.5;
 * ladders sit at x ±0.62, y −0.4…0.4. Only the alpha channel is sampled.
 */
export function drawLadderLabels(fontFamily: string): HTMLCanvasElement {
  const W = 1800;
  const H = 1000;
  const { canvas, g } = createCanvas(W, H);
  if (!g) return canvas;
  const X = (x: number) => ((x + 0.9) / 1.8) * W;
  const Y = (y: number) => (y + 0.5) * H;
  const font = (weight: number, size: number) => `${weight} ${size}px ${fontOf(fontFamily)}`;
  g.fillStyle = '#fff';
  g.textBaseline = 'middle';
  for (const [side, x] of [[-1, -0.62], [1, 0.62]] as const) {
    const inner = x - side * 0.075;
    for (const vu of [-20, -10, -7, -5, -3, -1, 0, 1, 3]) {
      const y = 0.4 - vuScale(vu) * 0.8;
      g.font = font(600, vu === 0 ? 26 : 22);
      g.textAlign = side < 0 ? 'left' : 'right';
      g.fillText(vu > 0 ? `+${vu}` : String(vu), X(inner), Y(y));
    }
    g.font = font(700, 24);
    g.textAlign = 'center';
    g.fillText(side < 0 ? 'L' : 'R', X(x), Y(0.44));
    g.font = font(600, 18);
    g.fillText('VU', X(x), Y(-0.44));
  }
  return canvas;
}

/**
 * VFD legends for `sampler_vfdlabels`. Channels: R phosphor, G accent filter, B PEAK lamp.
 * Positions are display-window fractions (see the VFD shader).
 */
export function drawVfdLabels(fontFamily: string, rateText = ''): HTMLCanvasElement {
  const W = 1300;
  const H = 720;
  const { canvas, g } = createCanvas(W, H);
  if (!g) return canvas;
  const text = (str: string, x: number, y: number, colour: string, size = 20, align: CanvasTextAlign = 'left') => {
    g.fillStyle = colour;
    g.font = `700 ${size}px ${fontOf(fontFamily)}`;
    g.textAlign = align;
    g.textBaseline = 'middle';
    g.fillText(str, x * W, y * H);
  };
  const PHOSPHOR = 'rgb(255,0,0)';
  const ACCENT = 'rgb(0,255,0)';
  const PEAK = 'rgb(0,0,255)';
  text('SPECTRUM', 0.08, 0.2, ACCENT, 16);
  ['75', '120', '190', '300', '500', '800', '1.2K', '2K', '3.2K', '5K', '8K', '12K']
    .forEach((f, k) => text(f, 0.08 + ((k + 0.5) / 12) * 0.72, 0.835, PHOSPHOR, 15, 'center'));
  text('0', 0.815, 0.24, PHOSPHOR, 15);
  text('-20', 0.815, 0.51, PHOSPHOR, 15);
  text('-40', 0.815, 0.78, PHOSPHOR, 15);
  text('L', 0.09, 0.892, PHOSPHOR, 18, 'center');
  text('R', 0.09, 0.947, PHOSPHOR, 18, 'center');
  text('STEREO', 0.905, 0.3, ACCENT, 18, 'center');
  text('PCM', 0.905, 0.4, PHOSPHOR, 18, 'center');
  if (rateText) text(rateText, 0.905, 0.48, PHOSPHOR, 16, 'center');
  text('PEAK', 0.905, 0.92, PEAK, 18, 'center');
  return canvas;
}

/** The VFD dot-matrix line for `sampler_vfdtext`: one texel per dot, 12 dots high. */
export function drawVfdText(text: string): HTMLCanvasElement {
  const font = "bold 11px 'Courier New', monospace";
  const label = text.toUpperCase();
  const measure = document.createElement('canvas').getContext('2d');
  if (measure) measure.font = font;
  const width = Math.ceil(measure ? measure.measureText(label).width : label.length * 7) + 40;
  const { canvas, g } = createCanvas(width, 12);
  if (!g) return canvas;
  g.font = font;
  g.fillStyle = '#fff';
  g.textBaseline = 'alphabetic';
  g.fillText(label, 2, 10);
  return canvas;
}

/** Sample-rate legend, e.g. 44100 → "44.1 kHz", 48000 → "48 kHz". */
export function formatSampleRate(sampleRate: number): string {
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) return '';
  return `${(sampleRate / 1000).toFixed(1).replace('.0', '')} kHz`;
}

/** Neutral square used as the cover while a track has no artwork. */
export function drawCoverPlaceholder(): HTMLCanvasElement {
  const { canvas, g } = createCanvas(8, 8);
  if (g) {
    g.fillStyle = '#26262a';
    g.fillRect(0, 0, 8, 8);
  }
  return canvas;
}
