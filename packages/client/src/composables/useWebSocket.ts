import { ref, shallowRef, unref, onMounted, onUnmounted, type Ref } from 'vue';
import { DEFAULT_DISPLAY_SETTINGS } from '@roon-screen-cover/shared';
import type {
  ServerMessage,
  ClientMessage,
  ClientMetadataMessage,
  Zone,
  NowPlaying,
  LayoutType,
  FontType,
  BackgroundType,
  ClientMetadata,
  DisplaySettings,
  RecentAlbum,
  AudioSignalFrame,
  QueueTrack,
} from '@roon-screen-cover/shared';
import { useClientId } from './useClientId';

export interface WebSocketState {
  connected: boolean;
  roonConnected: boolean;
  roonEnabled: boolean;
  friendlyName: string | null;
  zones: Zone[];
  nowPlaying: NowPlaying | null;
  albumHistory: RecentAlbum[];
  // Admin-only state
  clients: ClientMetadata[];
  // Display settings
  displaySettings: DisplaySettings;
}

export interface RemoteSettingsHandler {
  onRemoteSettings?: (settings: {
    layout?: LayoutType;
    font?: FontType;
    background?: BackgroundType;
    fontScaleOverride?: number | null;
    artworkScaleOverride?: number | null;
    enabledLayouts?: LayoutType[] | null;
    lockInteractions?: boolean;
    showRatingMetadata?: boolean;
    zoneId?: string;
    zoneName?: string;
  }) => void;
}

const RECONNECT_DELAYS = [1000, 2000, 4000, 8000, 16000, 30000];

export interface UseWebSocketOptions {
  isAdmin?: boolean;
  layout?: Ref<LayoutType>;
  font?: Ref<FontType>;
  background?: Ref<BackgroundType>;
  zoneId?: Ref<string | null>;
  zoneName?: Ref<string | null>;
  audioSignal?: boolean | Readonly<Ref<boolean>>;
  includeQueue?: boolean;
  onRemoteSettings?: (settings: {
    layout?: LayoutType;
    font?: FontType;
    background?: BackgroundType;
    fontScaleOverride?: number | null;
    artworkScaleOverride?: number | null;
    enabledLayouts?: LayoutType[] | null;
    lockInteractions?: boolean;
    showRatingMetadata?: boolean;
    zoneId?: string;
    zoneName?: string;
  }) => void;
}

