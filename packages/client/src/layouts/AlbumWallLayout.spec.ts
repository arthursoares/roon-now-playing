import { createApp, h, nextTick, ref } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RecentAlbum, Track } from '@roon-screen-cover/shared';
import AlbumWallLayout from './AlbumWallLayout.vue';
import { PLAYBACK_CONTEXT } from '../composables/playbackContext';
import {
  calculateAlbumGalleryGeometry,
  GALLERY_FLIP_DURATION_MS,
  GALLERY_ROTATION_INTERVAL_MS,
} from '../utils/albumGallery';

function playback(percent: number, elapsed: string) {
  return { percent: ref(percent), elapsed: ref(elapsed), duration: ref('4:00') };
}

const track: Track = {
  title: 'A Very Long Current Track Title',
  artist: '  THE ARTIST ',
  album: ' Current Album ',
  duration_seconds: 240,
  artwork_key: 'hero-key',
};

const history: RecentAlbum[] = [
  {
    id: '["the artist","current album"]',
    artist: 'The Artist',
    album: 'Current Album',
    artwork_key: 'current-history-key',
    last_played_at: 300,
  },
  {
    id: '["previous artist","the complete previous album name"]',
    artist: 'Previous Artist',
    album: 'The Complete Previous Album Name',
    artwork_key: 'previous-key',
    last_played_at: 200,
  },
  {
    id: '["missing artist","missing cover"]',
    artist: 'Missing Artist',
    album: 'Missing Cover',
    artwork_key: null,
    last_played_at: 100,
  },
];

