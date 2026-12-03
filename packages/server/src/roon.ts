import RoonApi from 'node-roon-api';
import RoonApiTransport from 'node-roon-api-transport';
import RoonApiImage from 'node-roon-api-image';
import RoonApiStatus from 'node-roon-api-status';
import { EventEmitter } from 'events';
import fs from 'fs';
import path from 'path';
import type {
  Zone,
  NowPlaying,
  Track,
  PlaybackState,
  QueueTrack,
  PreviousTrack,
} from '@roon-screen-cover/shared';
import type { LibraryPreviewTarget } from './roonLibraryPreview.js';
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
  moo?: {
    transport?: {
      host?: unknown;
    };
  };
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
}

interface RoonQueueItem {
  queue_item_id?: number;
  length?: number;
  one_line?: { line1: string };
  two_line?: { line1: string; line2?: string };
  three_line?: { line1: string; line2?: string; line3?: string };
}

interface QueueSubscriptionState {
  listeners: Set<(tracks: QueueTrack[] | null) => void>;
  items: RoonQueueItem[];
  handle: { unsubscribe(callback?: (message?: unknown, body?: unknown) => void): void } | null;
  generation: number;
  hasSnapshot: boolean;
}

interface ObservedPlaybackState {
  current: Track;
  previous?: PreviousTrack;
}

