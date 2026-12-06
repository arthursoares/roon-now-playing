// Butterchurn (MilkDrop) wrapper. Butterchurn and the stock preset packs are heavy, so they are only
// ever reached through dynamic import() and land in lazy chunks.
import type { ButterchurnVisualizer } from 'butterchurn';
import type { SceneDefinition } from '../scenes';
import { createWaveformBuffers } from '../waveform';
import { TEXTURE_WIDTH } from '../signalModel';
import { drawCoverPlaceholder, drawLadderLabels, drawVfdLabels, drawVfdText, drawVuFaces } from '../textures';
import { BLEND_MS, loadSlowPresets, PresetCycler, saveSlowPresets } from './presetCycler';
import { renderSize, type EngineOptions, type VisualizerEngine } from './types';

/** Give up cycling after this many presets in a row failed to load. */
const MAX_CONSECUTIVE_FAILURES = 10;

type PresetMap = Record<string, object>;

/** The preset packs are UMD bundles; depending on interop the map sits at `default` or `default.default`. */
export function unwrapPresets(namespace: unknown): PresetMap {
  let value = namespace as { default?: unknown };
  for (let depth = 0; depth < 2 && value.default && typeof value.default === 'object'; depth += 1) {
    value = value.default as { default?: unknown };
  }
  return value as PresetMap;
}

async function loadStockPresets(): Promise<PresetMap> {
  const [base, extra] = await Promise.all([
    import('butterchurn-presets/dist/base.js'),
    import('butterchurn-presets/dist/extra.js'),
  ]);
  return { ...unwrapPresets(base), ...unwrapPresets(extra) };
}

export async function createMilkdropEngine(
  canvas: HTMLCanvasElement,
  scene: SceneDefinition,
  options: EngineOptions,
): Promise<VisualizerEngine> {
  const pool = scene.engine === 'milkdrop-pool';
  const [bundle, stock] = await Promise.all([import('butterchurn'), pool ? loadStockPresets() : Promise.resolve(null)]);
  const butterchurn = (bundle as { default?: typeof bundle.default }).default ?? (bundle as unknown as typeof bundle.default);

  const [width, height] = renderSize(options.width, options.height, options.renderScale);
  canvas.width = width;
  canvas.height = height;
  // Butterchurn draws on an internal WebGL canvas and copies to this one, so no audio context is needed:
  // the waveform is synthesised from helper frames and passed in with render({ audioLevels }).
  // `onlyUseWASM` keeps every preset off Butterchurn's `new Function` path: equations run in its WASM
  // interpreter or the preset is refused, so a preset can never execute arbitrary JavaScript.
  const viz: ButterchurnVisualizer = butterchurn.createVisualizer(null, canvas, {
    width,
    height,
    pixelRatio: 1,
    textureRatio: 1,
    onlyUseWASM: true,
  });
  try {
    return await startEngine(viz, scene, canvas, options, stock);
  } catch (error) {
    // The WebGL context exists from here on; a failed start must not leave it for the caller to find.
    try {
      viz.loseGLContext();
    } catch {
      // Nothing to release (context never created or already lost).
    }
    throw error;
  }
}

