import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, nextTick, ref, shallowRef, unref, type App, type Ref } from 'vue';
import NowPlayingView from './NowPlayingView.vue';

const socketMock = vi.hoisted(() => ({
  onRemoteSettings: undefined as ((settings: {
    zoneId?: string;
    zoneName?: string;
    scene?: unknown;
    visualizerRenderScale?: unknown;
  }) => void) | undefined,
  subscribeToZone: vi.fn(),
  audioSignalRequested: false as boolean | Readonly<Ref<boolean>>,
  scene: undefined as Readonly<Ref<string>> | undefined,
  renderScale: undefined as Readonly<Ref<number | null>> | undefined,
}));

const wsAudioSignal = shallowRef(null);

const wsState = ref({
  connected: false,
  roonConnected: false,
  roonEnabled: false,
  friendlyName: null,
  zones: [] as Array<{ id: string; display_name: string }>,
  nowPlaying: null,
  albumHistory: [],
  clients: [],
  displaySettings: { fontScale: 1, artworkScale: 100 },
});

vi.mock('../composables/useWebSocket', () => ({
  useWebSocket: (options: {
    onRemoteSettings?: typeof socketMock.onRemoteSettings;
    audioSignal?: boolean | Readonly<Ref<boolean>>;
    scene?: Readonly<Ref<string>>;
    visualizerRenderScale?: Readonly<Ref<number | null>>;
  }) => {
    socketMock.onRemoteSettings = options.onRemoteSettings;
    socketMock.audioSignalRequested = options.audioSignal ?? false;
    socketMock.scene = options.scene;
    socketMock.renderScale = options.visualizerRenderScale;
    return {
      state: wsState,
      audioSignal: wsAudioSignal,
      subscribeToZone: socketMock.subscribeToZone,
      updateMetadata: vi.fn(),
    };
  },
}));

vi.mock('qrcode', () => ({
  default: { toDataURL: vi.fn().mockResolvedValue('data:image/png;base64,test') },
}));

describe('NowPlayingView URL zone priority', () => {
  let app: App<Element> | null = null;

  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('roon-screen-cover:zone', 'Stored room');
    window.history.replaceState({}, '', '/?zone=url-zone');
    socketMock.subscribeToZone.mockReset();
    socketMock.onRemoteSettings = undefined;
    socketMock.audioSignalRequested = false;
    wsState.value = {
      connected: false,
      roonConnected: false,
      roonEnabled: false,
      friendlyName: null,
      zones: [],
      nowPlaying: null,
      albumHistory: [],
      clients: [],
      displaySettings: { fontScale: 1, artworkScale: 100 },
    };
  });

  afterEach(() => {
    app?.unmount();
    app = null;
    window.history.replaceState({}, '', '/');
  });

  it('keeps a valid URL zone when stored remote settings replay after zones load', async () => {
    app = createApp(NowPlayingView);
    app.mount(document.createElement('div'));

    wsState.value.connected = true;
    wsState.value.zones = [
      { id: 'stored-zone', display_name: 'Stored room' },
      { id: 'url-zone', display_name: 'URL room' },
    ];
    await nextTick();

    expect(socketMock.subscribeToZone).toHaveBeenLastCalledWith('url-zone', 'URL room');
    socketMock.subscribeToZone.mockClear();

    socketMock.onRemoteSettings?.({ zoneId: 'stored-zone', zoneName: 'Stored room' });

    expect(socketMock.subscribeToZone).toHaveBeenCalledTimes(1);
    expect(socketMock.subscribeToZone).toHaveBeenLastCalledWith('url-zone', 'URL room');
  });

  it.each([
    ['/?layout=visualizer', 'liquid', 0.75],
    ['/?layout=visualizer&scene=halo&renderScale=1', 'halo', 1],
  ])('validates remote visualizer preferences and preserves URL overrides (%s)', (url, scene, scale) => {
    window.history.replaceState({}, '', url);
    app = createApp(NowPlayingView);
    app.mount(document.createElement('div'));

    socketMock.onRemoteSettings?.({ scene: 'liquid', visualizerRenderScale: 0.75 });
    expect(socketMock.scene?.value).toBe(scene);
    expect(socketMock.renderScale?.value).toBe(scale);

    socketMock.onRemoteSettings?.({ scene: 'invalid', visualizerRenderScale: '0.5' });
    expect(socketMock.scene?.value).toBe(scene);
    expect(socketMock.renderScale?.value).toBe(scale);

    socketMock.onRemoteSettings?.({ visualizerRenderScale: null });
    expect(socketMock.renderScale?.value).toBe(scale === 1 ? 1 : null);
  });

  it.each([
    ['/?signal=stereo', true],
    ['/?signal=spectrum', true],
    ['/?layout=vu', true],
    ['/?layout=spectrum', true],
    ['/?layout=visualizer', true],
    ['/?scene=halo', false],
    ['/?layout=ambient', false],
    ['/?signal=unknown', false],
  ])('opts into audio frames when the display URL needs them (%s)', (url, expected) => {
    window.history.replaceState({}, '', url);
    app = createApp(NowPlayingView);
    app.mount(document.createElement('div'));

    expect(unref(socketMock.audioSignalRequested)).toBe(expected);
  });
});
