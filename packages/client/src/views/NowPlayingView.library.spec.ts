import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, nextTick, type App } from 'vue';
import NowPlayingView from './NowPlayingView.vue';

const { saveLayoutPreference, updateMetadata, subscribeToZone, wsStateHolder, libraryHolder, settingsHolder, layoutHolder, idleHolder } = vi.hoisted(() => ({
  saveLayoutPreference: vi.fn(),
  updateMetadata: vi.fn(),
  subscribeToZone: vi.fn(),
  wsStateHolder: { current: undefined as unknown },
  libraryHolder: { getNowPlaying: undefined as undefined | (() => unknown), details: undefined as unknown },
  settingsHolder: { onRemoteSettings: undefined as undefined | ((settings: Record<string, unknown>) => void) },
  layoutHolder: { current: undefined as unknown },
  idleHolder: { current: undefined as unknown },
}));

vi.mock('../composables/useWebSocket', async () => {
  const { ref } = await import('vue');
  return { useWebSocket: (options: { onRemoteSettings?: (settings: Record<string, unknown>) => void }) => {
    settingsHolder.onRemoteSettings = options.onRemoteSettings;
    const state = ref({
      connected: true,
      roonConnected: true,
      roonEnabled: false,
      friendlyName: 'test-screen',
      zones: [{ id: 'zone', display_name: 'Test Zone' }],
      nowPlaying: { zone_id: 'zone', state: 'playing', track: { title: 'Girl', artist: 'The Beatles', album: 'Rubber Soul', duration_seconds: 153, artwork_key: 'box' }, seek_position: 0 },
      clients: [],
      displaySettings: {
        fontScale: 1,
        artworkScale: 100,
        idleMode: 'layout',
        idleLayout: 'cover',
        idleDelayMinutes: 1,
        nightDimmingEnabled: false,
        nightDimmingStart: '22:00',
        nightDimmingEnd: '07:00',
        nightBrightness: 30,
      },
    });
    wsStateHolder.current = state;
    return { state, subscribeToZone, updateMetadata };
  } };
});
vi.mock('../composables/usePreferences', async () => {
  const { ref } = await import('vue');
  return { usePreferences: () => ({
    preferredZone: ref(null),
    layout: (layoutHolder.current = ref('boxset')),
    font: ref('system'),
    background: ref('black'),
    scene: ref('halo'),
    visualizerRenderScale: ref(0.75),
    enabledLayouts: ref(null),
    saveZonePreference: vi.fn(),
    saveLayoutPreference,
    saveFontPreference: vi.fn(),
    saveBackgroundPreference: vi.fn(),
    saveEnabledLayoutsPreference: vi.fn(),
    loadPreferences: vi.fn(),
    reapplyUrlParams: vi.fn(),
  }) };
});
vi.mock('../composables/useSmartIdle', async () => {
  const { computed, ref } = await import('vue');
  return { useSmartIdle: () => {
    const isIdle = ref(false);
    idleHolder.current = isIdle;
    return { isIdle, wake: () => false, nightDimmingActive: ref(false), dimOpacity: computed(() => 1) };
  } };
});
vi.mock('../composables/useFontLoader', () => ({
  useFontLoader: () => ({ getFontFamily: () => 'sans-serif' }),
}));
vi.mock('qrcode', () => ({ default: { toDataURL: vi.fn().mockResolvedValue('') } }));
vi.mock('../components/ZonePicker.vue', async () => {
  const { defineComponent } = await import('vue');
  return { default: defineComponent(() => () => null) };
});
vi.mock('../composables/useLibraryContext', async () => {
  const { shallowRef } = await import('vue');
  return { useLibraryContext: (getNowPlaying: () => unknown) => {
    libraryHolder.getNowPlaying = getNowPlaying;
    return shallowRef(libraryHolder.details);
  } };
});
vi.mock('../components/NowPlaying.vue', async () => {
  const { defineComponent, h, inject } = await import('vue');
  const { PLAYBACK_CONTEXT } = await import('../composables/playbackContext');
  return { default: defineComponent({
    setup() {
      const context = inject(PLAYBACK_CONTEXT);
      return () => h('pre', { class: 'library' }, JSON.stringify(context?.library.value ?? null));
    },
  }) };
});

const DETAILS = {
  albumFavorite: true,
  albumRating: 4.5,
  ratingSource: 'profile',
  trackHeart: 'favorite',
  quality: { source: 'library', format: 'Flac', sampleRate: 96000, bitDepth: 24 },
  disc: { number: 2, count: 4, title: null, artworkKey: 'disc2' },
};

describe('NowPlayingView library details', () => {
  let app: App;
  let host: HTMLDivElement;

  beforeEach(() => {
    libraryHolder.details = DETAILS;
    host = document.createElement('div');
    document.body.append(host);
    app = createApp(NowPlayingView);
    app.mount(host);
  });

  afterEach(() => {
    app.unmount();
    host.remove();
  });

  const provided = () => JSON.parse(host.querySelector('.library')!.textContent!);

  it('keeps Box Set reading library details when ratings and favorites are hidden, without them', async () => {
    settingsHolder.onRemoteSettings!({ showRatingMetadata: false });
    await nextTick();
    expect(libraryHolder.getNowPlaying!()).not.toBeNull();
    expect(provided()).toEqual({
      ...DETAILS, albumFavorite: null, albumRating: null, ratingSource: null, trackHeart: null,
    });
  });

  it('reads them for Box Set as the idle layout when ratings are hidden and another layout is saved', async () => {
    (layoutHolder.current as { value: string }).value = 'detailed';
    const ws = wsStateHolder.current as { value: { displaySettings: Record<string, unknown> } };
    ws.value = { ...ws.value, displaySettings: { ...ws.value.displaySettings, idleLayout: 'boxset' } };
    settingsHolder.onRemoteSettings!({ showRatingMetadata: false });
    await nextTick();
    expect(libraryHolder.getNowPlaying!()).toBeNull();

    (idleHolder.current as { value: boolean }).value = true;
    await nextTick();
    expect(libraryHolder.getNowPlaying!()).not.toBeNull();
  });

  it('stops reading them for other layouts when ratings and favorites are hidden', async () => {
    expect(provided()).toEqual(DETAILS);
    (layoutHolder.current as { value: string }).value = 'detailed';
    settingsHolder.onRemoteSettings!({ showRatingMetadata: false });
    await nextTick();
    expect(libraryHolder.getNowPlaying!()).toBeNull();
  });
});
