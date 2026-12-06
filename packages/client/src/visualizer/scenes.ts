import { DEFAULT_VISUALIZER_SCENE, isVisualizerScene, type VisualizerScene } from '@roon-screen-cover/shared';
import { aurora, echoBloom, halo, kaleidoscope, ledLadder, liquid } from './presets/cover';
import { analogVu, horizon, vfd, vfdAmber } from './presets/instruments';
import type { ButterchurnPreset } from './presets/shared';
import type { PresetTuning } from './tuning';

/** Canvas-drawn textures a scene samples; the engine draws only what the active scene needs. */
export type SceneTexture = 'vuface' | 'ladderlabels' | 'vfd';

export interface SceneDefinition {
  id: VisualizerScene;
  name: string;
  /** What the scene mainly visualises. */
  family: 'cover' | 'spectrum' | 'vu' | 'milkdrop';
  /** `milkdrop` = one Butterchurn scene, `milkdrop-pool` = the stock preset pack cycling, `terrain` = native WebGL2. */
  engine: 'milkdrop' | 'terrain' | 'milkdrop-pool';
  /**
   * `under`: title, artist and progress centred below the shared cover.
   * `strip`: the shared now-playing strip along the bottom. `none`: the scene draws its own information.
   */
  overlay: 'under' | 'strip' | 'none';
  textures?: readonly SceneTexture[];
  preset?: (tuning?: PresetTuning) => ButterchurnPreset;
}

const SCENES: Record<VisualizerScene, SceneDefinition> = {
  'echo-bloom': { id: 'echo-bloom', name: 'Echo Bloom', family: 'cover', engine: 'milkdrop', overlay: 'under', preset: echoBloom },
  kaleidoscope: { id: 'kaleidoscope', name: 'Kaleidoscope', family: 'cover', engine: 'milkdrop', overlay: 'under', preset: kaleidoscope },
  liquid: { id: 'liquid', name: 'Liquid', family: 'cover', engine: 'milkdrop', overlay: 'under', preset: liquid },
  horizon: { id: 'horizon', name: 'Horizon', family: 'spectrum', engine: 'milkdrop', overlay: 'strip', preset: horizon },
  'analog-vu': { id: 'analog-vu', name: 'Twin Analog', family: 'vu', engine: 'milkdrop', overlay: 'strip', textures: ['vuface'], preset: analogVu },
  halo: { id: 'halo', name: 'Halo', family: 'vu', engine: 'milkdrop', overlay: 'under', preset: halo },
  'led-ladder': { id: 'led-ladder', name: 'LED Ladder', family: 'vu', engine: 'milkdrop', overlay: 'under', textures: ['ladderlabels'], preset: ledLadder },
  aurora: { id: 'aurora', name: 'Aurora', family: 'vu', engine: 'milkdrop', overlay: 'under', preset: aurora },
  vfd: { id: 'vfd', name: 'VFD', family: 'spectrum', engine: 'milkdrop', overlay: 'none', textures: ['vfd'], preset: vfd },
  'vfd-amber': { id: 'vfd-amber', name: 'VFD Amber', family: 'spectrum', engine: 'milkdrop', overlay: 'none', textures: ['vfd'], preset: vfdAmber },
  terrain: { id: 'terrain', name: 'Terrain', family: 'spectrum', engine: 'terrain', overlay: 'strip' },
  milkdrop: { id: 'milkdrop', name: 'MilkDrop', family: 'milkdrop', engine: 'milkdrop-pool', overlay: 'strip' },
};

/** Unknown or missing ids resolve to the default scene. */
export function resolveScene(scene: string | null | undefined): SceneDefinition {
  return SCENES[isVisualizerScene(scene) ? scene : DEFAULT_VISUALIZER_SCENE];
}

export function allScenes(): SceneDefinition[] {
  return Object.values(SCENES);
}