async function startEngine(
  viz: ButterchurnVisualizer,
  scene: SceneDefinition,
  canvas: HTMLCanvasElement,
  options: EngineOptions,
  stock: PresetMap | null,
): Promise<VisualizerEngine> {
  const { signal, synth } = options;
  const gl = viz.gl;
  if (!gl) throw new Error('WebGL2 unavailable');
  const images = viz.renderer.image;
  let disposed = false;
  let fontFamily = options.fontFamily;
  let rateLabel = '';
  let trackText = 'NOW PLAYING';
  const wants = (texture: 'vuface' | 'ladderlabels' | 'vfd') => scene.textures?.includes(texture) ?? false;

  // Our own samplers (cover, spectrum, vuface, ladderlabels, vfdtext, vfdlabels) are registered here and never fall
  // back to anything else; stock samplers keep Butterchurn's default lookup.
  function applyImage(name: string, source: HTMLCanvasElement): void {
    const texture = gl!.createTexture();
    if (!texture || disposed) return;
    // Butterchurn's title animation leaves FLIP_Y on; images would load upside down.
    gl!.pixelStorei(gl!.UNPACK_FLIP_Y_WEBGL, false);
    images.bindTexture(texture, source, source.width, source.height);
    const previous = images.samplers[name];
    images.samplers[name] = texture;
    if (previous) gl!.deleteTexture(previous);
  }

  const spectrum = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, spectrum);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, TEXTURE_WIDTH, 2, 0, gl.RGBA, gl.UNSIGNED_BYTE, signal.texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  if (spectrum) images.samplers.spectrum = spectrum;

  function drawFontTextures(): void {
    if (wants('vuface')) applyImage('vuface', drawVuFaces(fontFamily));
    if (wants('ladderlabels')) applyImage('ladderlabels', drawLadderLabels(fontFamily));
    if (wants('vfd')) applyImage('vfdlabels', drawVfdLabels(fontFamily, rateLabel));
  }
  applyImage('cover', drawCoverPlaceholder());
  drawFontTextures();
  if (wants('vfd')) applyImage('vfdtext', drawVfdText(trackText));

  const buffers = createWaveformBuffers();
  const cycler = stock
    ? new PresetCycler(Object.keys(stock), { slow: loadSlowPresets(), persist: (names) => saveSlowPresets(names) })
    : null;
  let failures = 0;

  function loadStock(name: string, blendSeconds: number): void {
    viz.loadPreset(stock![name], blendSeconds).then(
      () => { failures = 0; },
      () => {
        // A preset that does not compile on this GPU is skipped like a slow one.
        failures += 1;
        if (!disposed && cycler && failures < MAX_CONSECUTIVE_FAILURES) loadStock(cycler.skip(performance.now()), 0);
      },
    );
  }

  if (cycler && stock) {
    await viz.loadPreset(stock[cycler.start(performance.now())], 0).catch(() => {
      loadStock(cycler.skip(performance.now()), 0);
    });
  } else {
    await viz.loadPreset(scene.preset!(options.tuning), 0);
  }

  return {
    render(now, fullSpeed) {
      if (disposed) return;
      gl.bindTexture(gl.TEXTURE_2D, spectrum);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, TEXTURE_WIDTH, 2, gl.RGBA, gl.UNSIGNED_BYTE, signal.texture);
      synth.render(now, buffers);
      viz.render({ audioLevels: { timeByteArray: buffers.mono, timeByteArrayL: buffers.left, timeByteArrayR: buffers.right } });
      const next = cycler?.frame(now, fullSpeed);
      if (next) loadStock(next, BLEND_MS / 1000);
    },
    resize(cssWidth, cssHeight) {
      const [w, h] = renderSize(cssWidth, cssHeight, options.renderScale);
      if (w === canvas.width && h === canvas.height) return;
      canvas.width = w;
      canvas.height = h;
      viz.setRendererSize(w, h);
    },
    setPreset(preset) {
      // The stock pool cycles by itself; only a single scene's preset is swapped in place.
      if (disposed || cycler) return;
      viz.loadPreset(preset, 0).catch(() => {
        // A preset that fails to compile keeps the previous one on screen.
      });
    },
    setCover(cover) {
      applyImage('cover', cover ?? drawCoverPlaceholder());
    },
    setTrackText(text) {
      trackText = text;
      if (wants('vfd')) applyImage('vfdtext', drawVfdText(text));
    },
    setSampleRate(label) {
      if (label === rateLabel) return;
      rateLabel = label;
      if (wants('vfd')) applyImage('vfdlabels', drawVfdLabels(fontFamily, rateLabel));
    },
    setFontFamily(family) {
      if (family === fontFamily) return;
      fontFamily = family;
      drawFontTextures();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      try {
        viz.loseGLContext();
      } catch {
        // The context may already be lost.
      }
    },
  };
}
