import RoonApi from 'node-roon-api';
import RoonApiTransport from 'node-roon-api-transport';
import RoonApiImage from 'node-roon-api-image';
import RoonApiStatus from 'node-roon-api-status';
import { EventEmitter } from 'events';
import fs from 'fs';
import path from 'path';
import type { Zone, NowPlaying, Track, PlaybackState, QueueTrack, PreviousTrack } from '@roon-screen-cover/shared';
import type { RoonLibraryTarget } from './roonLibrary.js';
import { logger } from './logger.js';

const DATA_DIR = process.env.DATA_DIR || './config';

// Type definitions for Roon API (not provided by the package)
interface RoonCore {
  core_id: string;
  display_name: string;
  display_version: string;
  services: {
    RoonApiTransport?: RoonApiTransport;
    RoonApiImage?: RoonApiImage;
  };
  moo?: { transport?: { host?: unknown; port?: unknown } };
}

interface RoonNowPlaying {
  one_line?: { line1: string };
  two_line?: { line1: string; line2: string };
  three_line?: { line1: string; line2: string; line3: string };
  length?: number;
  seek_position?: number;
  image_key?: string;
}

interface RoonZoneState {
  zone_id: string;
  display_name: string;
  state: 'playing' | 'paused' | 'loading' | 'stopped';
  now_playing?: RoonNowPlaying;
  seek_position?: number;
  outputs?: Array<{ output_id: string; display_name: string }>;
}

interface RoonQueueItem {
  queue_item_id?: number;
  length?: number;
  one_line?: { line1: string };
  two_line?: { line1: string; line2?: string };
  three_line?: { line1: string; line2?: string };
}

type QueueChange =
  | { operation: 'insert'; index: number; items: RoonQueueItem[] }
  | { operation: 'remove'; index: number; count: number };
type QueueHandle = { unsubscribe(): void };
type QueueListener = (tracks: QueueTrack[] | null) => void;
type QueueTransport = RoonApiTransport & {
  subscribe_queue(
    zoneId: string,
    maxItems: number,
    callback: (command: string | false, data?: { items?: RoonQueueItem[]; changes?: QueueChange[] }) => void,
  ): QueueHandle;
};

interface QueueSubscriptionState {
  listeners: Set<QueueListener>;
  items: RoonQueueItem[] | null;
  handle: QueueHandle | null;
  generation: number;
  starting: boolean;
  retryTimer: NodeJS.Timeout | null;
  retries: number;
}

interface ObservedPlaybackState {
  current: Track;
  previous?: PreviousTrack;
}

const ROON_QUEUE_ITEM_LIMIT = 3;
const UP_NEXT_LIMIT = 2;
const QUEUE_RETRY_DELAYS_MS = [250, 500, 1000];

export interface RoonClientEvents {
  zones: (zones: Zone[]) => void;
  now_playing: (nowPlaying: NowPlaying) => void;
  seek: (zoneId: string, position: number) => void;
  connected: () => void;
  disconnected: () => void;
}

export class RoonClient extends EventEmitter {
  private roon: typeof RoonApi.prototype;
  private core: RoonCore | null = null;
  private connectionGeneration = 0;
  private transport: QueueTransport | null = null;
  private image: RoonApiImage | null = null;
  private zones: Map<string, RoonZoneState> = new Map();
  private observedPlayback = new Map<string, ObservedPlaybackState>();
  private queueSubscriptions = new Map<string, QueueSubscriptionState>();
  private seekInterval: NodeJS.Timeout | null = null;

