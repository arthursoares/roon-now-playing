import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveScene } from '../scenes';
import { SignalModel } from '../signalModel';
import { DEFAULT_PRESET_TUNING } from '../tuning';
import { WaveformSynth } from '../waveform';
import { echoBloom } from '../presets/cover';
import { createMilkdropEngine, unwrapPresets } from './milkdrop';
import { SLOW_PRESETS_KEY } from './presetCycler';
import type { EngineOptions } from './types';

const { createVisualizer } = vi.hoisted(() => ({ createVisualizer: vi.fn() }));
vi.mock('butterchurn', () => ({ default: { createVisualizer } }));
vi.mock('butterchurn-presets/dist/base.js', () => ({ default: { default: { 'preset a': { id: 'a' }, 'preset b': { id: 'b' } } } }));
vi.mock('butterchurn-presets/dist/extra.js', () => ({ default: { default: { 'preset c': { id: 'c' } } } }));

/** A WebGL stand-in: constants are numbers, everything else is a spy. */
function fakeGl(overrides: Record<string, unknown> = {}) {
  const target: Record<string | symbol, unknown> = { ...overrides };
  return new Proxy(target, {
    get(object, key) {
      if (!(key in object)) object[key] = typeof key === 'string' && /^[A-Z][A-Z0-9_]*$/.test(key) ? 1 : vi.fn(() => ({}));
      return object[key];
    },
  }) as unknown as WebGL2RenderingContext;
}

function fakeViz(overrides: Record<string, unknown> = {}) {
  return {
    gl: fakeGl(),
    renderer: { image: { samplers: {}, bindTexture: vi.fn() } },
    loadPreset: vi.fn(async () => {}),
    setRendererSize: vi.fn(),
    render: vi.fn(),
    loseGLContext: vi.fn(),
    ...overrides,
  };
}

function options(tuning = DEFAULT_PRESET_TUNING): EngineOptions {
  return { signal: new SignalModel(), synth: new WaveformSynth(), renderScale: 0.5, tuning, fontFamily: 'Inter', width: 800, height: 600 };
}

const unwrapMap = { 'preset a': { version: 1 }, 'preset b': { version: 1 } };

describe('unwrapPresets', () => {
  it('finds the preset map for every UMD interop shape', () => {
    expect(unwrapPresets(unwrapMap)).toBe(unwrapMap); // plain CommonJS exports
    expect(unwrapPresets({ default: unwrapMap })).toBe(unwrapMap); // ES namespace around the map
    expect(unwrapPresets({ default: { default: unwrapMap } })).toBe(unwrapMap); // namespace around module.exports = { default: map }
  });
});

