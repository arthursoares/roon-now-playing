import { DEFAULT_VISUALIZER_SCENE, VISUALIZER_SCENES } from '@roon-screen-cover/shared';
import { describe, expect, it } from 'vitest';
import { allScenes, resolveScene, type SceneTexture } from './scenes';
import { header, type ButterchurnPreset } from './presets/shared';

const OWN_SAMPLERS = ['cover', 'spectrum', 'vuface', 'vfdtext', 'vfdlabels', 'ladderlabels'] as const;
const SAMPLER_TEXTURE: Partial<Record<(typeof OWN_SAMPLERS)[number], SceneTexture>> = {
  vuface: 'vuface',
  ladderlabels: 'ladderlabels',
  vfdtext: 'vfd',
  vfdlabels: 'vfd',
};

describe('scene registry', () => {
  it('has exactly the shared scene ids', () => {
    expect(allScenes().map((scene) => scene.id).sort()).toEqual([...VISUALIZER_SCENES].sort());
  });

  it('gives every scene a name, engine and overlay', () => {
    for (const scene of allScenes()) {
      expect(scene.name).not.toBe('');
      expect(['milkdrop', 'terrain', 'milkdrop-pool']).toContain(scene.engine);
      expect(['under', 'strip', 'none']).toContain(scene.overlay);
    }
  });

  it('maps overlays as designed', () => {
    const overlay = (id: string) => resolveScene(id).overlay;
    for (const id of ['echo-bloom', 'kaleidoscope', 'liquid', 'halo', 'led-ladder', 'aurora']) expect(overlay(id)).toBe('under');
    for (const id of ['horizon', 'analog-vu', 'terrain', 'milkdrop']) expect(overlay(id)).toBe('strip');
    for (const id of ['vfd', 'vfd-amber']) expect(overlay(id)).toBe('none');
  });

  it('falls back to the default scene for unknown or missing ids', () => {
    expect(resolveScene(null).id).toBe(DEFAULT_VISUALIZER_SCENE);
    expect(resolveScene('nope').id).toBe(DEFAULT_VISUALIZER_SCENE);
    expect(resolveScene('vfd').id).toBe('vfd');
  });

  it('only native and pool scenes lack a preset', () => {
    for (const scene of allScenes()) {
      expect(typeof scene.preset === 'function').toBe(scene.engine === 'milkdrop');
    }
  });
});

describe('scene presets', () => {
  const presets = allScenes().filter((scene) => scene.preset).map((scene) => [scene.id, scene.preset!()] as const);

  it.each(presets)('%s declares every own sampler its shaders use', (_id, preset: ButterchurnPreset) => {
    for (const source of [preset.warp, preset.comp]) {
      for (const name of OWN_SAMPLERS) {
        if (!source.includes(`sampler_${name}`)) continue;
        expect(source, `sampler_${name} must be declared`).toMatch(new RegExp(`uniform sampler2D sampler_${name};`));
      }
    }
  });

  it.each(allScenes().filter((scene) => scene.preset).map((scene) => [scene.id, scene] as const))(
    '%s lists the canvas textures its shaders sample',
    (_id, scene) => {
      const preset = scene.preset!();
      const source = `${preset.warp}\n${preset.comp}`;
      const used = new Set<SceneTexture>();
      for (const name of OWN_SAMPLERS) {
        const texture = SAMPLER_TEXTURE[name];
        if (texture && new RegExp(`texture(?:Size|Fetch)?\\(sampler_${name}\\b`).test(source)) used.add(texture);
      }
      expect([...used].sort()).toEqual([...(scene.textures ?? [])].sort());
    },
  );

  it.each(presets)('%s carries compiled equations so it loads with onlyUseWASM', (_id, preset: ButterchurnPreset) => {
    // Butterchurn takes the WASM path only for presets with an own `init_eqs_eel`; anything else would need its JS path.
    expect(Object.prototype.hasOwnProperty.call(preset, 'init_eqs_eel')).toBe(true);
    expect(preset).not.toHaveProperty('useJS');
  });

  it('shares the cover geometry the CSS overlay assumes', () => {
    expect(header).toContain('const vec2 COVER_OFFSET = vec2(0.0, -0.06);');
    expect(header).toContain('const float COVER_SIZE = 0.7;');
  });
});
