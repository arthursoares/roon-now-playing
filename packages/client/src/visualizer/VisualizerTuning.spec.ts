import { createApp, defineComponent, h, nextTick, provide, ref, shallowRef, type App } from 'vue';
import type { AudioSignalFrame, Track, VisualizerScene } from '@roon-screen-cover/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AUDIO_SIGNAL_CONTEXT } from '../components/audioSignal';
import VisualizerLayout from './VisualizerLayout.vue';
import { createEngine, type VisualizerEngine } from './engines';
import { TUNING_STORAGE_KEY } from './tuning';

vi.mock('./engines', () => ({ createEngine: vi.fn() }));

const track: Track = { title: '15 Step', artist: 'Radiohead', album: 'In Rainbows', duration_seconds: 237, artwork_key: null };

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

const settle = async () => {
  for (let i = 0; i < 6; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await nextTick();
  }
};

describe('visualizer tuning', () => {
  let app: App<Element> | null;
  let host: HTMLDivElement;
  let engines: FakeEngine[];
  const createEngineMock = vi.mocked(createEngine);

  beforeEach(() => {
    app = null;
    host = document.createElement('div');
    document.body.append(host);
    engines = [];
    window.localStorage.clear();
    vi.stubGlobal('requestAnimationFrame', () => 1);
    vi.stubGlobal('cancelAnimationFrame', () => {});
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
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    window.history.pushState({}, '', '/');
    window.localStorage.clear();
    Reflect.deleteProperty(navigator, 'clipboard');
  });

  function mount(options: { scene?: VisualizerScene; tune?: boolean; onClick?: () => void } = {}) {
    window.history.pushState({}, '', options.tune === false ? '/' : '/?tune=1');
    const scene = ref<VisualizerScene>(options.scene ?? 'echo-bloom');
    const signal = shallowRef<AudioSignalFrame | null>(null);
    app = createApp(defineComponent({
      setup() {
        provide(AUDIO_SIGNAL_CONTEXT, { mode: ref(null), signal });
        return () => h('div', { class: 'page', onClick: options.onClick }, [h(VisualizerLayout, {
          scene: scene.value,
          track,
          state: 'playing',
          isPlaying: false,
          playback: { percent: ref(25), elapsed: ref('0:59'), duration: ref('3:57') },
          artworkUrl: null,
          zoneName: 'HiFi',
          background: 'black',
        })]);
      },
    }));
    app.mount(host);
    return { scene };
  }

  async function waitForPanel(): Promise<HTMLElement> {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const panel = host.querySelector<HTMLElement>('.visualizer-tuning');
      if (panel) return panel;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error('tuning panel never mounted');
  }

  const rowOf = (label: string): HTMLLabelElement => {
    const row = [...host.querySelectorAll<HTMLLabelElement>('.tuning-row')].find((candidate) => candidate.querySelector('.tuning-label')?.textContent === label);
    if (!row) throw new Error(`no tuning row "${label}"`);
    return row;
  };

  /** One slider input event, followed by the render real input events always get before the next one. */
  async function drag(label: string, value: number) {
    const slider = rowOf(label).querySelector<HTMLInputElement>('input[type="range"]')!;
    slider.value = String(value);
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    await nextTick();
  }

  const button = (text: string) => [...host.querySelectorAll('button')].find((candidate) => candidate.textContent?.trim() === text)!;
  const rootStyle = (name: string) => host.querySelector<HTMLElement>('.visualizer-layout')!.style.getPropertyValue(name);

  it('does not mount the panel, or read stored tuning, without ?tune=1', async () => {
    window.localStorage.setItem(TUNING_STORAGE_KEY, JSON.stringify({ coverSize: 0.5, 'echo-bloom': { glow: 1.5 } }));
    mount({ tune: false });
    await settle();
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(host.querySelector('.visualizer-layout')).not.toBeNull();
    expect(host.querySelector('.visualizer-tuning')).toBeNull();
    const options = createEngineMock.mock.calls[0][2];
    expect(options.tuning.coverSize).toBe(0.7);
    expect(options.tuning.coverOffset).toBe(-0.06);
    expect(options.tuning.params).toMatchObject({ glow: 0.7 });
    expect(rootStyle('--visualizer-cover-size')).toBe('0.7');
  });

  it('mounts the panel with ?tune=1 and lists the global and active-scene parameters', async () => {
    mount({ scene: 'kaleidoscope' });
    await settle();
    const panel = await waitForPanel();

    expect(panel.textContent).toContain('Tuning · Kaleidoscope');
    const labels = [...panel.querySelectorAll('.tuning-label')].map((label) => label.textContent);
    expect(labels.slice(0, 2)).toEqual(['Cover size', 'Cover vertical offset']);
    expect(labels).toContain('Segments');
    expect(labels).toContain('Vignette reach');
    expect(labels).not.toContain('Flow speed');
    expect(panel.querySelectorAll('input[type="number"]')).toHaveLength(labels.length);
  });

  it('applies stored tuning only when ?tune=1 is present', async () => {
    window.localStorage.setItem(TUNING_STORAGE_KEY, JSON.stringify({ coverSize: 0.55, 'echo-bloom': { glow: 1.5, nope: 1 } }));
    mount();
    await settle();
    await waitForPanel();

    const options = createEngineMock.mock.calls[0][2];
    expect(options.tuning.coverSize).toBe(0.55);
    expect(options.tuning.params.glow).toBe(1.5);
    expect(rootStyle('--visualizer-cover-size')).toBe('0.55');
    expect((rowOf('Glow amount').querySelector('input[type="range"]') as HTMLInputElement).value).toBe('1.5');
  });

  it('reloads the preset once, debounced, on the same engine while a slider is dragged', async () => {
    mount();
    await settle();
    await waitForPanel();
    expect(createEngineMock).toHaveBeenCalledTimes(1);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

    await drag('Glow amount', 0.9);
    await nextTick();
    vi.advanceTimersByTime(100);
    await drag('Glow amount', 1.1);
    vi.advanceTimersByTime(100);
    await drag('Glow amount', 1.3);
    vi.advanceTimersByTime(149);
    expect(engines[0].setPreset).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(engines[0].setPreset).toHaveBeenCalledTimes(1);
    const preset = engines[0].setPreset.mock.calls[0][0] as { comp: string };
    expect(preset.comp).toContain('glow * 1.3)');

    vi.advanceTimersByTime(1000);
    expect(engines[0].setPreset).toHaveBeenCalledTimes(1);
    expect(createEngineMock).toHaveBeenCalledTimes(1); // no engine, canvas or context churn
    expect(engines[0].dispose).not.toHaveBeenCalled();
  });

  it('moves the shader cover constant and the overlay CSS variable together', async () => {
    mount();
    await settle();
    await waitForPanel();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

    await drag('Cover size', 0.6);
    await drag('Cover vertical offset', -0.1);
    await nextTick();
    // Neither moves until the debounce fires, so the overlay never disagrees with the shader.
    expect(rootStyle('--visualizer-cover-size')).toBe('0.7');
    vi.advanceTimersByTime(150);
    await nextTick();

    const preset = engines[0].setPreset.mock.calls[0][0] as { warp: string; comp: string };
    expect(preset.comp).toContain('const float COVER_SIZE = 0.6;');
    expect(preset.comp).toContain('const vec2 COVER_OFFSET = vec2(0.0, -0.1);');
    expect(preset.warp).toContain('const float COVER_SIZE = 0.6;');
    expect(rootStyle('--visualizer-cover-size')).toBe('0.6');
    expect(rootStyle('--visualizer-cover-offset')).toBe('-0.1');
    expect(host.querySelector('.visualizer-under')).not.toBeNull();
  });

  it('stores only changed values, and clears them on Reset all', async () => {
    mount();
    await settle();
    await waitForPanel();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

    await drag('Zoom per frame', 1.02);
    await nextTick();
    expect(JSON.parse(window.localStorage.getItem(TUNING_STORAGE_KEY) ?? '{}')).toEqual({ 'echo-bloom': { zoom: 1.02 } });

    button('Reset all').click();
    await nextTick();
    expect(window.localStorage.getItem(TUNING_STORAGE_KEY)).toBeNull();
    expect((rowOf('Zoom per frame').querySelector('input[type="range"]') as HTMLInputElement).value).toBe('1.011');
    vi.advanceTimersByTime(150);
    const preset = engines[0].setPreset.mock.calls[0][0] as { frame_eqs_eel: string };
    expect(preset.frame_eqs_eel).toContain('zoom = 1.011 +');
  });

  it('resets only the active scene with Reset scene', async () => {
    mount({ scene: 'liquid' });
    await settle();
    await waitForPanel();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

    await drag('Cover size', 0.8);
    await drag('Swirl', 0.01);
    await nextTick();
    expect(JSON.parse(window.localStorage.getItem(TUNING_STORAGE_KEY) ?? '{}')).toEqual({ coverSize: 0.8, liquid: { swirl: 0.01 } });

    button('Reset scene').click();
    await nextTick();
    expect(JSON.parse(window.localStorage.getItem(TUNING_STORAGE_KEY) ?? '{}')).toEqual({ coverSize: 0.8 });
  });

  it('copies only non-default values and shows them in a read-only textarea', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    mount({ scene: 'kaleidoscope' });
    await settle();
    await waitForPanel();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await drag('Cover size', 0.6);
    await drag('Segments', 12);
    await nextTick();
    expect(host.querySelector('textarea')).toBeNull();

    button('Copy values').click();
    await nextTick();
    await nextTick();

    const expected = { coverSize: 0.6, kaleidoscope: { segments: 12 } };
    expect(writeText).toHaveBeenCalledWith(JSON.stringify(expected, null, 2));
    const textarea = host.querySelector('textarea')!;
    expect(textarea.readOnly).toBe(true);
    expect(JSON.parse(textarea.value)).toEqual(expected);
    expect(host.querySelector('.tuning-export')?.textContent).toContain('Copied');
  });

  it('still shows the values when the clipboard is blocked', async () => {
    mount();
    await settle();
    await waitForPanel();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await drag('Glow amount', 1);
    await nextTick();

    button('Copy values').click();
    await nextTick();
    await nextTick();

    expect(JSON.parse(host.querySelector('textarea')!.value)).toEqual({ 'echo-bloom': { glow: 1 } });
    expect(host.querySelector('.tuning-export')?.textContent).toContain('Clipboard unavailable');
  });

  it('copies an empty object when nothing was tuned', async () => {
    mount();
    await settle();
    await waitForPanel();
    button('Copy values').click();
    await nextTick();
    await nextTick();
    expect(JSON.parse(host.querySelector('textarea')!.value)).toEqual({});
  });

  it('hides and shows with the T key, except while typing in a field', async () => {
    mount();
    await settle();
    await waitForPanel();
    const press = (target: EventTarget = window) => target.dispatchEvent(new KeyboardEvent('keydown', { key: 't', bubbles: true }));

    press();
    await nextTick();
    expect(host.querySelector('.tuning-row')).toBeNull();
    expect(host.querySelector('.visualizer-tuning')).not.toBeNull();
    press();
    await nextTick();
    expect(host.querySelector('.tuning-row')).not.toBeNull();

    press(host.querySelector('input[type="number"]')!);
    await nextTick();
    expect(host.querySelector('.tuning-row')).not.toBeNull();

    button('Hide (T)').click();
    await nextTick();
    button('Tuning (T)').click();
    await nextTick();
    expect(host.querySelector('.tuning-row')).not.toBeNull();
  });

  it('keeps clicks inside the panel from reaching the page', async () => {
    const onClick = vi.fn();
    mount({ onClick });
    await settle();
    const panel = await waitForPanel();

    panel.click();
    button('Reset all').click();
    expect(onClick).not.toHaveBeenCalled();
    host.querySelector<HTMLElement>('.visualizer-canvas')!.click();
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('follows scene changes and offers only the cover settings for scenes without parameters', async () => {
    const { scene } = mount({ scene: 'liquid' });
    await settle();
    await waitForPanel();
    expect([...host.querySelectorAll('.tuning-label')].map((label) => label.textContent)).toContain('Flow speed');

    scene.value = 'halo';
    await settle();
    await nextTick();
    const labels = [...host.querySelectorAll('.tuning-label')].map((label) => label.textContent);
    expect(labels).toEqual(['Cover size', 'Cover vertical offset']);
    expect(host.querySelector('.visualizer-tuning')?.textContent).toContain('Tuning · Halo');
    expect((button('Reset scene') as HTMLButtonElement).disabled).toBe(true);
    // The new engine was built with the tuning for its scene.
    expect(createEngineMock).toHaveBeenCalledTimes(2);
  });

  it('drops a pending reload when the layout unmounts', async () => {
    mount();
    await settle();
    await waitForPanel();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await drag('Glow amount', 1.2);
    await nextTick();

    app?.unmount();
    app = null;
    vi.advanceTimersByTime(500);
    expect(engines[0].setPreset).not.toHaveBeenCalled();
    expect(engines[0].dispose).toHaveBeenCalledTimes(1);
  });
});