  constructor() {
    super();

    const roonStatePath = path.join(DATA_DIR, 'roonstate.json');

    this.roon = new RoonApi({
      extension_id: 'com.github.roon-now-playing',
      display_name: 'Roon Now Playing',
      display_version: '1.12.0',
      publisher: 'Arthur Soares',
      email: 'noreply@example.com',
      website: 'https://github.com/arthursoares/roon-now-playing',
      log_level: 'none',

      set_persisted_state: (state: Record<string, unknown>) => {
        try {
          fs.mkdirSync(path.dirname(roonStatePath), { recursive: true });
          fs.writeFileSync(roonStatePath, JSON.stringify(state, null, 2));
        } catch (e) {
          logger.error(`Failed to save Roon state: ${(e as Error).message}`);
        }
      },
      get_persisted_state: () => {
        try {
          const content = fs.readFileSync(roonStatePath, { encoding: 'utf8' });
          return JSON.parse(content);
        } catch {
          return {};
        }
      },

      core_paired: (core: RoonCore) => {
        logger.info(`Paired with Roon Core: ${core.display_name}`);
        this.connectionGeneration++;
        const replacingTransport = this.transport !== null;
        this.transport = null;
        this.zones.clear();
        this.observedPlayback.clear();
        this.stopSeekUpdates();
        if (replacingTransport) this.resetQueueSubscriptions(true);
        this.core = core;
        this.transport = (core.services.RoonApiTransport as QueueTransport | undefined) ?? null;
        this.image = core.services.RoonApiImage as RoonApiImage;

        this.subscribeToTransport();
        this.emit('connected');
      },

      core_unpaired: (core: RoonCore) => {
        if (core !== this.core) return;
        this.connectionGeneration++;
        logger.info(`Unpaired from Roon Core: ${core.display_name}`);
        this.core = null;
        this.transport = null;
        this.image = null;
        this.zones.clear();
        this.observedPlayback.clear();
        this.stopSeekUpdates();
        // The SDK may be closing the transport and cleaning up its requests.
        this.resetQueueSubscriptions(false);
        this.emit('disconnected');
        this.emit('zones', []);
      },
    });

    const svcStatus = new RoonApiStatus(this.roon);

    this.roon.init_services({
      required_services: [RoonApiTransport, RoonApiImage],
      provided_services: [svcStatus],
    });

    svcStatus.set_status('Ready', false);
  }

  start(): void {
    logger.info('Starting Roon discovery...');
    this.roon.start_discovery();
  }

  isConnected(): boolean {
    return this.core !== null;
  }

  getZones(): Zone[] {
    return Array.from(this.zones.values()).map((z) => ({
      id: z.zone_id,
      display_name: z.display_name,
    }));
  }

  getNowPlaying(zoneId: string): NowPlaying | null {
    const zone = this.zones.get(zoneId);
    if (!zone) return null;

    return this.mapZoneToNowPlaying(zone);
  }

  getAudioSignalOutputs(): Array<{ output_id: string; display_name: string; zone_id: string; zone_name: string }> {
    return Array.from(this.zones.values()).flatMap((zone) => (zone.outputs ?? []).map((output) => ({
      output_id: output.output_id,
      display_name: output.display_name,
      zone_id: zone.zone_id,
      zone_name: zone.display_name,
    })));
  }

  getPlayingZoneForOutput(outputId: string): string | null {
    for (const zone of this.zones.values()) {
      if (zone.state === 'playing' && zone.outputs?.some((output) => output.output_id === outputId)) {
        return zone.zone_id;
      }
    }
    return null;
  }

  /** Private read target; do not serialize Core identity to display clients. */
  getLibraryTarget(zoneId: string): RoonLibraryTarget | null {
    const core = this.core;
    const zone = this.zones.get(zoneId);
    const host = core?.moo?.transport?.host;
    const port = core?.moo?.transport?.port;
    if (!core?.core_id || typeof host !== 'string' || !host.trim() || !zone || zone.state === 'stopped') {
      return null;
    }

    const track = this.mapToTrack(zone.now_playing);
    const lines = zone.now_playing?.three_line;
    if (!track || !lines?.line1?.trim() || !lines.line3?.trim()) return null;

    const queueItemId = this.queueSubscriptions.get(zoneId)?.items?.[0]?.queue_item_id;
    return {
      host,
      coreId: core.core_id,
      connectionGeneration: this.connectionGeneration,
      zoneId,
      track,
      ...(typeof port === 'number' && Number.isSafeInteger(port) && port > 0 ? { port } : {}),
      ...(typeof queueItemId === 'number' && Number.isSafeInteger(queueItemId) && queueItemId >= 0
        ? { queueItemId }
        : {}),
    };
  }

