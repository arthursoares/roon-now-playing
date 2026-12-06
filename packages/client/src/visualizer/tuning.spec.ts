import { describe, expect, it } from 'vitest';
import { GOLDEN_COVER_PRESETS } from './presets/coverPresets.golden';
import { aurora, echoBloom, halo, kaleidoscope, ledLadder, liquid } from './presets/cover';
import { buildHeader, glsl, header } from './presets/shared';
import {
  changedValues,
  defaultTuning,
  GLOBAL_PARAMS,
  loadTuning,
  normalizeValue,
  parseTuning,
  presetTuningFor,
  resetScene,
  resolveParams,
  SCENE_PARAMS,
  saveTuning,
  setGlobal,
  setSceneValue,
  TUNABLE_SCENES,
  TUNING_STORAGE_KEY,
  type TuningParam,
} from './tuning';

const builders = { aurora, echoBloom, halo, kaleidoscope, ledLadder, liquid };

describe('cover presets with default parameters', () => {
  it('keep the shared header text unchanged', () => {
    expect(header).toBe(GOLDEN_COVER_PRESETS.header);
    expect(buildHeader()).toBe(GOLDEN_COVER_PRESETS.header);
  });

  it.each(Object.entries(builders))('%s still builds exactly the strings it shipped with', (name, build) => {
    expect(build()).toEqual(GOLDEN_COVER_PRESETS[name]);
    const scene = { echoBloom: 'echo-bloom', kaleidoscope: 'kaleidoscope', liquid: 'liquid' }[name] ?? name;
    expect(build(presetTuningFor(defaultTuning(), scene))).toEqual(GOLDEN_COVER_PRESETS[name]);
  });
});

describe('cover presets with tuned parameters', () => {
  it('change only the tuned constants', () => {
    const tuned = echoBloom({ coverSize: 0.7, coverOffset: -0.06, params: { zoom: 1.02, rimWidth: 0.2, glow: 1.5 } });
    expect(tuned.frame_eqs_eel).toContain('zoom = 1.02 + 0.006*min(bass_att, 2);');
    expect(tuned.warp).toContain('smoothstep(0.3, 0.5, max(d.x, d.y))');
    expect(tuned.comp).toContain('glow * 1.5');
    expect(tuned.comp).not.toBe(GOLDEN_COVER_PRESETS.echoBloom.comp);
  });

  it('writes the segment count as a valid GLSL float', () => {
    for (const segments of [2, 6, 8, 13, 16]) {
      const { warp, comp } = kaleidoscope({ coverSize: 0.7, coverOffset: -0.06, params: { segments } });
      expect(warp).toContain(`float seg = 6.2831853 / ${segments}.0;`);
      expect(comp).toContain(`float seg = 6.2831853 / ${segments}.0;`);
    }
    expect(kaleidoscope({ coverSize: 0.7, coverOffset: -0.06, params: { segments: 7.6 } }).warp).toContain('/ 8.0;');
  });

  it('scales the liquid flow speed through every time term', () => {
    const { pixel_eqs_eel: pixel } = liquid({ coverSize: 0.7, coverOffset: -0.06, params: { flowSpeed: 2 } });
    expect(pixel).toContain('time*1.4)');
    expect(pixel).toContain('time*1.1)');
    expect(pixel).toContain('time*0.8)');
  });

  it('move the shader cover geometry with the global size and offset', () => {
    const tuning = { coverSize: 0.55, coverOffset: -0.1, params: {} };
    for (const build of Object.values(builders)) {
      const preset = build(tuning);
      const source = `${preset.warp}${preset.comp}`;
      expect(source).toContain('const float COVER_SIZE = 0.55;');
      expect(source).toContain('const vec2 COVER_OFFSET = vec2(0.0, -0.1);');
    }
  });

  it('clamp out-of-range and unknown parameters instead of emitting them', () => {
    const preset = echoBloom({ coverSize: 0.7, coverOffset: -0.06, params: { zoom: 99, bogus: 1, glow: Number.NaN } });
    expect(preset.frame_eqs_eel).toContain('zoom = 1.03 +');
    expect(preset.comp).toContain('glow * 0.7)');
    expect(preset.comp).not.toContain('bogus');
  });
});

