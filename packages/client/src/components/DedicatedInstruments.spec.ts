import { createApp, defineComponent, h, nextTick, ref, type App } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import DedicatedSpectrum from './DedicatedSpectrum.vue';
import DedicatedVu from './DedicatedVu.vue';

describe('dedicated live instruments', () => {
  let app: App<Element> | null = null;
  let host: HTMLDivElement;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.append(host);
  });

  afterEach(() => {
    app?.unmount();
    app = null;
    host.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('keeps calibrated VU faces static while transformed needles animate and settle', async () => {
    const context = canvasContext();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context);
    let bounds = rect(640, 420);
    vi.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockImplementation(() => bounds);

    const frames: FrameRequestCallback[] = [];
    let frameId = 0;
    const cancelAnimationFrame = vi.fn();
    vi.stubGlobal('requestAnimationFrame', vi.fn((callback: FrameRequestCallback) => {
      frames.push(callback);
      frameId += 1;
      return frameId;
    }));
    vi.stubGlobal('cancelAnimationFrame', cancelAnimationFrame);
    const resize = resizeObserver();
    vi.stubGlobal('ResizeObserver', resize.Observer);

    const levels = ref<readonly [number, number]>([-18, -12]);
    app = createApp(defineComponent({
      setup: () => () => h(DedicatedVu, { levels: levels.value }),
    }));
    app.mount(host);

    expect(host.querySelector('[aria-label="Stereo VU meters"]')).not.toBeNull();
    const needles = host.querySelectorAll<HTMLElement>('.needle-arm');
    expect(needles).toHaveLength(2);
    expect(needleAngle(needles[0])).toBeCloseTo(0.444, 2);
    expect(needleAngle(needles[1])).toBeCloseTo(0.838, 2);
    expect(context.clearRect).toHaveBeenCalledTimes(2);
    expect(frames).toHaveLength(0);

    levels.value = [-6, -30];
    await nextTick();
    expect(frames).toHaveLength(1);
    frames.shift()?.(1_000);
    frames.shift()?.(1_050);

    expect(needleAngle(needles[0])).toBeGreaterThan(0.444);
    expect(needleAngle(needles[1])).toBeLessThan(0.838);
    expect(context.clearRect).toHaveBeenCalledTimes(2);

    resize.callback?.([], {} as ResizeObserver);
    expect(context.clearRect).toHaveBeenCalledTimes(2);

    bounds = rect(680, 440);
    resize.callback?.([], {} as ResizeObserver);
    expect(context.clearRect).toHaveBeenCalledTimes(4);

    let time = 1_100;
    for (let count = 0; frames.length && count < 100; count += 1) {
      frames.shift()?.(time);
      time += 50;
    }
    expect(frames).toHaveLength(0);
    expect(needleAngle(needles[0])).toBeCloseTo(0.838, 2);
    expect(needleAngle(needles[1])).toBeCloseTo(-0.516, 2);
    expect(context.clearRect).toHaveBeenCalledTimes(4);

    levels.value = [-18, -18];
    await nextTick();
    expect(frames).toHaveLength(1);

    app.unmount();
    app = null;
    expect(cancelAnimationFrame).toHaveBeenCalled();
    expect(resize.disconnect).toHaveBeenCalledOnce();
  });

  it('draws 24 live spectrum lanes and holds peaks across a second drop', async () => {
    vi.useFakeTimers();
    const context = canvasContext();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context);
    vi.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockReturnValue(rect(480, 240));
    const frames: FrameRequestCallback[] = [];
    let frameId = 0;
    const cancelAnimationFrame = vi.fn();
    vi.stubGlobal('requestAnimationFrame', vi.fn((callback: FrameRequestCallback) => {
      frames.push(callback);
      frameId += 1;
      return frameId;
    }));
    vi.stubGlobal('cancelAnimationFrame', cancelAnimationFrame);
    const resize = resizeObserver();
    vi.stubGlobal('ResizeObserver', resize.Observer);

    const bands = ref<readonly number[]>(spectrumFrame(-60, -30, 0));
    app = createApp(defineComponent({
      setup: () => () => h(DedicatedSpectrum, { bands: bands.value }),
    }));
    app.mount(host);

    expect(host.querySelector('[aria-label="Spectrum analyzer"]')).not.toBeNull();
    expect(host.querySelectorAll('.band')).toHaveLength(0);
    expect(host.querySelectorAll('canvas.spectrum-canvas')).toHaveLength(1);
    expect(context.createLinearGradient).toHaveBeenCalledOnce();
    expect(context.fillRect).toHaveBeenCalledTimes(48);
    const initialDraw = vi.mocked(context.fillRect).mock.calls;
    expect(initialDraw[0][3]).toBe(2);
    expect(initialDraw[2][3]).toBe(120);
    expect(initialDraw[4][3]).toBe(240);

    bands.value = spectrumFrame(-60, -36, 0);
    await nextTick();
    frames.shift()?.(1_000);
    frames.shift()?.(1_105);
    const firstDrop = vi.mocked(context.fillRect).mock.calls.slice(-48);
    expect(firstDrop[2][3]).toBeCloseTo(96);
    expect(firstDrop[3][1]).toBeCloseTo(119.3, 1);

    bands.value = spectrumFrame(-60, -48, 0);
    await nextTick();
    frames.shift()?.(1_200);
    frames.shift()?.(1_305);
    vi.advanceTimersByTime(300);
    frames.shift()?.(1_605);
    frames.shift()?.(1_705);

    const afterHold = vi.mocked(context.fillRect).mock.calls.slice(-48);
    expect(afterHold[2][3]).toBeCloseTo(48);
    expect(afterHold[3][1]).toBeCloseTo(143.3, 1);

    app.unmount();
    app = null;
    expect(cancelAnimationFrame).toHaveBeenCalled();
    expect(resize.disconnect).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('deduplicates settled spectrum frames and caps the canvas backing size', async () => {
    const context = canvasContext();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context);
    let bounds = rect(480, 240);
    vi.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockImplementation(() => bounds);
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', vi.fn((callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    }));
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    const resize = resizeObserver();
    vi.stubGlobal('ResizeObserver', resize.Observer);

    const initialFrame = spectrumFrame(-60, -30, 0);
    const bands = ref<readonly number[]>(initialFrame);
    app = createApp(defineComponent({
      setup: () => () => h(DedicatedSpectrum, { bands: bands.value }),
    }));
    app.mount(host);

    bands.value = [...initialFrame];
    await nextTick();
    expect(frames).toHaveLength(0);
    expect(context.clearRect).toHaveBeenCalledOnce();

    bands.value = spectrumFrame(-60, -24, 0);
    await nextTick();
    frames.shift()?.(1_000);
    const drawsAfterFirstFrame = vi.mocked(context.clearRect).mock.calls.length;
    frames.shift()?.(1_010);
    expect(context.clearRect).toHaveBeenCalledTimes(drawsAfterFirstFrame);
    frames.shift()?.(1_034);
    expect(context.clearRect).toHaveBeenCalledTimes(drawsAfterFirstFrame + 1);

    bounds = rect(2_000, 1_200);
    resize.callback?.([], {} as ResizeObserver);
    const canvas = host.querySelector('canvas')!;
    expect(canvas.width).toBeLessThanOrEqual(1_600);
    expect(canvas.height).toBeLessThanOrEqual(900);
    expect(context.createLinearGradient).toHaveBeenCalledTimes(2);
    expect(context.clearRect).toHaveBeenCalledTimes(drawsAfterFirstFrame + 2);
  });
});

