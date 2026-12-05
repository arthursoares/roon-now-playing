import { createApp, defineComponent, h, nextTick, ref, type App } from 'vue';
import { afterEach, describe, expect, it } from 'vitest';
import type { LibraryDetails, Track } from '@roon-screen-cover/shared';
import DetailedLayout from './DetailedLayout.vue';
import { PLAYBACK_CONTEXT } from '../composables/playbackContext';

describe('DetailedLayout album rating placement', () => {
  let app: App<Element> | null = null;
  const host = document.createElement('div');
  document.body.append(host);

  afterEach(() => {
    app?.unmount();
    app = null;
    host.replaceChildren();
  });

  it('aligns the row below the painted object-fit: contain image, not its letterbox', async () => {
    const track: Track = {
      title: '15 Step',
      artist: 'Radiohead',
      album: 'In Rainbows',
      duration_seconds: 237,
      artwork_key: 'in-rainbows',
    };
    app = createApp(defineComponent({
      setup: () => () => h(DetailedLayout, {
        track,
        state: 'playing',
        isPlaying: true,
        playback: { percent: ref(10), elapsed: ref('0:45'), duration: ref('3:57') },
        artworkUrl: '/artwork.jpg',
        zoneName: 'Living Room',
        background: 'black',
      }),
    }));
    app.provide(PLAYBACK_CONTEXT, {
      upNext: ref(null),
      previous: ref(null),
      library: ref<LibraryDetails>({
        albumFavorite: true,
        albumRating: 4,
        ratingSource: 'album',
        trackHeart: null,
      }),
    });
    app.mount(host);

    const image = host.querySelector<HTMLImageElement>('.artwork')!;
    const container = image.parentElement!;
    Object.defineProperties(image, {
      naturalWidth: { configurable: true, value: 600 },
      naturalHeight: { configurable: true, value: 400 },
    });
    image.getBoundingClientRect = () => ({
      x: 100, y: 20, left: 100, top: 20, right: 838, bottom: 758,
      width: 738, height: 738, toJSON: () => ({}),
    }) as DOMRect;
    container.getBoundingClientRect = () => ({
      x: 100, y: 20, left: 100, top: 20, right: 838, bottom: 758,
      width: 738, height: 738, toJSON: () => ({}),
    }) as DOMRect;
    image.dispatchEvent(new Event('load'));
    await nextTick();

    const rating = host.querySelector<HTMLElement>('.album-rating-metadata')!;
    expect(rating.style.left).toBe('0px');
    expect(rating.style.width).toBe('738px');
    // The 738x492 painted image is centered in the square, then gets the
    // approved 8px gap below its visible edge.
    expect(rating.style.top).toBe('623px');
  });
});