describe('parameter schema', () => {
  const all = [...GLOBAL_PARAMS, ...TUNABLE_SCENES.flatMap((scene) => SCENE_PARAMS[scene])];

  it('keeps each default inside its range with a positive step', () => {
    for (const param of all) {
      expect(param.min, param.key).toBeLessThan(param.max);
      expect(param.step, param.key).toBeGreaterThan(0);
      expect(param.default, param.key).toBeGreaterThanOrEqual(param.min);
      expect(param.default, param.key).toBeLessThanOrEqual(param.max);
    }
  });

  it('has 6–10 parameters per scene with unique keys', () => {
    for (const scene of TUNABLE_SCENES) {
      const keys = SCENE_PARAMS[scene].map((param) => param.key);
      expect(keys.length).toBeGreaterThanOrEqual(6);
      expect(keys.length).toBeLessThanOrEqual(10);
      expect(new Set(keys).size).toBe(keys.length);
    }
  });

  it('uses the values the scenes shipped with as defaults', () => {
    const defaults = (scene: (typeof TUNABLE_SCENES)[number]) => resolveParams(SCENE_PARAMS[scene]);
    expect(defaults('echo-bloom')).toMatchObject({ zoom: 1.011, bassZoom: 0.006, sway: 0.002, rimWidth: 0.14, rimGlow: 0.07, rimBassBoost: 0.06, trailDecay: 0.955, glow: 0.7, waveOpacity: 0.3 });
    expect(defaults('kaleidoscope')).toMatchObject({ segments: 8, spin: 0.012, drift: 0.006, aperture: 0.85, feedbackZoom: 1.004, echoMix: 0.3, saturation: 1.3, brightness: 0.88, dim: 0.6, vignette: 1.25 });
    expect(defaults('liquid')).toMatchObject({ flowAmplitude: 0.0035, flowSpeed: 1, bassFlow: 0.6, swirl: 0.003, inkRate: 0.006, inkBassBoost: 0.004, decay: 0.998, glow: 0.12, colour: 0.92, dim: 0.6 });
    expect(defaultTuning()).toMatchObject({ coverSize: 0.7, coverOffset: -0.06 });
  });

  it('snaps slider values to the step and back onto exact defaults', () => {
    const zoom = SCENE_PARAMS['echo-bloom'][0];
    expect(normalizeValue(zoom, 1.0114)).toBe(1.011);
    expect(normalizeValue(zoom, 1.01249)).toBe(1.012);
    expect(normalizeValue(zoom, 5)).toBe(1.03);
    expect(normalizeValue(zoom, -5)).toBe(1);
    const param: TuningParam = { key: 'x', label: 'X', min: 0, max: 1, step: 0.1, default: 0.35 };
    expect(normalizeValue(param, 0.3)).toBe(0.35); // an off-lattice default is kept exactly
  });

  it('formats floats for GLSL', () => {
    expect(glsl(8)).toBe('8.0');
    expect(glsl(0.1 + 0.2)).toBe('0.3');
    expect(glsl(-0.06)).toBe('-0.06');
    expect(glsl(0.0000001)).toBe('0.0');
  });
});

