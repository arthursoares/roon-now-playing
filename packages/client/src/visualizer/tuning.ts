// Hand-tuning of the Cover scenes. Every parameter's `default` is exactly the value the scene shipped with, so
// nothing changes unless a value is tuned. Tuned values only apply with `?tune=1` (see VisualizerLayout).

export interface TuningParam {
  key: string;
  label: string;
  min: number;
  max: number;
  step: number;
  default: number;
}

export const TUNING_STORAGE_KEY = 'roon-screen-cover:visualizer-tuning';

/** Cover geometry shared by every scene that draws the album cover (shader constants and overlay CSS). */
export const DEFAULT_COVER_SIZE = 0.7;
export const DEFAULT_COVER_OFFSET = -0.06;

export const GLOBAL_PARAMS: readonly TuningParam[] = [
  { key: 'coverSize', label: 'Cover size', min: 0.5, max: 0.85, step: 0.01, default: DEFAULT_COVER_SIZE },
  { key: 'coverOffset', label: 'Cover vertical offset', min: -0.2, max: 0.1, step: 0.01, default: DEFAULT_COVER_OFFSET },
];

export const TUNABLE_SCENES = ['echo-bloom', 'kaleidoscope', 'liquid'] as const;
export type TunableScene = (typeof TUNABLE_SCENES)[number];

export const SCENE_PARAMS: Record<TunableScene, readonly TuningParam[]> = {
  'echo-bloom': [
    { key: 'zoom', label: 'Zoom per frame', min: 1, max: 1.03, step: 0.001, default: 1.011 },
    { key: 'bassZoom', label: 'Bass zoom amount', min: 0, max: 0.02, step: 0.001, default: 0.006 },
    { key: 'sway', label: 'Rotation sway', min: 0, max: 0.01, step: 0.0005, default: 0.002 },
    { key: 'rimWidth', label: 'Rim width', min: 0.04, max: 0.3, step: 0.01, default: 0.14 },
    { key: 'rimGlow', label: 'Rim glow strength', min: 0, max: 0.3, step: 0.005, default: 0.07 },
    { key: 'rimBassBoost', label: 'Bass rim boost', min: 0, max: 0.3, step: 0.005, default: 0.06 },
    { key: 'trailDecay', label: 'Trail decay', min: 0.85, max: 0.99, step: 0.005, default: 0.955 },
    { key: 'glow', label: 'Glow amount', min: 0, max: 2, step: 0.05, default: 0.7 },
    { key: 'waveOpacity', label: 'Waveform opacity', min: 0, max: 1, step: 0.05, default: 0.3 },
  ],
  kaleidoscope: [
    { key: 'segments', label: 'Segments', min: 2, max: 16, step: 1, default: 8 },
    { key: 'spin', label: 'Rotation speed', min: -0.1, max: 0.1, step: 0.002, default: 0.012 },
    { key: 'drift', label: 'Drift speed', min: 0, max: 0.05, step: 0.001, default: 0.006 },
    { key: 'aperture', label: 'Aperture', min: 0.4, max: 1.4, step: 0.01, default: 0.85 },
    { key: 'feedbackZoom', label: 'Feedback zoom', min: 0.99, max: 1.02, step: 0.001, default: 1.004 },
    { key: 'echoMix', label: 'Echo mix', min: 0, max: 0.9, step: 0.05, default: 0.3 },
    { key: 'saturation', label: 'Saturation', min: 0, max: 2.5, step: 0.05, default: 1.3 },
    { key: 'brightness', label: 'Brightness', min: 0.4, max: 1.6, step: 0.02, default: 0.88 },
    { key: 'dim', label: 'Background dim', min: 0.1, max: 1.2, step: 0.05, default: 0.6 },
    { key: 'vignette', label: 'Vignette reach', min: 0.5, max: 2, step: 0.05, default: 1.25 },
  ],
  liquid: [
    { key: 'flowAmplitude', label: 'Flow amplitude', min: 0, max: 0.012, step: 0.0005, default: 0.0035 },
    { key: 'flowSpeed', label: 'Flow speed', min: 0, max: 3, step: 0.1, default: 1 },
    { key: 'bassFlow', label: 'Bass flow boost', min: 0, max: 2, step: 0.1, default: 0.6 },
    { key: 'swirl', label: 'Swirl', min: 0, max: 0.015, step: 0.0005, default: 0.003 },
    { key: 'inkRate', label: 'Ink rate', min: 0, max: 0.03, step: 0.001, default: 0.006 },
    { key: 'inkBassBoost', label: 'Bass ink boost', min: 0, max: 0.02, step: 0.001, default: 0.004 },
    { key: 'decay', label: 'Decay', min: 0.97, max: 1, step: 0.001, default: 0.998 },
    { key: 'glow', label: 'Glow', min: 0, max: 1, step: 0.02, default: 0.12 },
    { key: 'colour', label: 'Colour weight', min: 0.3, max: 2, step: 0.02, default: 0.92 },
    { key: 'dim', label: 'Background dim', min: 0.1, max: 1.5, step: 0.05, default: 0.6 },
  ],
};

export function isTunableScene(scene: unknown): scene is TunableScene {
  return TUNABLE_SCENES.some((id) => id === scene);
}

export function sceneParams(scene: string): readonly TuningParam[] {
  return isTunableScene(scene) ? SCENE_PARAMS[scene] : [];
}

