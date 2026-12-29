import { createApp, defineComponent, h, nextTick, provide, ref, shallowRef, type App } from 'vue';
import type { AudioSignalFrame, Track, VisualizerScene, VisualizerRenderScale } from '@roon-screen-cover/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AUDIO_SIGNAL_CONTEXT } from '../components/audioSignal';
import VisualizerLayout from './VisualizerLayout.vue';
import { createEngine, type VisualizerEngine } from './engines';
import { SignalModel } from './signalModel';

vi.mock('./engines', () => ({ createEngine: vi.fn() }));

const track: Track = {
  title: '15 Step',
  artist: 'Radiohead',
  album: 'In Rainbows',
  duration_seconds: 237,
  artwork_key: 'in-rainbows',
};

const liveFrame: AudioSignalFrame = {
  sample_rate: 44_100,
  format: 'S32_LE',
  dac: { name: 'Topping D10s', bit_depth: 32 },
  peak_dbfs: [-2, -3],
  rms_dbfs: [-18, -19],
  spectrum_dbfs: Array.from({ length: 24 }, (_, index) => -20 - index),
};

type FakeEngine = { [K in keyof VisualizerEngine]: ReturnType<typeof vi.fn> };

function fakeEngine(): FakeEngine {
  return {
    render: vi.fn(),
    resize: vi.fn(),
    setCover: vi.fn(),
    setTrackText: vi.fn(),
    setSampleRate: vi.fn(),
    setFontFamily: vi.fn(),
    setPreset: vi.fn(),
    dispose: vi.fn(),
  };
}

type FakeImageInstance = { src: string; onload: (() => void) | null; onerror: (() => void) | null };

/** Replaces `Image` so tests decide when (and whether) each artwork load finishes. */
function installFakeImages(): FakeImageInstance[] {
  const images: FakeImageInstance[] = [];
  class FakeImage {
    src = '';
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    width = 600;
    height = 600;
    constructor() { images.push(this); }
  }
  vi.stubGlobal('Image', FakeImage);
  const drawing = { drawImage: vi.fn(), getImageData: () => ({ data: new Uint8ClampedArray(48 * 48 * 4) }) };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(drawing as unknown as CanvasRenderingContext2D);
  return images;
}

const settle = async () => {
  for (let i = 0; i < 6; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await nextTick();
  }
};