  subscribeQueue(zoneId: string, listener: QueueListener): () => void {
    let subscription = this.queueSubscriptions.get(zoneId);
    if (!subscription) {
      subscription = {
        listeners: new Set(), items: null, handle: null, generation: 0, starting: false,
        retryTimer: null, retries: 0,
      };
      this.queueSubscriptions.set(zoneId, subscription);
    }

    // Each registration holds a reference, even if it uses the same callback.
    const registration: QueueListener = (tracks) => listener(tracks);
    subscription.listeners.add(registration);
    if (subscription.items !== null) {
      listener(this.mapQueueToUpNext(subscription.items));
    } else if (this.transport && this.zones.has(zoneId)) {
      this.startQueueSubscription(zoneId, subscription);
    } else {
      listener(null);
    }

    return () => {
      if (!subscription.listeners.delete(registration) || subscription.listeners.size > 0) return;
      this.queueSubscriptions.delete(zoneId);
      this.stopQueueSubscription(subscription);
    };
  }

  async getArtwork(imageKey: string): Promise<Buffer | null> {
    if (!this.image) {
      logger.warn('Image service not available');
      return null;
    }

    return new Promise((resolve) => {
      this.image!.get_image(imageKey, { scale: 'fit', width: 1000, height: 1000, format: 'image/jpeg' }, (error: Error | null, contentType: string, body: Buffer) => {
        if (error) {
          logger.error(`Failed to fetch artwork: ${error.message}`);
          resolve(null);
        } else {
          resolve(body);
        }
      });
    });
  }

  private subscribeToTransport(): void {
    const transport = this.transport;
    if (!transport) return;
    const generation = this.connectionGeneration;

    transport.subscribe_zones((cmd: string, data?: { zones?: RoonZoneState[]; zones_added?: RoonZoneState[]; zones_removed?: string[]; zones_changed?: RoonZoneState[]; zones_seek_changed?: Array<{ zone_id: string; seek_position: number }> }) => {
      if (generation !== this.connectionGeneration) return;
      logger.debug(`Transport event: ${cmd}`, {
        zones: data?.zones?.length,
        zones_added: data?.zones_added?.length,
        zones_removed: data?.zones_removed?.length,
        zones_changed: data?.zones_changed?.length,
      });

      if (!data) return; // Guard against undefined data (e.g., on disconnect)

      if (cmd === 'Subscribed' && data.zones) {
        this.zones.clear();
        for (const zone of data.zones) {
          this.zones.set(zone.zone_id, zone);
        }
        this.emitZones();
        this.emitAllNowPlaying();
        for (const zone of data.zones) this.startQueueForZone(zone.zone_id);
        this.startSeekUpdates();
      }

      if (cmd === 'Changed') {
        let zonesListChanged = false;

        // Handle explicitly added zones
        if (data.zones_added) {
          for (const zone of data.zones_added) {
            logger.info(`Zone added: ${zone.display_name} (${zone.zone_id})`);
            this.zones.set(zone.zone_id, zone);
            this.emit('now_playing', this.mapZoneToNowPlaying(zone));
            this.startQueueForZone(zone.zone_id);
          }
          zonesListChanged = true;
        }

        // Handle removed zones
        if (data.zones_removed) {
          for (const zoneId of data.zones_removed) {
            const zone = this.zones.get(zoneId);
            logger.info(`Zone removed: ${zone?.display_name || zoneId}`);
            this.zones.delete(zoneId);
            this.observedPlayback.delete(zoneId);
            const subscription = this.queueSubscriptions.get(zoneId);
            if (subscription) {
              this.stopQueueSubscription(subscription);
              this.emitQueue(subscription);
            }
          }
          zonesListChanged = true;
        }

        // Handle changed zones (may include new zones in some Roon versions)
        if (data.zones_changed) {
          for (const zone of data.zones_changed) {
            const existingZone = this.zones.get(zone.zone_id);
            const isNewZone = !existingZone;
            if (isNewZone) {
              logger.info(`Zone appeared via change: ${zone.display_name} (${zone.zone_id})`);
              zonesListChanged = true;
            } else if (zone.seek_position === undefined && existingZone.seek_position !== undefined) {
              // Preserve seek_position when not provided in zones_changed (e.g., volume changes)
              zone.seek_position = existingZone.seek_position;
            }
            this.zones.set(zone.zone_id, zone);
            this.emit('now_playing', this.mapZoneToNowPlaying(zone));
            if (isNewZone) this.startQueueForZone(zone.zone_id);
          }
        }

        // Emit updated zones list if the list changed
        if (zonesListChanged) {
          this.emitZones();
        }

        // Handle seek position changes
        if (data.zones_seek_changed) {
          for (const seekChange of data.zones_seek_changed) {
            const zone = this.zones.get(seekChange.zone_id);
            if (zone) {
              zone.seek_position = seekChange.seek_position;
              this.emit('seek', seekChange.zone_id, seekChange.seek_position);
            }
          }
        }
      }
    });
  }