describe('AlbumWallLayout', () => {
  it('keeps the current track as the hero and shows prior albums in server order', () => {
    const host = document.createElement('div');
    const app = createApp({
      render: () => h(AlbumWallLayout, {
        track,
        state: 'playing',
        isPlaying: true,
        playback: playback(25, '1:00'),
        artworkUrl: '/api/artwork/hero-key',
        zoneName: 'Living Room',
        background: 'black',
        albumHistory: [history[0], history[1], history[1], history[2]],
      }),
    });
    app.mount(host);

    expect(host.querySelector('.hero-artwork')?.getAttribute('src')).toBe('/api/artwork/hero-key');
    expect(host.querySelector('h1')?.textContent).toBe(track.title);
    expect(host.querySelector('.zone')?.textContent).toBe('Living Room');

    const cards = [...host.querySelectorAll<HTMLElement>('.album-card')];
    expect(cards).toHaveLength(2);
    expect(cards.map((card) => card.title)).toEqual([
      'The Complete Previous Album Name — Previous Artist',
      'Missing Cover — Missing Artist',
    ]);
    expect(cards[0].querySelector('img')?.alt).toBe('The Complete Previous Album Name by Previous Artist');
    expect(cards[1].querySelector('.cover-placeholder')).not.toBeNull();

    app.unmount();
  });

  it('keeps the album rating beneath the Album Wall hero cover only', () => {
    const host = document.createElement('div');
    const app = createApp({
      render: () => h(AlbumWallLayout, {
        track,
        state: 'playing',
        isPlaying: true,
        playback: { percent: ref(25), elapsed: ref('1:00'), duration: ref('4:00') },
        artworkUrl: '/api/artwork/hero-key',
        zoneName: 'Living Room',
        background: 'black',
        albumHistory: history,
      }),
    });
    app.provide(PLAYBACK_CONTEXT, {
      upNext: ref(null), previous: ref(null),
      library: ref({ albumRating: 4, albumFavorite: true, ratingSource: 'album' as const, trackHeart: null }),
    });

    app.mount(host);

    expect(host.querySelectorAll('.album-rating-metadata')).toHaveLength(1);
    expect(host.querySelector('.hero-cover > .hero-artwork-frame + .album-rating-metadata')).not.toBeNull();
    expect(host.querySelector('.album-card .album-rating-metadata')).toBeNull();

    app.unmount();
  });

  it('replaces artwork that fails to load with a placeholder', async () => {
    const host = document.createElement('div');
    const albums = ref(history.slice(1, 2));
    const app = createApp({
      render: () => h(AlbumWallLayout, {
        track,
        state: 'paused',
        isPlaying: false,
        playback: playback(50, '2:00'),
        artworkUrl: '/api/artwork/hero-key',
        zoneName: 'Living Room',
        background: 'black',
        albumHistory: albums.value,
      }),
    });

    app.mount(host);
    const image = host.querySelector<HTMLImageElement>('.album-cover');
    image?.dispatchEvent(new Event('error'));
    await nextTick();

    expect(host.querySelector('.album-cover')).toBeNull();
    expect(host.querySelector('.album-card .cover-placeholder')).not.toBeNull();

    albums.value = [{ ...albums.value[0], artwork_key: 'replacement-key' }];
    await nextTick();

    expect(host.querySelector('.album-cover')?.getAttribute('src')).toBe('/api/artwork/replacement-key');

    app.unmount();
  });

  it('renders a useful empty gallery when history has not arrived yet', () => {
    const host = document.createElement('div');
    const app = createApp({
      render: () => h(AlbumWallLayout, {
        track,
        state: 'playing',
        isPlaying: true,
        playback: playback(0, '0:00'),
        artworkUrl: '/api/artwork/hero-key',
        zoneName: 'Living Room',
        background: 'black',
      }),
    });

    app.mount(host);

    expect(host.querySelector('.album-grid')).toBeNull();
    expect(host.querySelector('.empty-history')?.textContent).toContain(
      'More albums will appear as the music continues.'
    );

    app.unmount();
  });

  it('keeps text and progress readable over a light dynamic background', () => {
    const host = document.createElement('div');
    const app = createApp({
      render: () => h(AlbumWallLayout, {
        track,
        state: 'playing',
        isPlaying: true,
        playback: playback(25, '1:00'),
        artworkUrl: null,
        zoneName: 'Living Room',
        background: 'blur-subtle',
      }),
    });

    app.mount(host);
    const layout = host.querySelector<HTMLElement>('.album-wall-layout');
    const content = host.querySelector<HTMLElement>('.album-wall-content');

    expect(layout?.style.getPropertyValue('--text-color')).toBe('#1a1a1a');
    expect(layout?.style.getPropertyValue('--progress-bar-fill')).toBe('rgba(26, 26, 26, 0.7)');
    expect(content?.classList.contains('dynamic-contrast')).toBe(true);
    expect(content?.style.getPropertyValue('--text-color')).toBe('#ffffff');
    expect(content?.style.getPropertyValue('--text-tertiary')).toBe('rgba(255, 255, 255, 0.88)');
    expect(content?.style.getPropertyValue('--progress-bar-fill')).toBe('#ffffff');

    app.unmount();
  });

  it('limits the wall to eleven other distinct covers and drops artwork duplicates of the hero', () => {
    const host = document.createElement('div');
    const manyAlbums: RecentAlbum[] = [
      history[0],
      { ...history[1], id: 'same-art-as-hero', artist: 'Other', album: 'Reissue', artwork_key: 'hero-key' },
      ...Array.from({ length: 20 }, (_, index) => ({
        id: `["wall ${index}","record ${index}"]`,
        artist: `Wall ${index}`,
        album: `Record ${index}`,
        artwork_key: `wall-${index}`,
        last_played_at: 500 - index,
      })),
    ];
    const app = createApp({
      render: () => h(AlbumWallLayout, {
        track,
        state: 'playing',
        isPlaying: true,
        playback: playback(25, '1:00'),
        artworkUrl: '/api/artwork/hero-key',
        zoneName: 'Living Room',
        background: 'black',
        albumHistory: manyAlbums,
      }),
    });

    app.mount(host);

    const cards = [...host.querySelectorAll<HTMLElement>('.album-card')];
    expect(cards).toHaveLength(11);
    expect(cards[0].title).toBe('Record 0 — Wall 0');
    expect(cards[10].title).toBe('Record 10 — Wall 10');
    expect(host.querySelector('.album-card img[src="/api/artwork/hero-key"]')).toBeNull();

    app.unmount();
  });
});

