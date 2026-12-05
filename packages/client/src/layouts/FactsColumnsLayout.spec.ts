import { computed, createApp, defineComponent, h, nextTick, ref, type App } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Track } from '@roon-screen-cover/shared';
import FactsColumnsLayout from './FactsColumnsLayout.vue';

const LONG_FACT = 'In Rainbows was released in 2007 with a revolutionary pay what you want model.';

vi.mock('../composables/useFacts', () => ({
  useFacts: () => {
    const facts = ref([LONG_FACT, 'Second fact', 'Third fact']);
    const currentFactIndex = ref(0);
    return {
      facts,
      sources: ref([[], [], []]),
      currentFactIndex,
      currentFact: computed(() => facts.value[currentFactIndex.value]),
      currentFactSources: computed(() => []),
      isLoading: ref(false),
      error: ref(null),
      cached: ref(false),
    };
  },
}));

class FakeResizeObserver {
  static instances: FakeResizeObserver[] = [];
  observed = new Set<Element>();
  disconnected = false;
  constructor(readonly callback: ResizeObserverCallback) {
    FakeResizeObserver.instances.push(this);
  }
  observe(element: Element) { this.observed.add(element); this.disconnected = false; }
  unobserve(element: Element) { this.observed.delete(element); }
  disconnect() { this.observed.clear(); this.disconnected = true; }
  fire() { this.callback([], this as unknown as ResizeObserver); }
}

const track: Track = {
  title: '15 Step',
  artist: 'Radiohead',
  album: 'In Rainbows',
  duration_seconds: 237,
  artwork_key: 'in-rainbows',
};

describe('FactsColumnsLayout long facts', () => {
  let app: App<Element> | null = null;
  const host = document.createElement('div');
  document.body.append(host);

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response('{}'))));
    vi.stubGlobal('ResizeObserver', FakeResizeObserver);
    FakeResizeObserver.instances = [];
  });

  afterEach(() => {
    app?.unmount();
    app = null;
    host.replaceChildren();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  async function mountLayout() {
    app = createApp(defineComponent({
      setup: () => () => h(FactsColumnsLayout, {
        track,
        state: 'playing',
        isPlaying: true,
        playback: { percent: ref(20), elapsed: ref('0:45'), duration: ref('3:57') },
        artworkUrl: '/artwork.jpg',
        zoneName: 'Living Room',
        background: 'black',
      }),
    }));
    app.mount(host);
    await nextTick();
    const viewport = host.querySelector<HTMLElement>('.fact-viewport')!;
    const content = viewport.querySelector<HTMLElement>('.fact-content')!;
    return { viewport, content };
  }

  function setSizes(content: HTMLElement, viewport: HTMLElement, textHeight: number, viewportHeight: number) {
    Object.defineProperty(content, 'scrollHeight', { configurable: true, value: textHeight });
    Object.defineProperty(viewport, 'clientHeight', { configurable: true, value: viewportHeight });
  }

  async function settleMeasurement() {
    await nextTick();
    vi.advanceTimersByTime(60);
    await nextTick();
  }

  it('clips and scrolls only the fact text, keeping rotation dots and the title outside the clip', async () => {
    const { viewport, content } = await mountLayout();
    expect(content.textContent).toContain(LONG_FACT);
    expect(viewport.querySelector('.fact-dots')).toBeNull();
    expect(viewport.parentElement!.querySelector(':scope > .fact-dots')).not.toBeNull();
    expect(host.querySelector('.facts-area .title')).toBeNull();

    // The overflow check must compare the text with its own clipped viewport,
    // and the scroll endpoint comes from that measured overflow.
    setSizes(content, viewport, 640, 420);
    window.dispatchEvent(new Event('resize'));
    await settleMeasurement();

    expect(viewport.classList.contains('fact-viewport--overflow')).toBe(true);
    expect(content.classList.contains('fact-text--scrolling')).toBe(true);
    expect(viewport.style.getPropertyValue('--scroll-duration')).toBe('21s');
    expect(viewport.style.getPropertyValue('--scroll-overflow')).toBe('220px');
    expect(viewport.style.getPropertyValue('--fact-viewport-height')).toBe('420px');
  });

  it('re-measures when the fact viewport or text resizes, and disconnects on unmount', async () => {
    const { viewport, content } = await mountLayout();
    const observer = FakeResizeObserver.instances[FakeResizeObserver.instances.length - 1];
    expect(observer.observed.has(viewport)).toBe(true);
    expect(observer.observed.has(content)).toBe(true);

    setSizes(content, viewport, 400, 420);
    observer.fire();
    await settleMeasurement();
    expect(viewport.classList.contains('fact-viewport--overflow')).toBe(false);

    // Queue/rating rows or a larger font scale shrink the viewport without
    // touching the artwork or the window.
    setSizes(content, viewport, 400, 300);
    observer.fire();
    await settleMeasurement();
    expect(viewport.classList.contains('fact-viewport--overflow')).toBe(true);
    expect(viewport.style.getPropertyValue('--scroll-overflow')).toBe('100px');
    expect(viewport.style.getPropertyValue('--fact-viewport-height')).toBe('300px');

    app!.unmount();
    app = null;
    expect(observer.disconnected).toBe(true);
  });
});
