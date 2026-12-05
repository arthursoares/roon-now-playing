import { createApp, defineComponent, h, nextTick, ref, type App } from 'vue';
import { afterEach, describe, expect, it } from 'vitest';
import type { QueueTrack } from '@roon-screen-cover/shared';
import UpNext from './UpNext.vue';
import { PLAYBACK_CONTEXT } from '../composables/playbackContext';

describe('UpNext', () => {
  let app: App<Element> | null = null;
  const host = document.createElement('div');
  document.body.append(host);

  afterEach(() => {
    app?.unmount();
    app = null;
    host.replaceChildren();
  });

  function render(queue: QueueTrack[] | null, props: { limit?: 1 | 2; showArtist?: boolean } = {}) {
    const upNext = ref<readonly QueueTrack[] | null>(queue);
    app = createApp(defineComponent({
      setup: () => () => h(UpNext, props),
    }));
    app.provide(PLAYBACK_CONTEXT, {
      upNext,
      previous: ref(null),
      library: ref(null),
    });
    app.mount(host);
    return { upNext, host };
  }

  it.each([null, []])('omits unavailable or empty queue data (%s)', (queue) => {
    const { host: rendered } = render(queue);
    expect(rendered.querySelector('.up-next')).toBeNull();
  });

  it('shows only the first title by default', () => {
    const { host: rendered } = render([
      { title: 'Bodysnatchers', artist: 'Radiohead' },
      { title: 'Nude', artist: 'Radiohead' },
    ]);

    expect(rendered.textContent).toContain('Bodysnatchers');
    expect(rendered.textContent).not.toContain('Nude');
    expect(rendered.querySelector('.up-next-item')?.getAttribute('aria-label')).toBe('Up next: Bodysnatchers');
  });

  it('keeps a long single title in the single-line truncation variant', () => {
    const longTitle = 'This exceptionally long queue title must not take over the screen';
    const { host: rendered } = render([{ title: longTitle, artist: 'Radiohead' }]);

    expect(rendered.querySelector('.up-next--single')).not.toBeNull();
    expect(rendered.querySelector('.up-next-title')?.textContent).toBe(longTitle);
    expect(rendered.querySelector('.up-next-item')?.getAttribute('aria-label')).toBe(`Up next: ${longTitle}`);
  });

  it('shows two numbered titles and optional artist details', async () => {
    const { upNext, host: rendered } = render([
      { title: 'Bodysnatchers', artist: 'Radiohead' },
    ], { limit: 2, showArtist: true });

    expect(rendered.querySelectorAll('.up-next-item')).toHaveLength(1);
    upNext.value = [
      { title: 'Bodysnatchers', artist: 'Radiohead' },
      { title: 'Nude', artist: 'Radiohead' },
      { title: 'Weird Fishes', artist: 'Radiohead' },
    ];
    await nextTick();

    const items = [...rendered.querySelectorAll<HTMLElement>('.up-next-item')];
    expect(items).toHaveLength(2);
    expect(items.map((item) => item.querySelector('.up-next-number')?.textContent)).toEqual(['1', '2']);
    expect(items.map((item) => item.querySelector('.up-next-title')?.textContent)).toEqual(['Bodysnatchers', 'Nude']);
    expect(items.every((item) => item.textContent?.includes('Radiohead'))).toBe(true);
    expect(rendered.textContent).not.toContain('Weird Fishes');
  });

  it('retains both numbered long titles in the bounded two-item variant', () => {
    const titles = [
      'A very long first queue title that should ellipsize',
      'A very long second queue title that should ellipsize',
    ];
    const { host: rendered } = render(titles.map((title) => ({ title, artist: 'Radiohead' })), { limit: 2 });

    expect(rendered.querySelector('.up-next--two')).not.toBeNull();
    expect([...rendered.querySelectorAll('.up-next-title')].map((item) => item.textContent)).toEqual(titles);
    expect([...rendered.querySelectorAll('.up-next-number')].map((item) => item.textContent)).toEqual(['1', '2']);
  });
});