export function useWebSocket(options: UseWebSocketOptions = {}) {
  const clientId = useClientId();
  const audioSignal = shallowRef<AudioSignalFrame | null>(null);
  const upNext = shallowRef<QueueTrack[] | null>(null);

  const state = ref<WebSocketState>({
    connected: false,
    roonConnected: false,
    roonEnabled: true,
    friendlyName: null,
    zones: [],
    nowPlaying: null,
    albumHistory: [],
    clients: [],
    displaySettings: { ...DEFAULT_DISPLAY_SETTINGS },
  });

  let ws: WebSocket | null = null;
  let reconnectAttempt = 0;
  let reconnectTimeout: number | null = null;
  let subscribedZoneId: string | null = null;
  let subscribedZoneName: string | null = null;
  let audioSignalExpiry: number | null = null;

  function requestsAudioSignal(): boolean {
    return unref(options.audioSignal) === true;
  }

  function clearAudioSignal(): void {
    if (audioSignalExpiry !== null) {
      window.clearTimeout(audioSignalExpiry);
      audioSignalExpiry = null;
    }
    audioSignal.value = null;
  }

  function setAudioSignal(frame: AudioSignalFrame): void {
    if (audioSignalExpiry !== null) window.clearTimeout(audioSignalExpiry);
    audioSignal.value = frame;
    audioSignalExpiry = window.setTimeout(clearAudioSignal, 1000);
  }

  function getWebSocketUrl(): string {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const adminParam = options.isAdmin ? '?admin=true' : '';
    return `${protocol}//${window.location.host}/ws${adminParam}`;
  }

  function sendMetadata(): void {
    if (ws?.readyState !== WebSocket.OPEN) return;

    const metadata: ClientMetadataMessage = {
      type: 'client_metadata',
      clientId,
      layout: options.layout?.value || 'detailed',
      font: options.font?.value || 'system',
      background: options.background?.value || 'black',
      zoneId: subscribedZoneId,
      zoneName: subscribedZoneName,
      userAgent: navigator.userAgent,
      isAdmin: options.isAdmin,
      ...(requestsAudioSignal() ? { audioSignal: true } : {}),
    };

    ws.send(JSON.stringify(metadata));
  }

  function connect(): void {
    if (ws?.readyState === WebSocket.OPEN) {
      return;
    }

    const url = getWebSocketUrl();
    console.log(`[WS] Connecting to ${url}`);
    ws = new WebSocket(url);

    ws.onopen = () => {
      console.log('[WS] Connected');
      state.value.connected = true;
      reconnectAttempt = 0;

      // Send initial metadata
      sendMetadata();

      // Re-subscribe to zone if we had one
      if (subscribedZoneId) {
        subscribeToZone(subscribedZoneId, subscribedZoneName || undefined);
      }
    };

    ws.onclose = () => {
      console.log('[WS] Disconnected');
      state.value.connected = false;
      clearAudioSignal();
      clearPlaybackContext();
      ws = null;
      scheduleReconnect();
    };

    ws.onerror = (error) => {
      console.error('[WS] Error:', error);
    };

    ws.onmessage = (event) => {
      handleMessage(event.data);
    };
  }

  function scheduleReconnect(): void {
    if (reconnectTimeout) {
      return;
    }

    const delay = RECONNECT_DELAYS[Math.min(reconnectAttempt, RECONNECT_DELAYS.length - 1)];
    console.log(`[WS] Reconnecting in ${delay}ms (attempt ${reconnectAttempt + 1})`);

    reconnectTimeout = window.setTimeout(() => {
      reconnectTimeout = null;
      reconnectAttempt++;
      connect();
    }, delay);
  }

  function handleMessage(data: string): void {
    try {
      const message = JSON.parse(data) as ServerMessage;

      switch (message.type) {
        case 'connection':
          state.value.roonConnected = message.roon_connected;
          state.value.roonEnabled = message.roon_enabled ?? true;
          if (message.friendly_name) {
            state.value.friendlyName = message.friendly_name;
          }
          break;

        case 'zones':
          state.value.zones = message.zones;
          if (!message.zones.some(({ id }) => id === subscribedZoneId)) clearPlaybackContext();
          break;

        case 'now_playing':
          if (message.zone_id === subscribedZoneId) {
            state.value.nowPlaying = {
              zone_id: message.zone_id,
              state: message.state,
              track: message.track,
              seek_position: message.seek_position,
              ...(message.previous_track ? { previous_track: message.previous_track } : {}),
            };
            if (message.state !== 'playing') clearAudioSignal();
          }
          break;

        case 'queue':
          if (options.includeQueue && message.zone_id === subscribedZoneId) {
            upNext.value = message.tracks;
          }
          break;

        case 'audio_signal':
          if (
            requestsAudioSignal()
            && message.zone_id === subscribedZoneId
            && state.value.nowPlaying?.zone_id === message.zone_id
            && state.value.nowPlaying.state === 'playing'
          ) {
            setAudioSignal(message.signal);
          }
          break;

        case 'album_history':
          if (message.zone_id === subscribedZoneId) {
            state.value.albumHistory = [...message.albums];
          }
          break;

        case 'seek':
          if (state.value.nowPlaying && state.value.nowPlaying.zone_id === message.zone_id) {
            state.value.nowPlaying.seek_position = message.seek_position;
          }
          break;

        case 'error':
          console.error('[WS] Server error:', message.message);
          break;

        // Admin-only messages
        case 'clients_list':
          state.value.clients = message.clients;
          break;

        case 'client_connected':
          state.value.clients = [...state.value.clients, message.client];
          break;

        case 'client_disconnected':
          state.value.clients = state.value.clients.filter((c) => c.clientId !== message.clientId);
          break;

        case 'client_updated':
          state.value.clients = state.value.clients.map((c) =>
            c.clientId === message.client.clientId ? message.client : c
          );
          break;

        // Remote settings from admin
        case 'remote_settings':
          console.log('[WS] Received remote settings:', message);
          if (options.onRemoteSettings) {
            options.onRemoteSettings({
              layout: message.layout,
              font: message.font,
              background: message.background,
              fontScaleOverride: message.fontScaleOverride,
              artworkScaleOverride: message.artworkScaleOverride,
              enabledLayouts: message.enabledLayouts,
              lockInteractions: message.lockInteractions,
              showRatingMetadata: message.showRatingMetadata,
              zoneId: message.zoneId,
              zoneName: message.zoneName,
            });
          }
          break;

        // Display settings update
        case 'display_settings_update':
          state.value.displaySettings = message.settings;
          break;

        case 'client_reset':
          console.log('[WS] Received client reset — clearing all local state');
          localStorage.removeItem('roon-screen-cover:device-id');
          localStorage.removeItem('roon-screen-cover:zone');
          localStorage.removeItem('roon-screen-cover:layout');
          localStorage.removeItem('roon-screen-cover:font');
          localStorage.removeItem('roon-screen-cover:background');
          localStorage.removeItem('roon-screen-cover:scene');
          localStorage.removeItem('roon-screen-cover:lock-interactions');
          window.location.reload();
          break;
      }
    } catch (error) {
      console.error('[WS] Failed to parse message:', error);
    }
  }

  function send(message: ClientMessage): void {
    if (ws?.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(message));
    }
  }

  function clearPlaybackContext(): void {
    upNext.value = null;
    if (state.value.nowPlaying) delete state.value.nowPlaying.previous_track;
  }

  function subscribeToZone(zoneId: string, zoneName?: string): void {
    if (subscribedZoneId !== zoneId) {
      state.value.nowPlaying = null;
      state.value.albumHistory = [];
      clearAudioSignal();
      clearPlaybackContext();
    }
    subscribedZoneId = zoneId;
    subscribedZoneName = zoneName || null;
    send({
      type: 'subscribe',
      zone_id: zoneId,
      ...(options.includeQueue ? { include_queue: true } : {}),
    });
    // Update metadata to reflect zone change
    sendMetadata();
  }

  function unsubscribe(): void {
    subscribedZoneId = null;
    subscribedZoneName = null;
    state.value.nowPlaying = null;
    state.value.albumHistory = [];
    clearAudioSignal();
    clearPlaybackContext();
    send({ type: 'unsubscribe' });
    // Update metadata to reflect zone change
    sendMetadata();
  }

  function updateMetadata(): void {
    if (!requestsAudioSignal()) clearAudioSignal();
    sendMetadata();
  }

  function disconnect(): void {
    clearAudioSignal();
    clearPlaybackContext();
    if (reconnectTimeout) {
      clearTimeout(reconnectTimeout);
      reconnectTimeout = null;
    }
    if (ws) {
      ws.onclose = null;
      ws.onmessage = null;
      ws.close();
      ws = null;
    }
    state.value.connected = false;
  }

  onMounted(() => {
    connect();
  });

  onUnmounted(() => {
    disconnect();
  });

  return {
    state,
    audioSignal,
    upNext,
    clientId,
    subscribeToZone,
    unsubscribe,
    updateMetadata,
    connect,
    disconnect,
  };
}