describe('AlbumWallLayout wall rotation', () => {
  afterEach(() => {
    vi.useRealTimers();
    Reflect.deleteProperty(window, 'matchMedia');
  });

  function wallCovers(host: HTMLElement): string[] {
    return [...host.querySelectorAll<HTMLElement>('.album-card')].map((card) =>
      card.querySelector('.cover-face-in img')?.getAttribute('src') ?? ''
    );
  }

  function mountWall(albumHistory: RecentAlbum[], artworkUrl: string | null = '/api/artwork/hero-key', currentTrack: Track = track) {
    const host = document.createElement('div');
    const app = createApp({
      render: () => h(AlbumWallLayout, {
        track: currentTrack,
        state: 'playing',
        isPlaying: true,
        playback: playback(25, '1:00'),
        artworkUrl,
        zoneName: 'Living Room',
        background: 'black',
        albumHistory,
      }),
    });
    app.mount(host);
    return { host, app };
  }

  const cached: RecentAlbum[] = [
    { ...history[0] },
    ...Array.from({ length: 30 }, (_, index) => ({
      id: `["cached ${index}","record ${index}"]`,
      artist: `Cached ${index}`,
      album: `Record ${index}`,
      artwork_key: `cached-${index}`,
      last_played_at: 900 - index,
    })),
  ];

  it('flips one wall cover to an unseen cached album while the hero stays put', async () => {
    vi.useFakeTimers();
    const { host, app } = mountWall(cached);
    const initial = wallCovers(host);
    expect(initial).toHaveLength(11);
    expect(initial).not.toContain('/api/artwork/current-history-key');

    vi.advanceTimersByTime(GALLERY_ROTATION_INTERVAL_MS);
    await nextTick();

    const after = wallCovers(host);
    const changed = after.filter((cover, index) => cover !== initial[index]);
    expect(changed).toHaveLength(1);
    expect(initial).not.toContain(changed[0]);
    expect(changed[0]).toMatch(/^\/api\/artwork\/cached-/);
    expect(host.querySelector('.hero-artwork')?.getAttribute('src')).toBe('/api/artwork/hero-key');
    expect(host.querySelector('.album-card.is-flipping .cover-face-out')?.getAttribute('aria-hidden')).toBe('true');
    const flippedCard = host.querySelector<HTMLElement>('.album-card.is-flipping');
    expect(flippedCard?.querySelector('.album-name')?.textContent).toBe(flippedCard?.title.split(' — ')[0]);

    app.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('keeps the wall still when reduced motion is requested', async () => {
    vi.useFakeTimers();
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
    });
    const { host, app } = mountWall(cached);
    const initial = wallCovers(host);

    vi.advanceTimersByTime(GALLERY_ROTATION_INTERVAL_MS * 3);
    await nextTick();

    expect(wallCovers(host)).toEqual(initial);
    app.unmount();
  });

  it('falls back to a working cached hero cover when live artwork fails, then retries new live artwork', async () => {
    const liveUrl = ref<string | null>('/api/artwork/hero-key');
    const host = document.createElement('div');
    const app = createApp({
      render: () => h(AlbumWallLayout, {
        track,
        state: 'playing',
        isPlaying: true,
        playback: playback(25, '1:00'),
        artworkUrl: liveUrl.value,
        zoneName: 'Living Room',
        background: 'black',
        albumHistory: [
          { ...history[0], artwork_key: null },
          { ...history[0], artist: 'the artist ', artwork_key: 'cached-broken' },
          { ...history[0], album: 'CURRENT ALBUM', artwork_key: 'cached-working' },
          ...cached.slice(1),
        ],
      }),
    });
    app.mount(host);
    const heroSrc = () => host.querySelector('.hero-artwork')?.getAttribute('src') ?? null;
    const failHero = async () => {
      host.querySelector('.hero-artwork')?.dispatchEvent(new Event('error'));
      await nextTick();
    };

    expect(heroSrc()).toBe('/api/artwork/hero-key');
    await failHero();
    expect(heroSrc()).toBe('/api/artwork/cached-broken');
    await failHero();
    expect(heroSrc()).toBe('/api/artwork/cached-working');
    await failHero();
    expect(heroSrc()).toBeNull();
    expect(host.querySelector('.hero-placeholder')).not.toBeNull();
    expect(wallCovers(host)).not.toContain('/api/artwork/cached-working');

    liveUrl.value = '/api/artwork/new-live-key';
    await nextTick();
    expect(heroSrc()).toBe('/api/artwork/new-live-key');
    await failHero();
    expect(heroSrc()).toBeNull();

    app.unmount();
  });

  it('reports a failed current gallery tile and restores it once the cover loads again', async () => {
    const artworkUrl = ref('/api/artwork/hero-key');
    const onArtworkError = vi.fn();
    const host = document.createElement('div');
    const app = createApp({
      render: () => h(AlbumWallLayout, {
        track,
        state: 'playing',
        isPlaying: true,
        playback: playback(25, '1:00'),
        artworkUrl: artworkUrl.value,
        zoneName: 'Living Room',
        background: 'black',
        albumHistory: [history[1]],
        galleryOnly: true,
        onArtworkError,
      }),
    });
    app.mount(host);
    const tile = (key: string) => host.querySelector(`.cover-face-in img[src="/api/artwork/${key}"]`);

    tile('previous-key')!.dispatchEvent(new Event('error'));
    expect(onArtworkError).not.toHaveBeenCalled();
    tile('hero-key')!.dispatchEvent(new Event('error'));
    expect(onArtworkError).toHaveBeenCalledTimes(1);
    await nextTick();
    expect(tile('hero-key')).toBeNull();

    artworkUrl.value = '/api/artwork/hero-key?retry=1';
    await nextTick();
    await nextTick();
    expect(tile('hero-key')).toBeNull(); // the plain URL may still be failing
    expect(tile('hero-key?retry=1')).not.toBeNull();
    expect(tile('previous-key')).toBeNull();

    tile('hero-key?retry=1')!.dispatchEvent(new Event('error'));
    expect(onArtworkError).toHaveBeenCalledTimes(2);
    app.unmount();
  });

  it('retries failed covers about a minute later with one shared timer', async () => {
    vi.useFakeTimers();
    // Hold the rotation still so the same tiles can be compared across the minute.
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
    });
    const { host, app } = mountWall(cached);
    const baselineTimers = vi.getTimerCount();
    const firstCover = () => host.querySelectorAll<HTMLElement>('.album-card')[0];
    const secondCover = () => host.querySelectorAll<HTMLElement>('.album-card')[1];
    const firstSrc = firstCover().querySelector('img')?.getAttribute('src');

    firstCover().querySelector('img')?.dispatchEvent(new Event('error'));
    await nextTick();
    secondCover().querySelector('img')?.dispatchEvent(new Event('error'));
    await nextTick();
    expect(firstCover().querySelector('img')).toBeNull();
    expect(secondCover().querySelector('img')).toBeNull();
    expect(vi.getTimerCount()).toBe(baselineTimers + 1);

    vi.advanceTimersByTime(59_999);
    await nextTick();
    expect(firstCover().querySelector('img')).toBeNull();

    vi.advanceTimersByTime(1);
    await nextTick();
    expect(firstCover().querySelector('img')?.getAttribute('src')).toBe(firstSrc);
    expect(secondCover().querySelector('img')).not.toBeNull();
    expect(vi.getTimerCount()).toBe(baselineTimers);

    // Still broken: it waits for the next retry window instead of looping.
    firstCover().querySelector('img')?.dispatchEvent(new Event('error'));
    await nextTick();
    expect(firstCover().querySelector('img')).toBeNull();
    expect(vi.getTimerCount()).toBe(baselineTimers + 1);

    app.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('retries live hero artwork after the retry window', async () => {
    vi.useFakeTimers();
    const { host, app } = mountWall([{ ...history[0] }]);
    const heroSrc = () => host.querySelector('.hero-artwork')?.getAttribute('src') ?? null;
    const failHero = async () => {
      host.querySelector('.hero-artwork')?.dispatchEvent(new Event('error'));
      await nextTick();
    };

    await failHero();
    expect(heroSrc()).toBe('/api/artwork/current-history-key');
    await failHero();
    expect(heroSrc()).toBeNull();

    vi.advanceTimersByTime(60_000);
    await nextTick();
    expect(heroSrc()).toBe('/api/artwork/hero-key');

    app.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('uses the cached cover for the hero when the live track has no artwork yet', () => {
    const { host, app } = mountWall(cached, null, { ...track, artwork_key: null });

    expect(host.querySelector('.hero-artwork')?.getAttribute('src')).toBe('/api/artwork/current-history-key');
    expect(wallCovers(host)).not.toContain('/api/artwork/current-history-key');

    app.unmount();
  });
});

const galleryHistory: RecentAlbum[] = Array.from({ length: 12 }, (_, index) => ({
  id: index === 0 ? '["the artist","current album"]' : `["artist ${index}","album ${index}"]`,
  artist: index === 0 ? 'The Artist' : `Artist ${index}`,
  album: index === 0 ? 'Current Album' : index === 1
    ? 'An Album Name Long Enough to Need Two Lines Without Losing Its Accessible Name'
    : `Album ${index}`,
  artwork_key: `gallery-${index}`,
  last_played_at: 1_000 - index,
}));

function libraryAlbums(count: number): RecentAlbum[] {
  return Array.from({ length: count }, (_, index) => ({
    id: index === 0 ? '["the artist","current album"]' : `["library ${index}","record ${index}"]`,
    artist: index === 0 ? 'The Artist' : `Library ${index}`,
    album: index === 0 ? 'Current Album' : `Record ${index}`,
    artwork_key: `library-${index}`,
    last_played_at: 10_000 - index,
  }));
}

function mountGallery(albumHistory: RecentAlbum[] | (() => RecentAlbum[]), currentTrack: Track | (() => Track) = track) {
  const host = document.createElement('div');
  const app = createApp({
    render: () => h(AlbumWallLayout, {
      track: typeof currentTrack === 'function' ? currentTrack() : currentTrack,
      state: 'playing',
      isPlaying: true,
      playback: playback(25, '1:00'),
      artworkUrl: '/api/artwork/hero-key',
      zoneName: 'Living Room',
      background: 'black',
      albumHistory: typeof albumHistory === 'function' ? albumHistory() : albumHistory,
      galleryOnly: true,
    }),
  });
  app.mount(host);
  return { host, app };
}

function shownCovers(host: HTMLElement): string[] {
  return [...host.querySelectorAll<HTMLElement>('.gallery-card')].map((card) =>
    card.querySelector('.cover-face-in img')?.getAttribute('src') ?? ''
  );
}

function galleryCapacity(): number {
  return calculateAlbumGalleryGeometry(120, window.innerWidth, window.innerHeight).slotCount;
}

describe('AlbumWallLayout gallery', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    Reflect.deleteProperty(document, 'visibilityState');
    Reflect.deleteProperty(window, 'matchMedia');
  });

  it('shows each distinct album exactly once without filler, broken covers or duplicate artwork', () => {
    const { host, app } = mountGallery([
      galleryHistory[0],
      galleryHistory[1],
      galleryHistory[1],
      { ...galleryHistory[2], id: 'reissue', artist: 'Someone Else', album: 'Reissue' },
      { ...galleryHistory[3], id: 'missing', artist: 'No', album: 'Artwork', artwork_key: null },
      ...galleryHistory.slice(2),
    ]);

    expect(host.querySelector('.album-gallery-layout')).not.toBeNull();
    expect(host.querySelector('.album-rating-metadata')).toBeNull();
    expect(host.querySelector('.hero')).toBeNull();
    expect(host.querySelector('.album-name')).toBeNull();

    const cards = [...host.querySelectorAll<HTMLElement>('.gallery-card')];
    expect(cards).toHaveLength(12);
    expect(host.querySelectorAll('.gallery-card[aria-hidden="true"]')).toHaveLength(0);
    expect(host.querySelector('.gallery-card .cover-placeholder')).toBeNull();
    expect(new Set(shownCovers(host)).size).toBe(12);
    expect(new Set(cards.map((card) => card.title)).size).toBe(12);
    expect(cards[0].getAttribute('aria-current')).toBe('true');
    expect(shownCovers(host)[0]).toBe('/api/artwork/hero-key');
    expect(host.querySelectorAll('.gallery-card[aria-current="true"]')).toHaveLength(1);
    const longLabelCard = cards.find((card) => card.title.startsWith('An Album Name Long Enough'));
    expect(longLabelCard?.getAttribute('aria-label')).toContain('Without Losing Its Accessible Name');
    expect(longLabelCard?.querySelector('img')?.alt).toContain('Without Losing Its Accessible Name');

    app.unmount();
  });

  it('gives a lone current album one large tile before history arrives', () => {
    const { host, app } = mountGallery([]);

    const cards = host.querySelectorAll<HTMLElement>('.gallery-card');
    expect(cards).toHaveLength(1);
    expect(cards[0].getAttribute('aria-current')).toBe('true');
    expect(cards[0].getAttribute('aria-label')).toContain(track.album.trim());
    expect(parseFloat(cards[0].style.width)).toBeGreaterThanOrEqual(window.innerHeight);

    app.unmount();
  });

  it('keeps earlier cached albums when a new album starts', () => {
    const { host, app } = mountGallery(galleryHistory, {
      ...track,
      artist: 'Just Arrived',
      album: 'Brand New Album',
      artwork_key: 'brand-new',
    });

    const covers = shownCovers(host);
    expect(covers).toHaveLength(13);
    expect(covers[0]).toBe('/api/artwork/brand-new');
    expect(covers).toContain('/api/artwork/gallery-11');
    expect(host.querySelector('.gallery-card')?.getAttribute('aria-current')).toBe('true');

    app.unmount();
  });

  it('pins the new current album first by swapping tiles instead of rebuilding the gallery', async () => {
    const currentTrack = ref<Track>({
      ...track,
      artist: galleryHistory[5].artist,
      album: galleryHistory[5].album,
      artwork_key: galleryHistory[5].artwork_key,
    });
    const { host, app } = mountGallery(galleryHistory, () => currentTrack.value);
    const before = shownCovers(host);
    expect(before[0]).toBe('/api/artwork/gallery-5');
    const slotOfEight = before.indexOf('/api/artwork/gallery-8');

    currentTrack.value = {
      ...track,
      artist: galleryHistory[8].artist,
      album: galleryHistory[8].album,
      artwork_key: galleryHistory[8].artwork_key,
    };
    await nextTick();

    const after = shownCovers(host);
    expect(after[0]).toBe('/api/artwork/gallery-8');
    expect(after[slotOfEight]).toBe('/api/artwork/gallery-5');
    expect(after.filter((cover, index) => cover !== before[index])).toHaveLength(2);
    expect(host.querySelector('.gallery-card')?.getAttribute('aria-current')).toBe('true');
    expect(host.querySelectorAll('.gallery-card[aria-current="true"]')).toHaveLength(1);

    app.unmount();
  });

  it('flips one tile at a time to reveal unseen covers while the current album stays pinned', async () => {
    vi.useFakeTimers();
    const albums = libraryAlbums(80);
    const { host, app } = mountGallery(albums);
    const capacity = galleryCapacity();
    const initial = shownCovers(host);
    expect(initial).toHaveLength(capacity);

    vi.advanceTimersByTime(GALLERY_ROTATION_INTERVAL_MS);
    await nextTick();

    const after = shownCovers(host);
    const changed = after.filter((cover, index) => cover !== initial[index]);
    expect(changed).toHaveLength(1);
    expect(initial).not.toContain(changed[0]);
    expect(after[0]).toBe(initial[0]);
    expect(new Set(after).size).toBe(capacity);

    const flipping = host.querySelector<HTMLElement>('.gallery-card.is-flipping');
    expect(flipping).not.toBeNull();
    expect(flipping?.querySelector('.cover-face-out')?.getAttribute('aria-hidden')).toBe('true');
    expect(flipping?.querySelector<HTMLImageElement>('.cover-face-out img')?.alt).toBe('');

    vi.advanceTimersByTime(GALLERY_FLIP_DURATION_MS + 100);
    await nextTick();
    expect(host.querySelector('.gallery-card.is-flipping')).toBeNull();
    expect(host.querySelector('.cover-face-out')).toBeNull();

    app.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('swaps two distinct tiles when the whole collection already fits', async () => {
    vi.useFakeTimers();
    const { host, app } = mountGallery(libraryAlbums(5));
    const initial = shownCovers(host);
    expect(initial).toHaveLength(5);

    vi.advanceTimersByTime(GALLERY_ROTATION_INTERVAL_MS);
    await nextTick();

    const after = shownCovers(host);
    const changedSlots = after.flatMap((cover, index) => cover !== initial[index] ? [index] : []);
    expect(changedSlots).toHaveLength(2);
    expect(changedSlots).not.toContain(0);
    expect([...after].sort()).toEqual([...initial].sort());

    app.unmount();
  });

  it('holds still while the display is hidden or reduced motion is requested', async () => {
    vi.useFakeTimers();
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    const hidden = mountGallery(libraryAlbums(80));
    const hiddenInitial = shownCovers(hidden.host);
    vi.advanceTimersByTime(GALLERY_ROTATION_INTERVAL_MS * 4);
    await nextTick();
    expect(shownCovers(hidden.host)).toEqual(hiddenInitial);
    hidden.app.unmount();
    Reflect.deleteProperty(document, 'visibilityState');

    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
    });
    const reduced = mountGallery(libraryAlbums(80));
    const reducedInitial = shownCovers(reduced.host);
    vi.advanceTimersByTime(GALLERY_ROTATION_INTERVAL_MS * 4);
    await nextTick();
    expect(shownCovers(reduced.host)).toEqual(reducedInitial);
    expect(reduced.host.querySelector('.gallery-card.is-flipping')).toBeNull();
    reduced.app.unmount();
  });

  it('keeps the rotated arrangement across seeks and tracks from the same album', async () => {
    vi.useFakeTimers();
    const currentTrack = ref<Track>({ ...track });
    const albumsRef = ref(libraryAlbums(80));
    const { host, app } = mountGallery(() => albumsRef.value, () => currentTrack.value);

    vi.advanceTimersByTime(GALLERY_ROTATION_INTERVAL_MS * 2);
    await nextTick();
    const rotated = shownCovers(host);

    currentTrack.value = { ...track, title: 'Next Song On The Same Album', artist: 'the artist', album: 'current album' };
    albumsRef.value = [...albumsRef.value.map((entry) => ({ ...entry }))];
    await nextTick();

    expect(shownCovers(host)).toEqual(rotated);

    app.unmount();
  });

  it('replaces a cover that fails to load with another album instead of a placeholder', async () => {
    const { host, app } = mountGallery(libraryAlbums(80));
    const capacity = galleryCapacity();
    const target = host.querySelectorAll<HTMLElement>('.gallery-card')[3];
    const failedSrc = target.querySelector('img')?.getAttribute('src');

    target.querySelector('img')?.dispatchEvent(new Event('error'));
    await nextTick();

    const covers = shownCovers(host);
    expect(covers).toHaveLength(capacity);
    expect(covers).not.toContain(failedSrc);
    expect(covers[3]).toMatch(/^\/api\/artwork\/library-/);
    expect(host.querySelector('.gallery-card .cover-placeholder')).toBeNull();

    app.unmount();
  });
});