  private startQueueForZone(zoneId: string): void {
    const subscription = this.queueSubscriptions.get(zoneId);
    if (subscription) this.startQueueSubscription(zoneId, subscription);
  }

  private startQueueSubscription(zoneId: string, subscription: QueueSubscriptionState): void {
    const transport = this.transport;
    if (!transport || !this.zones.has(zoneId) || this.queueSubscriptions.get(zoneId) !== subscription ||
      subscription.handle || subscription.starting || subscription.retryTimer || !subscription.listeners.size) return;

    const generation = ++subscription.generation;
    const isCurrent = () => this.queueSubscriptions.get(zoneId) === subscription &&
      subscription.generation === generation;
    subscription.starting = true;
    try {
      const handle = transport.subscribe_queue(zoneId, ROON_QUEUE_ITEM_LIMIT, (command, data) => {
        if (!isCurrent()) return;

        if (command !== 'Subscribed' && command !== 'Changed') {
          this.retryQueueSubscription(zoneId, subscription);
        } else if (Array.isArray(data?.items)) {
          subscription.items = data.items.slice(0, ROON_QUEUE_ITEM_LIMIT);
          subscription.retries = 0;
          this.emitQueue(subscription);
        } else if (command === 'Changed' && subscription.items !== null && Array.isArray(data?.changes)) {
          subscription.items = this.applyQueueChanges(subscription.items, data.changes);
          this.emitQueue(subscription);
        }
      });
      if (isCurrent()) {
        subscription.handle = handle;
        subscription.starting = false;
      } else if (transport === this.transport && !subscription.listeners.size) {
        this.unsubscribeQueue(handle);
      }
    } catch (error) {
      if (!isCurrent()) return;
      logger.warn(`Failed to subscribe to Roon queue for zone ${zoneId}: ${(error as Error).message}`);
      this.retryQueueSubscription(zoneId, subscription);
    }
  }

  private retryQueueSubscription(zoneId: string, subscription: QueueSubscriptionState): void {
    const retries = subscription.retries;
    this.stopQueueSubscription(subscription, false);
    subscription.retries = retries + 1;
    const delay = QUEUE_RETRY_DELAYS_MS[retries];
    if (delay !== undefined) {
      subscription.retryTimer = setTimeout(() => {
        subscription.retryTimer = null;
        this.startQueueSubscription(zoneId, subscription);
      }, delay);
      subscription.retryTimer.unref();
    }
    this.emitQueue(subscription);
  }

  private applyQueueChanges(items: RoonQueueItem[], changes: QueueChange[]): RoonQueueItem[] | null {
    let updated = items.slice();
    for (const change of changes) {
      if (!change || !Number.isSafeInteger(change.index) || change.index < 0) return null;
      if (change.operation === 'insert' && Array.isArray(change.items)) {
        if (change.index <= updated.length) {
          // Keep the entire batch until subsequent delta indices have been applied.
          updated = updated.slice(0, change.index).concat(change.items, updated.slice(change.index));
        }
      } else if (change.operation === 'remove' && Number.isSafeInteger(change.count) && change.count >= 0) {
        updated.splice(change.index, change.count);
      } else {
        return null;
      }
    }
    return updated.slice(0, ROON_QUEUE_ITEM_LIMIT);
  }

  private mapQueueToUpNext(items: RoonQueueItem[]): QueueTrack[] {
    return items.slice(1, UP_NEXT_LIMIT + 1).map((item) => ({
      title: item.three_line?.line1 || item.two_line?.line1 || item.one_line?.line1 || 'Unknown Title',
      artist: item.three_line?.line2 || item.two_line?.line2 || 'Unknown Artist',
      ...(item.length === undefined ? {} : { duration_seconds: item.length }),
    }));
  }

  private emitQueue(subscription: QueueSubscriptionState): void {
    const tracks = subscription.items === null ? null : this.mapQueueToUpNext(subscription.items);
    for (const listener of [...subscription.listeners]) {
      if (subscription.listeners.has(listener)) listener(tracks);
    }
  }

