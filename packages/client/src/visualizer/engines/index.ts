import type { SceneDefinition } from '../scenes';
import type { EngineOptions, VisualizerEngine } from './types';

export type { EngineOptions, VisualizerEngine } from './types';
export { DEFAULT_RENDER_SCALE } from './types';

/**
 * Creates the engine for a scene on a fresh canvas (a canvas cannot switch between 2D and WebGL
 * contexts, so each engine gets its own). Rejects when WebGL2 is unavailable or setup fails; the
 * heavy engine modules are imported lazily.
 */
export async function createEngine(
  scene: SceneDefinition,
  canvas: HTMLCanvasElement,
  options: EngineOptions,
): Promise<VisualizerEngine> {
  if (typeof WebGL2RenderingContext === 'undefined') throw new Error('WebGL2 unavailable');
  if (scene.engine === 'terrain') {
    const { createTerrainEngine } = await import('./terrain');
    return createTerrainEngine(canvas, options);
  }
  const { createMilkdropEngine } = await import('./milkdrop');
  return createMilkdropEngine(canvas, scene, options);
}