const ROON_QUEUE_ITEM_LIMIT = 3;
const UP_NEXT_LIMIT = 2;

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
  private transport: RoonApiTransport | null = null;
  private image: RoonApiImage | null = null;
  private zones: Map<string, RoonZoneState> = new Map();
  private observedPlayback: Map<string, ObservedPlaybackState> = new Map();
  private queueSubscriptions: Map<string, QueueSubscriptionState> = new Map();
  private seekInterval: NodeJS.Timeout | null = null;

  constructor() {
    super();

    const roonStatePath = path.join(DATA_DIR, 'roonstate.json');

    this.roon = new RoonApi({
      extension_id: 'com.github.roon-now-playing',
      display_name: 'Roon Now Playing',
      display_version: '1.11.0',
      publisher: 'roon-screen-cover',
      email: 'noreply@example.com',
      website: 'https://github.com/arthursoares/roon-screen-cover',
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
        if (this.transport) this.resetQueueSubscriptions();
        this.observedPlayback.clear();
        this.core = core;
        this.transport = core.services.RoonApiTransport as RoonApiTransport;
        this.image = core.services.RoonApiImage as RoonApiImage;

        this.subscribeToTransport();
        for (const [zoneId, subscription] of this.queueSubscriptions) {
          this.startQueueSubscription(zoneId, subscription);
        }
        this.emit('connected');
      },

      core_unpaired: (core: RoonCore) => {
        if (core !== this.core) return;
        this.connectionGeneration++;
        logger.info(`Unpaired from Roon Core: ${core.display_name}`);
        // The SDK can call this while closing its transport. Sending an
        // unsubscribe there re-enters the SDK's own request cleanup.
        this.resetQueueSubscriptions(false);
        this.core = null;
        this.transport = null;
        this.image = null;
        this.zones.clear();
        this.observedPlayback.clear();
        this.stopSeekUpdates();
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

  getLibraryPreviewTarget(zoneId: string): LibraryPreviewTarget | null {
    const core = this.core;
    const zone = this.zones.get(zoneId);
    const host = core?.moo?.transport?.host;
    if (
      !core ||
      typeof host !== 'string' ||
      !host ||
      !core.core_id ||
      !zone ||
      zone.state === 'stopped'
    ) return null;

    const track = this.mapToTrack(zone.now_playing);
    const lines = zone.now_playing?.three_line;
    if (!track || !lines?.line1?.trim() || !lines.line3?.trim()) return null;

    const queueItemId = this.queueSubscriptions.get(zoneId)?.items[0]?.queue_item_id;
    return {
      host,
      coreId: core.core_id,
      connectionGeneration: this.connectionGeneration,
      zoneId,
      track: { ...track },
      ...(typeof queueItemId === 'number' &&
        Number.isSafeInteger(queueItemId) &&
        queueItemId >= 0
        ? { queueItemId }
        : {}),
    };
  }

  subscribeQueue(
    zoneId: string,
    listener: (tracks: QueueTrack[] | null) => void
  ): () => void {
    let subscription = this.queueSubscriptions.get(zoneId);
    if (!subscription) {
      subscription = {
        listeners: new Set(),
        items: [],
        handle: null,
        generation: 0,
        hasSnapshot: false,
      };
      this.queueSubscriptions.set(zoneId, subscription);
    }

    subscription.listeners.add(listener);
    if (subscription.hasSnapshot) {
      listener(this.mapQueueToUpNext(subscription.items));
    } else if (this.transport && !subscription.handle) {
      this.startQueueSubscription(zoneId, subscription);
    } else if (!this.transport) {
      listener(null);
    }

    let active = true;
    return () => {
      if (!active) return;
      active = false;
      subscription!.listeners.delete(listener);
      if (subscription!.listeners.size === 0) {
        this.stopQueueSubscription(subscription!);
        this.queueSubscriptions.delete(zoneId);
      }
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

    transport.subscribe_zones((cmd: string, data?: { zones?: RoonZoneState[]; zones_added?: RoonZoneState[]; zones_removed?: string[]; zones_changed?: RoonZoneState[]; zones_seek_changed?: Array<{ zone_id: string; seek_position: number }> }) => {
      if (transport !== this.transport) return;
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
            const queueSubscription = this.queueSubscriptions.get(zone.zone_id);
            if (queueSubscription) this.startQueueSubscription(zone.zone_id, queueSubscription);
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
            const queueSubscription = this.queueSubscriptions.get(zoneId);
            if (queueSubscription) {
              this.stopQueueSubscription(queueSubscription);
              this.emitQueueUnavailable(queueSubscription);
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
            if (isNewZone) {
              const queueSubscription = this.queueSubscriptions.get(zone.zone_id);
              if (queueSubscription) this.startQueueSubscription(zone.zone_id, queueSubscription);
            }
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

  private startQueueSubscription(zoneId: string, subscription: QueueSubscriptionState): void {
    if (!this.transport || subscription.handle || subscription.listeners.size === 0) return;

    const generation = ++subscription.generation;
    subscription.items = [];
    subscription.hasSnapshot = false;

    try {
      subscription.handle = this.transport.subscribe_queue(
        zoneId,
        ROON_QUEUE_ITEM_LIMIT,
        (command, data) => {
          const current = this.queueSubscriptions.get(zoneId);
          if (current !== subscription || current.generation !== generation) return;

          if (data?.items) {
            current.items = data.items.slice(0, ROON_QUEUE_ITEM_LIMIT);
            current.hasSnapshot = true;
            this.emitQueue(current);
            return;
          }

          if (command === 'Changed' && data?.changes) {
            this.applyQueueChanges(current.items, data.changes);
            current.items.splice(ROON_QUEUE_ITEM_LIMIT);
            current.hasSnapshot = true;
            this.emitQueue(current);
            return;
          }

          if (command === 'Unsubscribed') {
            current.handle = null;
            current.items = [];
            current.hasSnapshot = false;
            this.emitQueueUnavailable(current);
            return;
          }

          if (command !== 'Subscribed' && command !== 'Changed') {
            current.handle = null;
            current.items = [];
            current.hasSnapshot = false;
            this.emitQueueUnavailable(current);
          }
        }
      );
    } catch (error) {
      logger.warn(`Failed to subscribe to Roon queue for zone ${zoneId}: ${(error as Error).message}`);
      subscription.handle = null;
      subscription.hasSnapshot = false;
      this.emitQueueUnavailable(subscription);
    }
  }

  private applyQueueChanges(items: RoonQueueItem[], changes: Array<{
    operation: 'insert' | 'remove';
    index: number;
    items?: RoonQueueItem[];
    count?: number;
  }>): void {
    for (const change of changes) {
      const index = Math.max(0, Math.min(change.index, items.length));
      if (change.operation === 'insert' && change.items?.length) {
        items.splice(index, 0, ...change.items);
      } else if (change.operation === 'remove' && change.count) {
        items.splice(index, Math.max(0, change.count));
      }
    }
  }

  private mapQueueToUpNext(items: RoonQueueItem[]): QueueTrack[] {
    return items.slice(1, UP_NEXT_LIMIT + 1).map((item) => {
      const lines = item.three_line ?? item.two_line;
      return {
        title: lines?.line1 || item.one_line?.line1 || 'Unknown Title',
        artist: lines?.line2 || 'Unknown Artist',
        ...(item.length === undefined ? {} : { duration_seconds: item.length }),
      };
    });
  }

  private emitQueue(subscription: QueueSubscriptionState): void {
    const tracks = this.mapQueueToUpNext(subscription.items);
    for (const listener of subscription.listeners) listener(tracks);
  }

  private emitQueueUnavailable(subscription: QueueSubscriptionState): void {
    for (const listener of subscription.listeners) listener(null);
  }

  private stopQueueSubscription(
    subscription: QueueSubscriptionState,
    unsubscribeFromCore = true,
  ): void {
    subscription.generation++;
    const handle = subscription.handle;
    subscription.handle = null;
    subscription.items = [];
    subscription.hasSnapshot = false;
    if (!handle || !unsubscribeFromCore) return;
    try {
      handle.unsubscribe();
    } catch (error) {
      logger.warn(`Failed to unsubscribe from Roon queue: ${(error as Error).message}`);
    }
  }

  private resetQueueSubscriptions(unsubscribeFromCore = true): void {
    for (const subscription of this.queueSubscriptions.values()) {
      this.stopQueueSubscription(subscription, unsubscribeFromCore);
      this.emitQueueUnavailable(subscription);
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
    const previousTrack = this.observePlayingTrack(zone, track, state);

    return {
      zone_id: zone.zone_id,
      state,
      track,
      seek_position: zone.seek_position ?? 0,
      ...(previousTrack ? { previous_track: previousTrack } : {}),
    };
  }

  private observePlayingTrack(
    zone: RoonZoneState,
    track: Track | null,
    state: PlaybackState
  ): PreviousTrack | undefined {
    const observed = this.observedPlayback.get(zone.zone_id);
    if (state !== 'playing' || !track || !this.hasCompleteTrack(zone.now_playing)) {
      return track && observed && this.isSameTrack(observed.current, track)
        ? observed.previous
        : undefined;
    }

    if (!observed) {
      this.observedPlayback.set(zone.zone_id, { current: track });
      return undefined;
    }

    if (!this.isSameTrack(observed.current, track)) {
      observed.previous = {
        title: observed.current.title,
        artist: observed.current.artist,
      };
      observed.current = track;
    }
    return observed.previous;
  }

  private hasCompleteTrack(nowPlaying?: RoonNowPlaying): boolean {
    const lines = nowPlaying?.three_line;
    return !!lines?.line1.trim() &&
      !!lines.line2.trim() &&
      !!lines.line3.trim() &&
      typeof nowPlaying?.length === 'number' &&
      Number.isFinite(nowPlaying.length) &&
      nowPlaying.length > 0;
  }

  private isSameTrack(left: Track, right: Track): boolean {
    return left.title === right.title &&
      left.artist === right.artist &&
      left.album === right.album &&
      left.duration_seconds === right.duration_seconds;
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