describe('tuning state', () => {
  it('clamps values and ignores unknown keys and garbage when parsing', () => {
    const parsed = parseTuning({
      coverSize: 9,
      coverOffset: 'high',
      'echo-bloom': { zoom: 0.2, glow: '1', nope: 3, rimGlow: 0.1 },
      kaleidoscope: [1, 2],
      liquid: null,
      unknownScene: { a: 1 },
    });
    expect(parsed.coverSize).toBe(0.85);
    expect(parsed.coverOffset).toBe(-0.06);
    expect(parsed.scenes['echo-bloom']).toMatchObject({ zoom: 1, glow: 0.7, rimGlow: 0.1 });
    expect(parsed.scenes['echo-bloom']).not.toHaveProperty('nope');
    expect(parsed.scenes.kaleidoscope).toEqual(defaultTuning().scenes.kaleidoscope);
    expect(parsed.scenes.liquid).toEqual(defaultTuning().scenes.liquid);
    expect(parsed).not.toHaveProperty('unknownScene');
  });

  it.each([null, undefined, 'text', 42, true, [], [1, 2]])('falls back to defaults for %j', (raw) => {
    expect(parseTuning(raw)).toEqual(defaultTuning());
  });

  it('reports only changed values, in a shape that parses back', () => {
    expect(changedValues(defaultTuning())).toEqual({});
    let state = setGlobal(defaultTuning(), 'coverSize', 0.6);
    state = setSceneValue(state, 'kaleidoscope', 'segments', 12);
    state = setSceneValue(state, 'kaleidoscope', 'dim', 0.6); // back on its default
    state = setSceneValue(state, 'liquid', 'glow', 0.5);
    expect(changedValues(state)).toEqual({ coverSize: 0.6, kaleidoscope: { segments: 12 }, liquid: { glow: 0.5 } });
    expect(parseTuning(changedValues(state))).toEqual(state);
  });

  it('resets one scene without touching the others or the cover geometry', () => {
    let state = setGlobal(defaultTuning(), 'coverOffset', 0);
    state = setSceneValue(state, 'liquid', 'swirl', 0.01);
    state = setSceneValue(state, 'echo-bloom', 'glow', 1);
    const reset = resetScene(state, 'liquid');
    expect(changedValues(reset)).toEqual({ coverOffset: 0, 'echo-bloom': { glow: 1 } });
  });

  it('ignores unknown keys when setting values', () => {
    const state = defaultTuning();
    expect(setSceneValue(state, 'liquid', 'nope', 1)).toBe(state);
  });

  it('selects the parameters of the active scene', () => {
    const state = setSceneValue(defaultTuning(), 'liquid', 'glow', 0.5);
    expect(presetTuningFor(state, 'liquid').params.glow).toBe(0.5);
    expect(presetTuningFor(state, 'halo').params).toEqual({});
    expect(presetTuningFor(state, 'halo').coverSize).toBe(0.7);
  });
});

describe('tuning storage', () => {
  it('round-trips only the changed values', () => {
    window.localStorage.clear();
    const state = setSceneValue(setGlobal(defaultTuning(), 'coverSize', 0.8), 'echo-bloom', 'glow', 1.2);
    saveTuning(state);
    expect(JSON.parse(window.localStorage.getItem(TUNING_STORAGE_KEY) ?? '')).toEqual({ coverSize: 0.8, 'echo-bloom': { glow: 1.2 } });
    expect(loadTuning()).toEqual(state);

    saveTuning(defaultTuning());
    expect(window.localStorage.getItem(TUNING_STORAGE_KEY)).toBeNull();
  });

  it('rejects garbage and survives broken storage', () => {
    window.localStorage.setItem(TUNING_STORAGE_KEY, '{nope');
    expect(loadTuning()).toEqual(defaultTuning());
    window.localStorage.setItem(TUNING_STORAGE_KEY, '{"coverSize":"big","liquid":{"glow":999,"x":1}}');
    const loaded = loadTuning();
    expect(loaded.coverSize).toBe(0.7);
    expect(loaded.scenes.liquid.glow).toBe(1);
    const broken = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); }, removeItem: () => { throw new Error('denied'); } };
    expect(loadTuning(broken)).toEqual(defaultTuning());
    expect(() => saveTuning(setGlobal(defaultTuning(), 'coverSize', 0.6), broken)).not.toThrow();
    window.localStorage.clear();
  });
});