  private unsubscribeQueue(handle: QueueHandle): void {
    try {
      handle.unsubscribe();
    } catch (error) {
      logger.warn(`Failed to unsubscribe from Roon queue: ${(error as Error).message}`);
    }
  }

  private stopQueueSubscription(subscription: QueueSubscriptionState, unsubscribeFromCore = true): void {
    if (subscription.retryTimer) clearTimeout(subscription.retryTimer);
    subscription.retryTimer = null;
    subscription.retries = 0;
    subscription.generation++;
    const handle = subscription.handle;
    subscription.handle = null;
    subscription.items = null;
    subscription.starting = false;
    if (handle && unsubscribeFromCore) this.unsubscribeQueue(handle);
  }

  private resetQueueSubscriptions(unsubscribeFromCore: boolean): void {
    for (const subscription of [...this.queueSubscriptions.values()]) {
      this.stopQueueSubscription(subscription, unsubscribeFromCore);
      this.emitQueue(subscription);
    }
  }

  private startSeekUpdates(): void {
    this.stopSeekUpdates();

    // Emit seek updates every second for playing zones
    this.seekInterval = setInterval(() => {
      for (const zone of this.zones.values()) {
        if (zone.state === 'playing' && zone.seek_position !== undefined) {
          this.emit('seek', zone.zone_id, zone.seek_position);
        }
      }
    }, 1000);
  }

  private stopSeekUpdates(): void {
    if (this.seekInterval) {
      clearInterval(this.seekInterval);
      this.seekInterval = null;
    }
  }

  private emitZones(): void {
    this.emit('zones', this.getZones());
  }

  private emitAllNowPlaying(): void {
    for (const zone of this.zones.values()) {
      this.emit('now_playing', this.mapZoneToNowPlaying(zone));
    }
  }

  private mapZoneToNowPlaying(zone: RoonZoneState): NowPlaying {
    const track = this.mapToTrack(zone.now_playing);
    const state = this.mapState(zone.state);
    const previous = this.observePlayingTrack(zone, track, state);

    return {
      zone_id: zone.zone_id,
      state,
      track,
      seek_position: zone.seek_position ?? 0,
      ...(previous ? { previous_track: previous } : {}),
    };
  }

  private observePlayingTrack(
    zone: RoonZoneState,
    track: Track | null,
    state: PlaybackState,
  ): PreviousTrack | undefined {
    const observed = this.observedPlayback.get(zone.zone_id);
    const sameTrack = !!track && !!observed &&
      observed.current.title === track.title &&
      observed.current.artist === track.artist &&
      observed.current.album === track.album &&
      observed.current.duration_seconds === track.duration_seconds;
    const lines = zone.now_playing?.three_line;
    if (state !== 'playing' || !track || !lines?.line1?.trim() || !lines.line2?.trim() ||
      !lines.line3?.trim() || !Number.isFinite(track.duration_seconds) || track.duration_seconds <= 0) {
      return sameTrack ? observed?.previous : undefined;
    }

    if (sameTrack) return observed?.previous;
    const previous = observed && { title: observed.current.title, artist: observed.current.artist };
    this.observedPlayback.set(zone.zone_id, { current: track, previous });
    return previous;
  }

  private mapToTrack(nowPlaying?: RoonNowPlaying): Track | null {
    if (!nowPlaying) return null;

    // Extract track info from Roon's three_line format
    const threeLine = nowPlaying.three_line;
    if (!threeLine) return null;

    return {
      title: threeLine.line1 || 'Unknown Title',
      artist: threeLine.line2 || 'Unknown Artist',
      album: threeLine.line3 || 'Unknown Album',
      duration_seconds: nowPlaying.length ?? 0,
      artwork_key: nowPlaying.image_key ?? null,
    };
  }

  private mapState(roonState: string): PlaybackState {
    switch (roonState) {
      case 'playing':
        return 'playing';
      case 'paused':
      case 'loading':
        return 'paused';
      default:
        return 'stopped';
    }
  }
}

// Singleton instance
let roonClient: RoonClient | null = null;

export function isRoonEnabled(): boolean {
  return process.env.ROON_ENABLED?.toLowerCase() !== 'false';
}

export function getRoonClient(): RoonClient | null {
  if (!isRoonEnabled()) {
    return null;
  }
  if (!roonClient) {
    roonClient = new RoonClient();
  }
  return roonClient;
}
