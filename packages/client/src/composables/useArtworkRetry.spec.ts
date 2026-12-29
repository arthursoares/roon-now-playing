import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, defineComponent, h, nextTick, ref, type App } from 'vue';
import { useArtworkRetry } from './useArtworkRetry';
import { reloadIfPageNetworkIsDead } from '../utils/pageNetwork';

vi.mock('../utils/pageNetwork', () => ({ reloadIfPageNetworkIsDead: vi.fn() }));

class FakeImage {
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  src = '';
}

describe('useArtworkRetry', () => {
  const probes: FakeImage[] = [];
  const source = ref<string | null>(null);
  let app: App<Element>;
  let host: HTMLDivElement;

  beforeEach(() => {
    vi.useFakeTimers();
    probes.length = 0;
    vi.mocked(reloadIfPageNetworkIsDead).mockClear();
    vi.stubGlobal('Image', class extends FakeImage {
      constructor() {
        super();
        probes.push(this);
      }
    });
    source.value = '/api/artwork/a';
    host = document.createElement('div');
    app = createApp(defineComponent({
      setup() {
        const { url, onImageError } = useArtworkRetry(source);
        return () => h('div', { onErrorCapture: onImageError }, [h('img', { src: url.value })]);
      },
    }));
    app.mount(host);
  });

  afterEach(() => {
    app.unmount();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  const image = () => host.querySelector('img')!;
  const fail = () => image().dispatchEvent(new Event('error'));

  it('keeps retrying and swaps in a new URL only once the cover loads', async () => {
    fail();
    vi.advanceTimersByTime(1000);
    expect(probes).toHaveLength(1);
    probes[0].onerror?.();
    await nextTick();
    expect(image().getAttribute('src')).toBe('/api/artwork/a');

    vi.advanceTimersByTime(1999);
    expect(probes).toHaveLength(1);
    vi.advanceTimersByTime(1);
    probes[1].onload?.();
    await nextTick();
    expect(image().getAttribute('src')).toBe(probes[1].src);
    expect(probes[1].src).toBe('/api/artwork/a?retry=2');
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([
    ['the network returns', () => window.dispatchEvent(new Event('online'))],
    ['the page becomes visible', () => document.dispatchEvent(new Event('visibilitychange'))],
  ])('retries at once when %s, replacing a hung attempt', (_name, wake) => {
    wake();
    expect(probes).toHaveLength(0);
    fail();
    wake();
    wake();
    expect(probes).toHaveLength(2);
    expect(probes[0].onload).toBeNull();
  });

  it('checks the page itself once a second retry fails', () => {
    fail();
    vi.advanceTimersByTime(1000);
    probes[0].onerror?.();
    expect(reloadIfPageNetworkIsDead).not.toHaveBeenCalled();
    vi.advanceTimersByTime(2000);
    probes[1].onerror?.();
    expect(reloadIfPageNetworkIsDead).toHaveBeenCalledTimes(1);
  });

  it('gives up on a hung attempt and keeps retrying', () => {
    fail();
    vi.advanceTimersByTime(1000);
    vi.advanceTimersByTime(30_000);
    expect(probes[0].onload).toBeNull();
    vi.advanceTimersByTime(2000);
    expect(probes).toHaveLength(2);
  });

  it.each([
    ['the artwork changes', () => { source.value = '/api/artwork/b'; }],
    ['the display unmounts', () => app.unmount()],
  ])('no longer needs a page reload once %s', (_name, end) => {
    fail();
    window.dispatchEvent(new Event('online'));
    probes[0].onerror?.();
    window.dispatchEvent(new Event('online'));
    probes[1].onerror?.();
    const stillNeeded = vi.mocked(reloadIfPageNetworkIsDead).mock.lastCall![0];
    expect(stillNeeded()).toBe(true);
    end();
    expect(stillNeeded()).toBe(false);
    app.unmount();
    app = createApp({ render: () => null });
    app.mount(host);
  });

  it('does not let a check for an earlier cover act on a later failure', async () => {
    fail();
    window.dispatchEvent(new Event('online'));
    probes[0].onerror?.();
    window.dispatchEvent(new Event('online'));
    probes[1].onerror?.();
    const earlier = vi.mocked(reloadIfPageNetworkIsDead).mock.lastCall![0];
    source.value = '/api/artwork/b';
    await nextTick();
    fail();
    expect(vi.getTimerCount()).toBe(1);
    expect(earlier()).toBe(false);
  });

  it('drops a pending retry when the artwork changes', async () => {
    fail();
    vi.advanceTimersByTime(1000);
    const late = probes[0].onload;
    source.value = '/api/artwork/b';
    late?.();
    await nextTick();
    expect(image().getAttribute('src')).toBe('/api/artwork/b');
    vi.runAllTimers();
    expect(probes).toHaveLength(1);
  });

  it('ignores a failure from an image that is not the current artwork', () => {
    image().setAttribute('src', '/api/artwork/previous');
    fail();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('stops retrying after unmount', () => {
    fail();
    app.unmount();
    expect(vi.getTimerCount()).toBe(0);
    app = createApp({ render: () => null });
    app.mount(host);
  });
});
