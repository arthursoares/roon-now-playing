import { createApp, defineComponent, h, type App } from 'vue';
import { afterEach, describe, expect, it } from 'vitest';
import AlbumRatingMetadata from './AlbumRatingMetadata.vue';
import TrackFavoriteIcon from './TrackFavoriteIcon.vue';
import { PLAYBACK_CONTEXT } from '../composables/playbackContext';
import { ref } from 'vue';

describe('AlbumRatingMetadata', () => {
  let app: App<Element> | null = null;
  const host = document.createElement('div');
  document.body.append(host);
  afterEach(() => {
    unmount();
    host.replaceChildren();
  });
  function unmount() {
    if (app) app.unmount();
    app = null;
  }
  function render(details: { albumRating: number | null; albumFavorite: boolean | null; trackHeart?: 'favorite' | 'none' | 'banned' | null }) {
    app = createApp(defineComponent({ setup: () => () => h('div', [h(AlbumRatingMetadata), h(TrackFavoriteIcon)]) }));
    app.provide(PLAYBACK_CONTEXT, {
      upNext: ref(null), previous: ref(null), library: ref({ ...details, ratingSource: 'album' as const, trackHeart: details.trackHeart ?? null }),
    });
    app.mount(host);
    return host;
  }
  it('places monochrome album rating and favorite symbols in the slim metadata row', () => {
    const wrapper = render({ albumRating: 4, albumFavorite: true });
    expect(wrapper.querySelectorAll('.rating-star')).toHaveLength(5);
    expect(wrapper.textContent).toContain('♥');
    expect(wrapper.querySelector('.album-rating-metadata')).not.toBeNull();
  });

  it('omits unavailable values instead of inventing an outline or favorite', () => {
    const wrapper = render({ albumRating: null, albumFavorite: null });
    expect(wrapper.textContent).toBe('');
    expect(wrapper.querySelector('[aria-label]')).toBeNull();
  });

  it('renders a half star and empty positions for zero rating', () => {
    const wrapper = render({ albumRating: 2.5, albumFavorite: false });
    expect(wrapper.querySelectorAll('.star-half')).toHaveLength(1);
    expect(wrapper.querySelector('.album-heart')?.textContent).toBe('♡︎');
    unmount();
    const zero = render({ albumRating: 0, albumFavorite: null });
    expect(zero.querySelectorAll('.rating-star')).toHaveLength(5);
    expect(zero.querySelectorAll('.star-fill')).toHaveLength(0);
  });

  it('shows none as an outline, but never turns banned into a favorite', () => {
    const wrapper = render({ albumRating: null, albumFavorite: null, trackHeart: 'none' });
    expect(wrapper.querySelector('.track-favorite-icon')?.textContent).toBe('♡︎');
    expect(wrapper.querySelector('.track-favorite-icon')?.getAttribute('aria-label')).toBe('Track not favorited');
    unmount();
    const banned = render({ albumRating: null, albumFavorite: null, trackHeart: 'banned' });
    expect(banned.querySelector('.track-favorite-icon')).toBeNull();
    unmount();
    const favorite = render({ albumRating: null, albumFavorite: null, trackHeart: 'favorite' });
    expect(favorite.querySelector('.track-favorite-icon')?.getAttribute('aria-label')).toBe('Track favorite');
  });
});
