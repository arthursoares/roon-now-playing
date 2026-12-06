import { describe, expect, it, vi } from 'vitest';
import { BANDS, SignalModel, type Rgb } from '../signalModel';
import { DEFAULT_PRESET_TUNING } from '../tuning';
import { WaveformSynth } from '../waveform';
import { createTerrainEngine, NEON_RAMP } from './terrain';
import type { EngineOptions } from './types';

/** A WebGL stand-in: constants are numbers, everything else is a spy. */
function fakeGl(overrides: Record<string, unknown>) {
  const target: Record<string | symbol, unknown> = { ...overrides };
  return new Proxy(target, {
    get(object, key) {
      if (!(key in object)) object[key] = typeof key === 'string' && /^[A-Z][A-Z0-9_]*$/.test(key) ? 1 : vi.fn(() => ({}));
      return object[key];
    },
  }) as unknown as WebGL2RenderingContext;
}

const options = (signal = new SignalModel()): EngineOptions => ({
  signal,
  synth: new WaveformSynth(),
  renderScale: 0.5,
  tuning: DEFAULT_PRESET_TUNING,
  fontFamily: 'Inter',
  width: 800,
  height: 600,
});

function canvasWith(gl: WebGL2RenderingContext) {
  const canvas = document.createElement('canvas');
  vi.spyOn(canvas, 'getContext').mockReturnValue(gl as unknown as RenderingContext);
  return canvas;
}

describe('createTerrainEngine', () => {
  it('releases the WebGL context when a shader fails to compile', () => {
    const loseContext = vi.fn();
    const gl = fakeGl({ getExtension: vi.fn(() => ({ loseContext })), getShaderParameter: vi.fn(() => false), getShaderInfoLog: vi.fn(() => 'bad shader') });

    expect(() => createTerrainEngine(canvasWith(gl), options())).toThrow('bad shader');
    expect(loseContext).toHaveBeenCalledTimes(1);
  });

  it('releases the WebGL context when buffer setup throws after linking', () => {
    const loseContext = vi.fn();
    const gl = fakeGl({
      getExtension: vi.fn(() => ({ loseContext })),
      getShaderParameter: vi.fn(() => true),
      getProgramParameter: vi.fn(() => true),
      createVertexArray: vi.fn(() => { throw new Error('out of memory'); }),
    });

    expect(() => createTerrainEngine(canvasWith(gl), options())).toThrow('out of memory');
    expect(loseContext).toHaveBeenCalledTimes(1);
  });

  it('keeps the context for a working engine and releases it once on dispose', () => {
    const loseContext = vi.fn();
    const gl = fakeGl({
      getExtension: vi.fn(() => ({ loseContext })),
      getShaderParameter: vi.fn(() => true),
      getProgramParameter: vi.fn(() => true),
    });

    const canvas = canvasWith(gl);
    const engine = createTerrainEngine(canvas, options());
    expect([canvas.width, canvas.height]).toEqual([400, 300]);
    engine.resize(1000, 800);
    expect([canvas.width, canvas.height]).toEqual([500, 400]);
    expect(loseContext).not.toHaveBeenCalled();
    engine.dispose();
    engine.dispose();
    expect(loseContext).toHaveBeenCalledTimes(1);
  });

  describe('height colours', () => {
    function workingEngine(signal: SignalModel) {
      const uniform3fv = vi.fn();
      const gl = fakeGl({
        getExtension: vi.fn(() => ({ loseContext: vi.fn() })),
        getShaderParameter: vi.fn(() => true),
        getProgramParameter: vi.fn(() => true),
        getUniformLocation: vi.fn((_program: unknown, name: string) => ({ name })),
        uniform3fv,
      });
      const canvas = canvasWith(gl);
      const engine = createTerrainEngine(canvas, options(signal));
      let now = 0;
      const ramp = () => {
        now += 40;
        engine.render(now, true);
        const call = uniform3fv.mock.calls[uniform3fv.mock.calls.length - 1];
        expect(call[0]).toEqual({ name: 'uRamp' });
        return call[1] as number[];
      };
      return { engine, ramp, canvas };
    }

    const gradient = (from: Rgb, to: Rgb): Rgb[] =>
      Array.from({ length: BANDS }, (_, band) => from.map((value, channel) => value + (to[channel] - value) * (band / (BANDS - 1))) as unknown as Rgb);

    it('uses the neon ramp without artwork', () => {
      const { ramp } = workingEngine(new SignalModel());
      expect(ramp()).toEqual([...NEON_RAMP]);
      expect(NEON_RAMP).toHaveLength(18);
      expect(NEON_RAMP.slice(0, 3)).toEqual([0.42, 0.26, 1]);
      expect(NEON_RAMP.slice(15)).toEqual([0.35, 0.95, 1]);
    });

    it('colours by height from several palette stops once the cover palette arrives', () => {
      const signal = new SignalModel();
      const { ramp } = workingEngine(signal);
      expect(ramp()).toEqual([...NEON_RAMP]);

      signal.setPalette([...gradient([0.9, 0.1, 0.1], [0.1, 0.9, 0.2]).slice(0, 12), ...gradient([0.1, 0.9, 0.2], [0.1, 0.2, 0.9]).slice(12)]);
      const stops = ramp();
      expect(stops).toHaveLength(18);
      const colour = (stop: number) => stops.slice(stop * 3, stop * 3 + 3);
      expect(colour(0)[0]).toBeGreaterThan(0.9); // flat sea: warm end (red)
      expect(colour(0)[0]).toBeGreaterThan(colour(0)[1]);
      expect(colour(5)[2]).toBeGreaterThan(0.9); // peaks: cool end (blue)
      expect(colour(5)[2]).toBeGreaterThan(colour(5)[0]);
      const distinct = new Set(Array.from({ length: 6 }, (_, stop) => colour(stop).map((value) => value.toFixed(2)).join()));
      expect(distinct.size).toBe(6);
      for (let stop = 0; stop < 6; stop += 1) expect(Math.max(...colour(stop))).toBeCloseTo(1, 1); // vivid normalisation
      expect(stops).not.toEqual([...NEON_RAMP]);
    });

    it('follows palette changes and returns to neon without artwork, on the same engine and context', () => {
      const signal = new SignalModel();
      const { ramp, canvas } = workingEngine(signal);
      signal.setPalette(gradient([1, 0, 0], [0, 0, 1]));
      const first = ramp();
      signal.setPalette(gradient([0, 1, 0], [1, 0, 1]));
      const second = ramp();
      expect(second).not.toEqual(first);
      expect(second.slice(0, 3)[1]).toBeGreaterThan(0.9);
      signal.setPalette([]);
      expect(ramp()).toEqual([...NEON_RAMP]);
      expect(canvas.getContext).toHaveBeenCalledTimes(1);
    });

    it('keeps the flat grid readable on dark and black covers', () => {
      const signal = new SignalModel();
      const { ramp } = workingEngine(signal);
      signal.setPalette(gradient([0.06, 0.05, 0.04], [0.2, 0.2, 0.25]));
      for (let stop = 0; stop < 6; stop += 1) expect(Math.max(...ramp().slice(stop * 3, stop * 3 + 3))).toBeGreaterThanOrEqual(0.7);
      signal.setPalette(Array.from({ length: BANDS }, () => [0, 0, 0] as const));
      expect(ramp().slice(0, 3)).toEqual([0.7, 0.7, 0.7]);
    });
  });
});
