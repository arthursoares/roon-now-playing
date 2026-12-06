import { createApp, defineComponent, h, nextTick, provide, ref, shallowRef, type App, type Ref } from 'vue';
import type { AudioSignalFrame, LayoutType, NowPlaying as NowPlayingType, VisualizerScene, VisualizerRenderScale } from '@roon-screen-cover/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import NowPlaying from './NowPlaying.vue';
import { AUDIO_SIGNAL_CONTEXT } from './audioSignal';

vi.mock('../visualizer/VisualizerLayout.vue', async () => {
  const { defineComponent, h } = await import('vue');
  return {
    // defineAsyncComponent probes the module shape; without __esModule the strict mock throws.
    __esModule: true,
    default: defineComponent({
      props: ['scene', 'renderScale'],
      setup: (props) => () => h('div', {
        class: 'visualizer-layout', 'data-scene': props.scene, 'data-render-scale': props.renderScale,
      }),
    }),
  };
});

describe('NowPlaying tap controls', () => {
  let app: App<Element> | null;
  let host: HTMLDivElement;
  let lockInteractions: Ref<boolean>;
  const cycleLayout = vi.fn();
  const changeZone = vi.fn();

  beforeEach(() => {
    vi.useFakeTimers();
    cycleLayout.mockClear();
    changeZone.mockClear();
    app = null;
    lockInteractions = ref(false);
    host = document.createElement('div');
    document.body.append(host);
  });

  afterEach(() => {
    app?.unmount();
    host.remove();
    vi.useRealTimers();
  });

  function mount(options: {
    layout?: LayoutType;
    scene?: VisualizerScene;
    renderScale?: VisualizerRenderScale;
    nowPlaying?: NowPlayingType | null;
    signal?: AudioSignalFrame | null;
    beforeUpdate?: (component: string | undefined) => void;
  } = {}): HTMLElement {
    app = createApp(defineComponent({
      setup() {
        provide(AUDIO_SIGNAL_CONTEXT, {
          mode: ref(null),
          signal: shallowRef(options.signal ?? null),
        });
        return () => h(NowPlaying, {
          nowPlaying: options.nowPlaying ?? null,
          zone: { id: 'zone', display_name: 'Test Zone' },
          layout: options.layout ?? 'detailed',
          scene: options.scene,
          renderScale: options.renderScale,
          background: 'black',
          lockInteractions: lockInteractions.value,
          onCycleLayout: cycleLayout,
          onChangeZone: changeZone,
        });
      },
    }));
    if (options.beforeUpdate) {
      app.mixin({
        beforeUpdate() {
          options.beforeUpdate?.(this.$options.name ?? this.$options.__name);
        },
      });
    }
    app.mount(host);
    return host.querySelector<HTMLElement>('.now-playing')!;
  }

  it.each([
    ['basic', 'BasicLayout', true],
    ['detailed', 'DetailedLayout', true],
    ['minimal', 'MinimalLayout', false],
  ] as const)('updates the %s fill without rerendering its layout between seconds', async (layout, layoutName, showsTime) => {
    const beforeUpdate = vi.fn();
    mount({
      layout,
      beforeUpdate,
      nowPlaying: {
        zone_id: 'zone',
        state: 'playing',
        track: {
          title: 'Test track',
          artist: 'Test artist',
          album: 'Test album',
          duration_seconds: 100,
          artwork_key: null,
        },
        seek_position: 5,
      },
    });
    const fill = host.querySelector<HTMLElement>('.progress-fill')!;
    const readScale = () => Number(fill.style.transform.slice(7, -1));
    const time = host.querySelector('.time-display span');

    expect(readScale()).toBeCloseTo(0.05);
    expect(time?.textContent).toBe(showsTime ? '0:05' : undefined);
    for (let tick = 1; tick <= 9; tick++) {
      vi.advanceTimersByTime(100);
      await nextTick();
      expect(readScale()).toBeCloseTo(0.05 + tick / 1000);
    }
    expect(time?.textContent).toBe(showsTime ? '0:05' : undefined);
    expect(beforeUpdate).not.toHaveBeenCalledWith('NowPlaying');
    expect(beforeUpdate).not.toHaveBeenCalledWith(layoutName);

    vi.advanceTimersByTime(100);
    await nextTick();
    expect(readScale()).toBeCloseTo(0.06);
    expect(time?.textContent).toBe(showsTime ? '0:06' : undefined);
    expect(beforeUpdate).not.toHaveBeenCalledWith('NowPlaying');
    expect(beforeUpdate.mock.calls.filter(([name]) => name === layoutName)).toHaveLength(layout === 'basic' ? 1 : 0);
  });

  it('emits one layout action after the double-click window for a single click', () => {
    const display = mount();

    display.dispatchEvent(new MouseEvent('click', { bubbles: true }));

    expect(cycleLayout).not.toHaveBeenCalled();
    vi.advanceTimersByTime(274);
    expect(cycleLayout).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(cycleLayout).toHaveBeenCalledTimes(1);
  });

  it('ignores layout and zone actions when tap controls are locked', () => {
    lockInteractions.value = true;
    const display = mount();

    display.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    display.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    vi.runAllTimers();

    expect(cycleLayout).not.toHaveBeenCalled();
    expect(changeZone).not.toHaveBeenCalled();
  });

  it('treats the browser click-click-dblclick sequence as only a zone action', () => {
    const display = mount();

    display.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    display.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    display.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    vi.runAllTimers();

    expect(cycleLayout).not.toHaveBeenCalled();
    expect(changeZone).toHaveBeenCalledTimes(1);
  });

  it('cancels a pending layout action when interactions become locked', async () => {
    const display = mount();
    display.dispatchEvent(new MouseEvent('click', { bubbles: true }));

    lockInteractions.value = true;
    await nextTick();
    vi.runAllTimers();

    expect(cycleLayout).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('restores single-click actions after interactions are unlocked', async () => {
    lockInteractions.value = true;
    const display = mount();
    display.dispatchEvent(new MouseEvent('click', { bubbles: true }));

    lockInteractions.value = false;
    await nextTick();
    display.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    vi.advanceTimersByTime(275);

    expect(cycleLayout).toHaveBeenCalledTimes(1);
  });

  it('cleans up a pending layout action when unmounted', () => {
    const display = mount();
    display.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(vi.getTimerCount()).toBe(1);

    app!.unmount();
    app = null;
    vi.runAllTimers();

    expect(cycleLayout).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([
    ['vu', '.vu-layout'],
    ['spectrum', '.spectrum-layout'],
    ['visualizer', '.visualizer-layout'],
  ] as const)('routes the %s layout to its display component', async (layout, selector) => {
    mount({ layout, scene: 'halo', renderScale: 0.75 });

    await vi.dynamicImportSettled();
    expect(host.querySelector(selector)).not.toBeNull();
    if (layout === 'visualizer') {
      expect(host.querySelector(selector)?.getAttribute('data-scene')).toBe('halo');
      expect(host.querySelector(selector)?.getAttribute('data-render-scale')).toBe('0.75');
    }
  });
});
