import { createApp, h, ref, type Component } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BackgroundType, Track } from '@roon-screen-cover/shared';
import { DYNAMIC_BACKGROUND_TYPES } from '../utils/backgrounds';
import AlbumWallLayout from './AlbumWallLayout.vue';
import BasicLayout from './BasicLayout.vue';
import DetailedLayout from './DetailedLayout.vue';
import FactsCarouselLayout from './FactsCarouselLayout.vue';
import FactsColumnsLayout from './FactsColumnsLayout.vue';
import FactsOverlayLayout from './FactsOverlayLayout.vue';
import MinimalLayout from './MinimalLayout.vue';

const fixtures = vi.hoisted(() => ({
  mode: 'dark' as 'light' | 'dark',
}));

vi.mock('../composables/useColorExtraction', () => ({
  useColorExtraction: () => {
    const light = fixtures.mode === 'light';
    const shade = light ? '26, 26, 26' : '255, 255, 255';
    const colors = {
      background: light ? '#eeeeee' : '#222222',
      text: light ? '#1a1a1a' : '#ffffff',
      textSecondary: `rgba(${shade}, 0.8)`,
      textTertiary: `rgba(${shade}, 0.6)`,
      mode: fixtures.mode,
    };
    return {
      colors: ref(colors),
      vibrantGradient: ref({ ...colors, center: colors.background, edge: '#777777', ready: true }),
      palette: ref({ paletteCSS: [colors.background, '#777777'] }),
    };
  },
}));

vi.mock('../composables/useFacts', () => ({
  useFacts: () => ({
    facts: ref([]),
    currentFactIndex: ref(0),
    currentFact: ref(null),
    currentFactSources: ref([]),
    isLoading: ref(false),
    error: ref(null),
  }),
}));

const track: Track = {
  title: 'Current Track',
  artist: 'Artist',
  album: 'Album',
  artwork_key: 'cover',
  duration_seconds: 240,
};
const artworkUrl = '/api/artwork/cover';
const unmounts: (() => void)[] = [];

function mount(layout: Component, background: BackgroundType, extra = {}) {
  const host = document.createElement('div');
  const app = createApp({
    render: () => h(layout, {
      track,
      state: 'playing',
      isPlaying: true,
      playback: { percent: ref(25), elapsed: ref('1:00'), duration: ref('4:00') },
      artworkUrl,
      zoneName: 'Living Room',
      background,
      ...extra,
    }),
  });
  app.mount(host);
  unmounts.push(() => app.unmount());
  return host.firstElementChild as HTMLElement;
}

afterEach(() => {
  unmounts.splice(0).forEach(unmount => unmount());
  fixtures.mode = 'dark';
});

describe.each([
  ['Detailed', DetailedLayout],
  ['Facts Columns', FactsColumnsLayout],
] as const)('%s dynamic backgrounds', (_name, layout) => {
  it.each(['gradient-mesh', 'blur-subtle'] as const)('sets palette contrast for %s', (background) => {
    for (const mode of ['light', 'dark'] as const) {
      fixtures.mode = mode;
      const root = mount(layout, background);
      const light = mode === 'light';
      expect(root.classList.contains('dynamic-background')).toBe(true);
      expect(root.style.getPropertyValue('--text-color')).toBe(light ? '#1a1a1a' : '#ffffff');
      expect(root.style.getPropertyValue('--text-secondary')).toBe(light ? 'rgba(26, 26, 26, 0.8)' : 'rgba(255, 255, 255, 0.8)');
      expect(root.style.getPropertyValue('--text-tertiary')).toBe(light ? 'rgba(26, 26, 26, 0.6)' : 'rgba(255, 255, 255, 0.6)');
      expect(root.style.getPropertyValue('--progress-bar-bg')).toBe(light ? 'rgba(26, 26, 26, 0.15)' : 'rgba(255, 255, 255, 0.2)');
      expect(root.style.getPropertyValue('--progress-bar-fill')).toBe(light ? 'rgba(26, 26, 26, 0.7)' : 'rgba(255, 255, 255, 0.9)');
    }
  });
});