describe('VisualizerLayout', () => {
  let app: App<Element> | null;
  let host: HTMLDivElement;
  let engines: FakeEngine[];
  let frames: Map<number, FrameRequestCallback>;
  let nextFrame: number;
  let clock: number;
  let cancelFrame: ReturnType<typeof vi.fn>;
  const createEngineMock = vi.mocked(createEngine);

  /** Runs the queued animation frame callbacks once, advancing the clock. */
  function tick(ms = 16) {
    clock += ms;
    const queued = [...frames.entries()];
    frames.clear();
    for (const [, callback] of queued) callback(clock);
  }

  beforeEach(() => {
    app = null;
    host = document.createElement('div');
    document.body.append(host);
    engines = [];
    frames = new Map();
    nextFrame = 0;
    clock = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => clock);
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      nextFrame += 1;
      frames.set(nextFrame, callback);
      return nextFrame;
    });
    cancelFrame = vi.fn((id: number) => { frames.delete(id); });
    vi.stubGlobal('cancelAnimationFrame', cancelFrame);
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    createEngineMock.mockReset();
    createEngineMock.mockImplementation(async () => {
      const engine = fakeEngine();
      engines.push(engine);
      return engine as unknown as VisualizerEngine;
    });
  });

  afterEach(() => {
    app?.unmount();
    host.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function mount(options: {
    scene?: VisualizerScene | null;
    renderScale?: VisualizerRenderScale | null;
    playing?: boolean;
    signal?: AudioSignalFrame | null;
    currentTrack?: Track | null;
    artworkUrl?: string | null;
    onArtworkError?: () => void;
  } = {}) {
    const scene = ref<VisualizerScene | null>(options.scene === undefined ? 'echo-bloom' : options.scene);
    const renderScale = ref(options.renderScale);
    const playing = ref(options.playing ?? true);
    const signal = shallowRef<AudioSignalFrame | null>(options.signal ?? null);
    const artworkUrl = ref<string | null>(options.artworkUrl === undefined ? '/api/artwork/in-rainbows' : options.artworkUrl);
    app = createApp(defineComponent({
      setup() {
        provide(AUDIO_SIGNAL_CONTEXT, { mode: ref(null), signal });
        return () => h(VisualizerLayout, {
          scene: scene.value,
          renderScale: renderScale.value,
          track: options.currentTrack === undefined ? track : options.currentTrack,
          state: playing.value ? 'playing' : 'paused',
          isPlaying: playing.value,
          playback: { percent: ref(25), elapsed: ref('0:59'), duration: ref('3:57') },
          artworkUrl: artworkUrl.value,
          onArtworkError: options.onArtworkError,
          zoneName: 'HiFi',
          background: 'black',
        });
      },
    }));
    app.mount(host);
    return { scene, renderScale, playing, signal, artworkUrl };
  }

  it('renders the layout root with a canvas and starts the engine for the scene', async () => {
    mount({ scene: 'liquid' });
    await settle();

    expect(host.querySelector('section.visualizer-layout')).not.toBeNull();
    expect(host.querySelector('canvas.visualizer-canvas')).not.toBeNull();
    expect(createEngineMock).toHaveBeenCalledTimes(1);
    const [scene, canvas, options] = createEngineMock.mock.calls[0];
    expect(scene.id).toBe('liquid');
    expect(canvas).toBe(host.querySelector('canvas.visualizer-canvas'));
    expect(options.renderScale).toBe(0.5);
    expect(engines[0].setCover).toHaveBeenCalledWith(null);

    tick();
    expect(engines[0].render).toHaveBeenCalledTimes(1);
  });

  it('falls back to the default scene for unknown ids', async () => {
    mount({ scene: null });
    await settle();
    expect(createEngineMock.mock.calls[0][0].id).toBe('echo-bloom');
  });

  it('restarts its engine with the selected render scale and returns to the default on reset', async () => {
    const { renderScale } = mount({ renderScale: 0.75 });
    await settle();
    expect(createEngineMock.mock.calls[0][2].renderScale).toBe(0.75);

    renderScale.value = 1;
    await settle();
    expect(engines[0].dispose).toHaveBeenCalledOnce();
    expect(createEngineMock.mock.calls[1][2].renderScale).toBe(1);

    renderScale.value = null;
    await settle();
    expect(engines[1].dispose).toHaveBeenCalledOnce();
    expect(createEngineMock.mock.calls[2][2].renderScale).toBe(0.5);
  });

  it('shows title, artist and progress under the cover for "under" scenes', async () => {
    mount({ scene: 'echo-bloom' });
    await settle();

    expect(host.querySelector('.visualizer-under .visualizer-title')?.textContent).toBe('15 Step');
    expect(host.querySelector('.visualizer-under .visualizer-artist')?.textContent).toBe('Radiohead');
    expect(host.querySelector('.visualizer-under .progress-bar-container')).not.toBeNull();
    expect(host.querySelector('.instrument-strip')).toBeNull();
  });

  it('renders the now-playing strip for "strip" scenes', async () => {
    mount({ scene: 'horizon', signal: liveFrame });
    await settle();

    expect(host.querySelector('.instrument-strip')).not.toBeNull();
    expect(host.querySelector('.instrument-strip')?.textContent).toContain('15 Step');
    expect(host.querySelector('.instrument-strip')?.textContent).toContain('Topping D10s · 44.1 kHz · 32-bit PCM');
    expect(host.querySelector('.visualizer-under')).toBeNull();
  });

  it('draws no overlay for scenes that show their own information', async () => {
    mount({ scene: 'vfd' });
    await settle();

    expect(host.querySelector('.visualizer-under')).toBeNull();
    expect(host.querySelector('.instrument-strip')).toBeNull();
    expect(engines[0].setTrackText).toHaveBeenCalledWith('Radiohead - 15 Step');
  });

  it('shows the artwork fallback with the strip when the engine cannot start', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    createEngineMock.mockRejectedValue(new Error('WebGL2 unavailable'));
    mount({ scene: 'aurora' });
    await settle();

    expect(host.querySelector('.visualizer-layout')).not.toBeNull();
    expect(host.querySelector('.visualizer-canvas')).toBeNull();
    expect(host.querySelector('.visualizer-fallback .stage-artwork')).not.toBeNull();
    expect(host.querySelector('.fallback-status')?.textContent).toBe('Waiting for live audio');
    expect(host.querySelector('.instrument-strip')?.textContent).toContain('15 Step');
    expect(host.querySelector('.visualizer-under')).toBeNull();
    expect(error).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });

  it('falls back when the engine fails while rendering', async () => {
    mount({ scene: 'horizon' });
    await settle();
    engines[0].render.mockImplementation(() => { throw new Error('context lost'); });

    tick();
    await settle();

    expect(engines[0].dispose).toHaveBeenCalledTimes(1);
    expect(host.querySelector('.visualizer-fallback')).not.toBeNull();
    expect(frames.size).toBe(0);
  });

  it('switches scene without remounting the layout', async () => {
    const { scene } = mount({ scene: 'echo-bloom' });
    await settle();
    const root = host.querySelector('.visualizer-layout');
    const firstCanvas = host.querySelector('.visualizer-canvas');

    scene.value = 'terrain';
    await settle();

    expect(host.querySelector('.visualizer-layout')).toBe(root);
    expect(engines[0].dispose).toHaveBeenCalledTimes(1);
    expect(createEngineMock).toHaveBeenCalledTimes(2);
    expect(createEngineMock.mock.calls[1][0].id).toBe('terrain');
    expect(createEngineMock.mock.calls[1][2].renderScale).toBe(0.75);
    const secondCanvas = host.querySelector('.visualizer-canvas');
    expect(secondCanvas).not.toBeNull();
    expect(secondCanvas).not.toBe(firstCanvas);
    expect(createEngineMock.mock.calls[1][1]).toBe(secondCanvas);
    expect(host.querySelector('.instrument-strip')).not.toBeNull();
    expect(host.querySelector('.visualizer-under')).toBeNull();
    expect(frames.size).toBe(1);
  });

  it('disposes an engine that finishes starting after a scene change or unmount', async () => {
    let resolveFirst!: (engine: VisualizerEngine) => void;
    createEngineMock.mockImplementationOnce(() => new Promise<VisualizerEngine>((resolve) => { resolveFirst = resolve; }));
    const { scene } = mount({ scene: 'echo-bloom' });
    await settle();

    scene.value = 'liquid';
    await settle();
    const stale = fakeEngine();
    resolveFirst(stale as unknown as VisualizerEngine);
    await settle();

    expect(stale.dispose).toHaveBeenCalledTimes(1);
    expect(stale.render).not.toHaveBeenCalled();
    expect(engines).toHaveLength(1);

    let resolveLate!: (engine: VisualizerEngine) => void;
    createEngineMock.mockImplementationOnce(() => new Promise<VisualizerEngine>((resolve) => { resolveLate = resolve; }));
    scene.value = 'halo';
    await settle();
    app?.unmount();
    app = null;
    const late = fakeEngine();
    resolveLate(late as unknown as VisualizerEngine);
    await settle();
    expect(late.dispose).toHaveBeenCalledTimes(1);
    expect(frames.size).toBe(0);
  });

  it('cancels the loop and disposes the engine on unmount', async () => {
    mount({ scene: 'horizon' });
    await settle();
    expect(frames.size).toBe(1);

    app?.unmount();
    app = null;

    expect(engines[0].dispose).toHaveBeenCalledTimes(1);
    expect(cancelFrame).toHaveBeenCalled();
    expect(frames.size).toBe(0);
  });

  it('throttles to idle rates without a live signal and runs flat out with one', async () => {
    const { playing, signal } = mount({ scene: 'horizon' });
    await settle();

    for (let i = 0; i < 20; i += 1) tick(16);
    expect(engines[0].render.mock.calls.length).toBeLessThanOrEqual(5);
    expect(engines[0].render.mock.calls.every(([, fullSpeed]) => fullSpeed === false)).toBe(true);

    engines[0].render.mockClear();
    signal.value = liveFrame;
    await nextTick();
    for (let i = 0; i < 10; i += 1) {
      tick(16);
      signal.value = { ...liveFrame };
    }
    expect(engines[0].render).toHaveBeenCalledTimes(10);
    expect(engines[0].render.mock.calls.every(([, fullSpeed]) => fullSpeed === true)).toBe(true);

    playing.value = false;
    await nextTick();
    engines[0].render.mockClear();
    for (let i = 0; i < 10; i += 1) tick(16);
    expect(engines[0].render.mock.calls.length).toBeLessThanOrEqual(3);
  });

  it('stops rendering while the page is hidden and resumes when visible', async () => {
    let hidden = false;
    vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
    mount({ scene: 'horizon' });
    await settle();
    expect(frames.size).toBe(1);

    hidden = true;
    document.dispatchEvent(new Event('visibilitychange'));
    expect(frames.size).toBe(0);

    hidden = false;
    document.dispatchEvent(new Event('visibilitychange'));
    expect(frames.size).toBe(1);
  });

  it('forwards the sample rate and track text to the engine', async () => {
    const { signal } = mount({ scene: 'vfd' });
    await settle();
    signal.value = liveFrame;
    await nextTick();
    expect(engines[0].setSampleRate).toHaveBeenLastCalledWith('44.1 kHz');
  });

  it('ignores artwork results for a track that is no longer current', async () => {
    const images: Array<{ src: string; onload: (() => void) | null; onerror: (() => void) | null }> = [];
    class FakeImage {
      src = '';
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      width = 600;
      height = 600;
      constructor() { images.push(this); }
    }
    vi.stubGlobal('Image', FakeImage);
    const drawing = { drawImage: vi.fn(), getImageData: () => ({ data: new Uint8ClampedArray(48 * 48 * 4) }) };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(drawing as unknown as CanvasRenderingContext2D);

    const { artworkUrl } = mount({ scene: 'echo-bloom', artworkUrl: '/api/artwork/first' });
    await settle();
    artworkUrl.value = '/api/artwork/second';
    await settle();
    expect(images.map((image) => image.src)).toEqual(['/api/artwork/first', '/api/artwork/second']);

    images[1].onload?.(); // the current artwork arrives first
    await settle();
    images[0].onload?.(); // the stale one arrives late and must be dropped
    await settle();

    const covers = engines[0].setCover.mock.calls.map(([cover]) => cover).filter(Boolean);
    expect(covers).toHaveLength(1);
    expect(drawing.drawImage).toHaveBeenCalledTimes(2); // one cover draw + one palette thumbnail

    artworkUrl.value = null;
    await settle();
    expect(engines[0].setCover).toHaveBeenLastCalledWith(null);
  });
  it('throttles and stops counting frames as live once the stream stalls', async () => {
    const { signal } = mount({ scene: 'horizon' });
    await settle();
    signal.value = liveFrame; // the last frame; nothing follows it
    await nextTick();
    const lastFrameAt = clock;

    for (let i = 0; i < 100; i += 1) tick(16); // 1.6 s without a new frame

    const calls = engines[0].render.mock.calls as Array<[number, boolean]>;
    const fresh = calls.filter(([now]) => now - lastFrameAt < 1000);
    const stalled = calls.filter(([now]) => now - lastFrameAt >= 1000);
    expect(fresh.length).toBeGreaterThan(40);
    expect(fresh.every(([, fullSpeed]) => fullSpeed)).toBe(true);
    expect(stalled.length).toBeGreaterThan(0);
    expect(stalled.length).toBeLessThanOrEqual(8); // idle rate, not 60 fps
    expect(stalled.every(([, fullSpeed]) => !fullSpeed)).toBe(true);
  });

  it('drops the previous cover and palette as soon as the artwork changes', async () => {
    const images = installFakeImages();
    const setPalette = vi.spyOn(SignalModel.prototype, 'setPalette');
    const { artworkUrl } = mount({ scene: 'echo-bloom', artworkUrl: '/api/artwork/first' });
    await settle();

    images[0].onload?.();
    await settle();
    const firstCover = engines[0].setCover.mock.calls.map(([cover]) => cover).filter(Boolean);
    expect(firstCover).toHaveLength(1);
    expect(setPalette).toHaveBeenLastCalledWith(expect.any(Array));
    expect(setPalette.mock.lastCall?.[0]).toHaveLength(24);

    artworkUrl.value = '/api/artwork/second'; // still loading
    await settle();
    expect(engines[0].setCover).toHaveBeenLastCalledWith(null);
    expect(setPalette).toHaveBeenLastCalledWith([]);

    images[1].onload?.();
    await settle();
    expect(engines[0].setCover.mock.lastCall?.[0]).toBeInstanceOf(HTMLCanvasElement);
  });

  it('stays on the neutral cover when the next artwork fails to load', async () => {
    const images = installFakeImages();
    const onArtworkError = vi.fn();
    const { artworkUrl, scene } = mount({ scene: 'echo-bloom', artworkUrl: '/api/artwork/first', onArtworkError });
    await settle();
    images[0].onload?.();
    await settle();

    artworkUrl.value = '/api/artwork/broken';
    await settle();
    images[1].onerror?.();
    await settle();
    expect(engines[0].setCover).toHaveBeenLastCalledWith(null);
    expect(onArtworkError).toHaveBeenCalledTimes(1); // the parent retries it

    // A scene change starts a new engine: it must not inherit the old album either.
    scene.value = 'liquid';
    await settle();
    expect(engines).toHaveLength(2);
    expect(engines[1].setCover).toHaveBeenCalledWith(null);
    expect(engines[1].setCover.mock.calls.every(([cover]) => cover === null)).toBe(true);
  });
});