function spectrumFrame(...leading: number[]): readonly number[] {
  return [...leading, ...Array.from({ length: 24 - leading.length }, () => -60)];
}

function rect(width: number, height: number): DOMRect {
  return {
    x: 0,
    y: 0,
    width,
    height,
    top: 0,
    right: width,
    bottom: height,
    left: 0,
    toJSON: () => ({}),
  };
}

function needleAngle(needle: HTMLElement): number {
  return Number(/^rotate\(([-\d.]+)rad\)$/.exec(needle.style.transform)?.[1]);
}

function canvasContext(): CanvasRenderingContext2D {
  const gradient = { addColorStop: vi.fn() };
  return {
    arc: vi.fn(),
    beginPath: vi.fn(),
    clearRect: vi.fn(),
    clip: vi.fn(),
    closePath: vi.fn(),
    createLinearGradient: vi.fn(() => gradient),
    createRadialGradient: vi.fn(() => gradient),
    fill: vi.fn(),
    fillRect: vi.fn(),
    fillText: vi.fn(),
    lineTo: vi.fn(),
    moveTo: vi.fn(),
    restore: vi.fn(),
    rotate: vi.fn(),
    roundRect: vi.fn(),
    save: vi.fn(),
    setTransform: vi.fn(),
    stroke: vi.fn(),
    translate: vi.fn(),
  } as unknown as CanvasRenderingContext2D;
}

function resizeObserver() {
  const disconnect = vi.fn();
  const observe = vi.fn();
  let callback: ResizeObserverCallback | undefined;
  class Observer implements ResizeObserver {
    constructor(nextCallback: ResizeObserverCallback) {
      callback = nextCallback;
    }

    disconnect = disconnect;
    observe = observe;
    unobserve = vi.fn();
  }

  return {
    Observer,
    disconnect,
    get callback() { return callback; },
  };
}
