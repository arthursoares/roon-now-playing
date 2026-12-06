import { describe, expect, it } from 'vitest';
import { BANDS } from './signalModel';
import { bandColours, extractPalette, paletteStops } from './palette';

type Colour = [number, number, number];

/** A 48×48 image made of equal vertical stripes of the given colours (0–255). */
function stripes(colours: Colour[]): number[] {
  const size = 48;
  const data: number[] = [];
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const [r, g, b] = colours[Math.floor((x / size) * colours.length)];
      data.push(r, g, b, 255);
    }
  }
  return data;
}

describe('palette', () => {
  it('orders colourful clusters warm to cool', () => {
    // Stripes deliberately listed cool → warm: blue, green, red.
    const stops = paletteStops(stripes([[20, 40, 230], [30, 210, 40], [230, 30, 30]]));
    expect(stops).toHaveLength(3);
    const [first, middle, last] = stops;
    expect(first[0]).toBeGreaterThan(0.8); // red leads
    expect(middle[1]).toBeGreaterThan(0.7); // green in the middle
    expect(last[2]).toBeGreaterThan(0.8); // blue last
  });

  it('returns 24 band colours running from the first to the last stop', () => {
    const colours = extractPalette(stripes([[20, 40, 230], [230, 30, 30]]));
    expect(colours).toHaveLength(BANDS);
    expect(colours[0][0]).toBeGreaterThan(0.8);
    expect(colours[0][2]).toBeLessThan(0.3);
    expect(colours[BANDS - 1][2]).toBeGreaterThan(0.8);
    expect(colours[BANDS - 1][0]).toBeLessThan(0.3);
  });

  it('falls back to dark → light for greyscale covers', () => {
    const stops = paletteStops(stripes([[240, 240, 240], [20, 20, 20], [130, 130, 130]]));
    expect(stops.length).toBeGreaterThanOrEqual(2);
    const luminance = stops.map(([r, g, b]) => 0.299 * r + 0.587 * g + 0.114 * b);
    expect(luminance).toEqual([...luminance].sort((a, b) => a - b));
    expect(luminance[0]).toBeLessThan(0.2);
    expect(luminance[luminance.length - 1]).toBeGreaterThan(0.8);
  });

  it('copes with a single flat colour and with empty input', () => {
    expect(extractPalette(stripes([[90, 90, 90]]))).toHaveLength(BANDS);
    expect(bandColours([[0.1, 0.2, 0.3]])).toHaveLength(BANDS);
    const empty = extractPalette([]);
    expect(empty).toHaveLength(BANDS);
    expect(empty[0]).toEqual([0.6, 0.6, 0.6]);
  });
});