describe('createMilkdropEngine', () => {
  beforeEach(() => {
    createVisualizer.mockReset();
    window.localStorage.clear();
    // jsdom has no 2D canvas; the texture drawers skip drawing when there is no context.
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  });

  afterEach(() => vi.restoreAllMocks());

  it('never lets a preset run through the JavaScript equation path', async () => {
    const viz = fakeViz();
    createVisualizer.mockReturnValue(viz);
    const canvas = document.createElement('canvas');

    await createMilkdropEngine(canvas, resolveScene('echo-bloom'), options());

    expect(createVisualizer).toHaveBeenCalledWith(null, canvas, expect.objectContaining({ onlyUseWASM: true }));
    expect(viz.loadPreset).toHaveBeenCalledTimes(1);
    expect(viz.loseGLContext).not.toHaveBeenCalled();
  });

  it('releases the WebGL context when loading the first preset fails', async () => {
    const viz = fakeViz({ loadPreset: vi.fn(async () => { throw new Error('compile failed'); }) });
    createVisualizer.mockReturnValue(viz);

    await expect(createMilkdropEngine(document.createElement('canvas'), resolveScene('vfd'), options())).rejects.toThrow('compile failed');
    expect(viz.loseGLContext).toHaveBeenCalledTimes(1);
  });

  it('releases the WebGL context when texture setup throws', async () => {
    const viz = fakeViz({ gl: fakeGl({ createTexture: vi.fn(() => { throw new Error('out of memory'); }) }) });
    createVisualizer.mockReturnValue(viz);

    await expect(createMilkdropEngine(document.createElement('canvas'), resolveScene('analog-vu'), options())).rejects.toThrow('out of memory');
    expect(viz.loseGLContext).toHaveBeenCalledTimes(1);
  });

  it('rejects, without throwing from the cleanup, when Butterchurn has no WebGL context', async () => {
    const viz = fakeViz({ gl: null, loseGLContext: vi.fn(() => { throw new TypeError('no gl'); }) });
    createVisualizer.mockReturnValue(viz);

    await expect(createMilkdropEngine(document.createElement('canvas'), resolveScene('halo'), options())).rejects.toThrow('WebGL2 unavailable');
    expect(viz.loseGLContext).toHaveBeenCalledTimes(1);
  });

  it('releases the context once when the engine is disposed', async () => {
    const viz = fakeViz();
    createVisualizer.mockReturnValue(viz);
    const engine = await createMilkdropEngine(document.createElement('canvas'), resolveScene('liquid'), options());

    engine.dispose();
    engine.dispose();
    expect(viz.loseGLContext).toHaveBeenCalledTimes(1);
  });

  describe('tuning', () => {
    const tuned = { coverSize: 0.55, coverOffset: -0.1, params: { glow: 1.5 } };

    it('builds the first preset from the tuning it was given', async () => {
      const viz = fakeViz();
      createVisualizer.mockReturnValue(viz);
      await createMilkdropEngine(document.createElement('canvas'), resolveScene('echo-bloom'), options(tuned));

      const [preset, blend] = viz.loadPreset.mock.calls[0] as unknown as [{ comp: string }, number];
      expect(blend).toBe(0);
      expect(preset.comp).toContain('const float COVER_SIZE = 0.55;');
      expect(preset.comp).toContain('glow * 1.5');
    });

    it('swaps a rebuilt preset in on the same context with no blend', async () => {
      const viz = fakeViz();
      createVisualizer.mockReturnValue(viz);
      const engine = await createMilkdropEngine(document.createElement('canvas'), resolveScene('echo-bloom'), options());

      engine.setPreset(echoBloom(tuned));
      engine.setPreset(echoBloom({ ...tuned, coverSize: 0.6 }));

      expect(createVisualizer).toHaveBeenCalledTimes(1);
      expect(viz.loseGLContext).not.toHaveBeenCalled();
      expect(viz.loadPreset).toHaveBeenCalledTimes(3);
      expect(viz.loadPreset.mock.calls[2]).toEqual([expect.objectContaining({ comp: expect.stringContaining('COVER_SIZE = 0.6;') }), 0]);
    });

    it('keeps rendering when a swapped preset fails to load, and ignores swaps once disposed', async () => {
      const viz = fakeViz();
      createVisualizer.mockReturnValue(viz);
      const engine = await createMilkdropEngine(document.createElement('canvas'), resolveScene('liquid'), options());

      viz.loadPreset.mockRejectedValueOnce(new Error('compile failed'));
      engine.setPreset(echoBloom(tuned));
      await Promise.resolve();
      engine.render(performance.now(), true);
      expect(viz.render).toHaveBeenCalledTimes(1);

      engine.dispose();
      viz.loadPreset.mockClear();
      engine.setPreset(echoBloom(tuned));
      expect(viz.loadPreset).not.toHaveBeenCalled();
    });

    it('leaves the stock pool to its own cycling', async () => {
      const viz = fakeViz();
      createVisualizer.mockReturnValue(viz);
      const engine = await createMilkdropEngine(document.createElement('canvas'), resolveScene('milkdrop'), options());
      viz.loadPreset.mockClear();

      engine.setPreset(echoBloom(tuned));
      expect(viz.loadPreset).not.toHaveBeenCalled();
    });
  });

  describe('stock preset pool', () => {
    async function start() {
      const viz = fakeViz();
      createVisualizer.mockReturnValue(viz);
      const engine = await createMilkdropEngine(document.createElement('canvas'), resolveScene('milkdrop'), options());
      return { viz, engine, base: performance.now() };
    }

    it('does not blacklist a preset for frames rendered while throttled or stalled', async () => {
      const { viz, engine, base } = await start();
      expect(viz.loadPreset).toHaveBeenCalledTimes(1);

      // 15 s at 10 fps, all flagged as not full speed (idle, paused or stalled stream).
      for (let t = 100; t < 15_000; t += 100) engine.render(base + t, false);

      expect(window.localStorage.getItem(SLOW_PRESETS_KEY)).toBeNull();
      expect(viz.loadPreset).toHaveBeenCalledTimes(1); // no early skip either
    });

    it('remembers and skips a preset that is slow at full speed', async () => {
      const { viz, engine, base } = await start();

      for (let t = 80; t < 12_000; t += 80) engine.render(base + t, true); // 12.5 fps

      // Every preset is slow in this simulation, so the first one and its successor are both remembered.
      const slow: string[] = JSON.parse(window.localStorage.getItem(SLOW_PRESETS_KEY) ?? '[]');
      expect(slow.length).toBeGreaterThanOrEqual(1);
      expect(new Set(slow).size).toBe(slow.length);
      expect(viz.loadPreset.mock.calls.length).toBeGreaterThan(1);
    });
  });
});
