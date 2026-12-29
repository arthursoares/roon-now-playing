import { createApp, h, nextTick, ref, shallowRef, type App } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LibraryDetails, Track } from '@roon-screen-cover/shared';
import BoxsetLayout from './BoxsetLayout.vue';
import { PLAYBACK_CONTEXT } from '../composables/playbackContext';

const BOX_SET: Track = {
  title: 'Nowhere Man',
  artist: 'The Beatles',
  album: 'Rubber Soul',
  duration_seconds: 164,
  artwork_key: 'box',
};

const DETAILS: LibraryDetails = {
  albumFavorite: null,
  albumRating: 4,
  ratingSource: 'album',
  trackHeart: 'favorite',
  quality: { source: 'library', format: 'Flac', sampleRate: 96000, bitDepth: 24 },
  disc: { number: 1, count: 4, title: 'New Stereo Mix', artworkKey: 'disc1' },
};

describe('BoxsetLayout', () => {
  let app: App<Element> | null;
  let host: HTMLDivElement;
  const track = shallowRef<Track>(BOX_SET);
  const library = shallowRef<LibraryDetails | null>(null);

  beforeEach(() => {
    app = null;
    host = document.createElement('div');
    document.body.append(host);
    track.value = BOX_SET;
    library.value = DETAILS;
  });

  afterEach(() => {
    app?.unmount();
    host.remove();
  });

  function mount() {
    app = createApp({
      render: () => h(BoxsetLayout, {
        track: track.value,
        state: 'playing',
        isPlaying: true,
        playback: { percent: ref(0.3), elapsed: ref('0:49'), duration: ref('2:44') },
        artworkUrl: `/api/artwork/${track.value.artwork_key}`,
        zoneName: 'Living Room',
        background: 'black',
      }),
    });
    app.provide(PLAYBACK_CONTEXT, { upNext: ref(null), previous: ref(null), library });
    app.mount(host);
  }

  const src = (selector: string) => host.querySelector<HTMLImageElement>(selector)?.getAttribute('src') ?? null;
  const text = (selector: string) => host.querySelector(selector)?.textContent ?? null;

  it('shows the disc cover, the disc line, the badge, and the box set cover under the details', () => {
    mount();
    expect(src('img.artwork')).toBe('/api/artwork/disc1');
    expect(src('[data-testid="box-cover"]')).toBe('/api/artwork/box');
    expect(host.querySelector('.artwork-container [data-testid="box-cover"]')).toBeNull();
    expect(text('[data-testid="disc-title"]')).toBe('Disc 1 · New Stereo Mix');
    expect(text('.zone-indicator [data-testid="quality-badge"]')).toBe('Library · FLAC 24-bit / 96 kHz');
    expect(host.querySelector('.album-rating-metadata')).toBeNull();
    expect(host.querySelector('.track-favorite-icon')).toBeNull();
  });

  it('looks like Detailed with the badge for a single-disc album', () => {
    library.value = { ...DETAILS, disc: undefined };
    mount();
    expect(src('img.artwork')).toBe('/api/artwork/box');
    expect(host.querySelector('[data-testid="box-cover"]')).toBeNull();
    expect(host.querySelector('[data-testid="disc-title"]')).toBeNull();
    expect(text('[data-testid="quality-badge"]')).toBe('Library · FLAC 24-bit / 96 kHz');
  });

  it('names a disc without its own cover and keeps the album cover', () => {
    library.value = { ...DETAILS, disc: { number: 3, count: 4, title: null, artworkKey: null } };
    mount();
    expect(src('img.artwork')).toBe('/api/artwork/box');
    expect(host.querySelector('[data-testid="box-cover"]')).toBeNull();
    expect(text('[data-testid="disc-title"]')).toBe('Disc 3 of 4');
  });

  it('keeps the disc cover while the next track of the same album is read, but not for another album', async () => {
    mount();
    library.value = null;
    track.value = { ...BOX_SET, title: 'Think for Yourself' };
    await nextTick();
    expect(src('img.artwork')).toBe('/api/artwork/disc1');
    expect(host.querySelector('[data-testid="quality-badge"]')).toBeNull();

    track.value = { ...BOX_SET, title: 'Taxman', album: 'Revolver', artwork_key: 'revolver' };
    await nextTick();
    expect(src('img.artwork')).toBe('/api/artwork/revolver');
    expect(host.querySelector('[data-testid="disc-title"]')).toBeNull();
  });

  it('lets the carried-over disc go when reads keep failing', async () => {
    vi.useFakeTimers();
    try {
      mount();
      library.value = null;
      track.value = { ...BOX_SET, title: 'Think for Yourself' };
      await nextTick();
      expect(src('img.artwork')).toBe('/api/artwork/disc1');

      vi.advanceTimersByTime(4_000);
      await nextTick();
      expect(src('img.artwork')).toBe('/api/artwork/box');
      expect(host.querySelector('[data-testid="disc-title"]')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows nothing extra without library details', () => {
    library.value = null;
    mount();
    expect(src('img.artwork')).toBe('/api/artwork/box');
    expect(host.querySelector('[data-testid="quality-badge"]')).toBeNull();
    expect(host.querySelector('[data-testid="disc-title"]')).toBeNull();
  });

  it("retries the disc's cover after it fails to load", async () => {
    const probes: Array<{ src: string; onload: (() => void) | null }> = [];
    vi.stubGlobal('Image', class {
      src = '';
      onload: (() => void) | null = null;
      constructor() { probes.push(this); }
    });
    try {
      mount();
      host.querySelector('img.artwork')!.dispatchEvent(new Event('error'));
      window.dispatchEvent(new Event('online'));
      const probe = probes.find(({ src }) => src === '/api/artwork/disc1?retry=1')!;
      probe.onload?.();
      await nextTick();
      expect(src('img.artwork')).toBe('/api/artwork/disc1?retry=1');
      expect(src('[data-testid="box-cover"]')).toBe('/api/artwork/box');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