describe('Basic backgrounds', () => {
  it.each([
    ['black', 'dark', 'rgb(0, 0, 0)', '#ffffff'],
    ['white', 'dark', 'rgb(255, 255, 255)', '#000000'],
    ['dominant', 'light', 'rgb(238, 238, 238)', '#000000'],
    ['dominant', 'dark', 'rgb(34, 34, 34)', '#ffffff'],
    ['blur-grain', 'light', 'rgb(0, 0, 0)', '#ffffff'],
    ['gradient-linear', 'light', 'rgb(0, 0, 0)', '#ffffff'],
  ] as const)('renders %s with the %s palette', (background, mode, color, text) => {
    fixtures.mode = mode;
    const root = mount(BasicLayout, background);
    expect(root.className).toBe('basic-layout');
    expect(root.style.backgroundColor).toBe(color);
    expect(root.style.color).toBe(text === '#000000' ? 'rgb(0, 0, 0)' : 'rgb(255, 255, 255)');
    expect(root.style.getPropertyValue('--progress-bar-fill')).toBe(text);
  });
});

describe('Minimal backgrounds', () => {
  it.each(['black', 'white', 'dominant', 'gradient-linear', 'gradient-radial'] as const)(
    'keeps the classic artwork and overlay for %s',
    (background) => {
      const root = mount(MinimalLayout, background);
      expect(root.classList.contains('dynamic-background')).toBe(false);
      expect(root.querySelector('.artwork-background img')?.getAttribute('src')).toBe(artworkUrl);
      expect(root.querySelector('.overlay h1')?.textContent).toBe(track.title);
      expect(root.querySelector<HTMLElement>('.overlay .progress-fill')?.style.transform).toBe('scaleX(0.25)');
    },
  );

  it.each(DYNAMIC_BACKGROUND_TYPES)('keeps the artwork effects and shared overlay for %s', (background) => {
    const root = mount(MinimalLayout, background);
    expect(root.classList.contains('dynamic-background')).toBe(true);
    expect(root.querySelector('.gradient-layer, img.artwork-bg')).not.toBeNull();
    expect(root.querySelector('.artwork-background')).toBeNull();
    expect(root.querySelector('.overlay h1')?.textContent).toBe(track.title);
    expect(root.querySelector<HTMLElement>('.overlay .progress-fill')?.style.transform).toBe('scaleX(0.25)');
  });

  it('keeps the classic placeholder and no-playback state without artwork', () => {
    const root = mount(MinimalLayout, 'black', { artworkUrl: null, track: null });
    expect(root.querySelector('.artwork-background .artwork-placeholder')).not.toBeNull();
    expect(root.querySelector('.overlay .no-playback')?.textContent).toBe('No playback');
  });
});

describe('fixed backgrounds', () => {
  it.each(['white', 'dominant', 'gradient-mesh'] as const)('keeps Gallery neutral for %s', (background) => {
    fixtures.mode = 'light';
    const root = mount(AlbumWallLayout, background, { galleryOnly: true });
    expect(root.className).toBe('album-gallery-layout');
    expect(root.style.backgroundColor).toBe('rgb(0, 0, 0)');
    expect(root.style.getPropertyValue('--text-color')).toBe('#ffffff');
  });

  it('still applies a configured background in Wall mode', () => {
    const root = mount(AlbumWallLayout, 'white');
    expect(root.className).toBe('album-wall-layout');
    expect(root.style.backgroundColor).toBe('rgb(255, 255, 255)');
  });

  it.each([
    ['Facts Overlay', FactsOverlayLayout],
    ['Facts Carousel', FactsCarouselLayout],
  ] as const)('leaves %s artwork and styling unchanged by the setting', (_name, layout) => {
    const classic = mount(layout, 'black');
    expect(classic.querySelector('.artwork-background img')?.getAttribute('src')).toBe(artworkUrl);
    expect(mount(layout, 'blur-grain').outerHTML).toBe(classic.outerHTML);
  });
});