/** What a preset builder needs: the shared cover geometry plus its own parameter values. */
export interface PresetTuning {
  coverSize: number;
  coverOffset: number;
  params: Readonly<Record<string, number>>;
}

export const DEFAULT_PRESET_TUNING: PresetTuning = {
  coverSize: DEFAULT_COVER_SIZE,
  coverOffset: DEFAULT_COVER_OFFSET,
  params: {},
};

const round6 = (value: number) => Number(value.toFixed(6));

function clamp(param: TuningParam, value: number): number {
  return Math.min(param.max, Math.max(param.min, value));
}

/** Clamps, snaps to the slider step and returns the exact default when the value sits on it. */
export function normalizeValue(param: TuningParam, value: number): number {
  const snapped = round6(param.min + Math.round((clamp(param, value) - param.min) / param.step) * param.step);
  const value2 = clamp(param, snapped);
  return Math.abs(value2 - param.default) < param.step / 2 ? param.default : value2;
}

/** Defaults overlaid with the given overrides (unknown keys dropped, values clamped). */
export function resolveParams(params: readonly TuningParam[], overrides: Readonly<Record<string, number>> = {}): Record<string, number> {
  const out: Record<string, number> = {};
  for (const param of params) {
    const value = overrides[param.key];
    out[param.key] = typeof value === 'number' && Number.isFinite(value) ? clamp(param, value) : param.default;
  }
  return out;
}

export interface TuningState {
  coverSize: number;
  coverOffset: number;
  scenes: Record<TunableScene, Record<string, number>>;
}

export function defaultTuning(): TuningState {
  return {
    coverSize: DEFAULT_COVER_SIZE,
    coverOffset: DEFAULT_COVER_OFFSET,
    scenes: {
      'echo-bloom': resolveParams(SCENE_PARAMS['echo-bloom']),
      kaleidoscope: resolveParams(SCENE_PARAMS.kaleidoscope),
      liquid: resolveParams(SCENE_PARAMS.liquid),
    },
  };
}

/** Builds a state from untrusted data: unknown keys and non-numbers are ignored, numbers are clamped. */
export function parseTuning(raw: unknown): TuningState {
  const state = defaultTuning();
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return state;
  const source = raw as Record<string, unknown>;
  for (const param of GLOBAL_PARAMS) {
    const value = source[param.key];
    if (typeof value === 'number' && Number.isFinite(value)) state[param.key as 'coverSize' | 'coverOffset'] = round6(clamp(param, value));
  }
  for (const scene of TUNABLE_SCENES) {
    const values = source[scene];
    if (typeof values !== 'object' || values === null || Array.isArray(values)) continue;
    const overrides: Record<string, number> = {};
    for (const [key, value] of Object.entries(values)) {
      if (typeof value === 'number') overrides[key] = round6(value);
    }
    state.scenes[scene] = resolveParams(SCENE_PARAMS[scene], overrides);
  }
  return state;
}

/** Only the values that differ from their defaults, in the shape `parseTuning` reads back. */
export function changedValues(state: TuningState): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const param of GLOBAL_PARAMS) {
    const value = state[param.key as 'coverSize' | 'coverOffset'];
    if (value !== param.default) out[param.key] = value;
  }
  for (const scene of TUNABLE_SCENES) {
    const changed: Record<string, number> = {};
    for (const param of SCENE_PARAMS[scene]) {
      const value = state.scenes[scene][param.key];
      if (value !== param.default) changed[param.key] = value;
    }
    if (Object.keys(changed).length) out[scene] = changed;
  }
  return out;
}

export function setGlobal(state: TuningState, key: 'coverSize' | 'coverOffset', value: number): TuningState {
  const param = GLOBAL_PARAMS.find((candidate) => candidate.key === key);
  if (!param) return state;
  return { ...state, [key]: normalizeValue(param, value) };
}

export function setSceneValue(state: TuningState, scene: TunableScene, key: string, value: number): TuningState {
  const param = SCENE_PARAMS[scene].find((candidate) => candidate.key === key);
  if (!param) return state;
  return { ...state, scenes: { ...state.scenes, [scene]: { ...state.scenes[scene], [key]: normalizeValue(param, value) } } };
}

export function resetScene(state: TuningState, scene: TunableScene): TuningState {
  return { ...state, scenes: { ...state.scenes, [scene]: resolveParams(SCENE_PARAMS[scene]) } };
}

export function presetTuningFor(state: TuningState, scene: string): PresetTuning {
  return {
    coverSize: state.coverSize,
    coverOffset: state.coverOffset,
    params: isTunableScene(scene) ? state.scenes[scene] : {},
  };
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function defaultStorage(): StorageLike | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function loadTuning(storage: Pick<Storage, 'getItem'> | null = defaultStorage()): TuningState {
  try {
    const text = storage?.getItem(TUNING_STORAGE_KEY);
    return parseTuning(text ? JSON.parse(text) : null);
  } catch {
    return defaultTuning();
  }
}

/** Persists only changed values; a fully default state clears the entry. */
export function saveTuning(state: TuningState, storage: StorageLike | null = defaultStorage()): void {
  try {
    const changed = changedValues(state);
    if (Object.keys(changed).length) storage?.setItem(TUNING_STORAGE_KEY, JSON.stringify(changed));
    else storage?.removeItem(TUNING_STORAGE_KEY);
  } catch {
    // Private mode or a full quota: the tuning simply is not remembered.
  }
}
