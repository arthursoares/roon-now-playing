// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from 'vitest';

interface TestCore {
  core_id: string;
  display_name: string;
  display_version: string;
  services: Record<string, unknown>;
  moo?: { transport: { host: string } };
}

interface TestRoonOptions {
  core_paired?: (core: TestCore) => void;
  core_unpaired?: (core: TestCore) => void;
}

type QueueCallback = (
  command: 'Subscribed' | 'Changed' | 'Unsubscribed',
  data?: {
    items?: TestQueueItem[];
    changes?: Array<{
      operation: 'insert' | 'remove';
      index: number;
      items?: TestQueueItem[];
      count?: number;
    }>;
  }
) => void;

interface TestQueueItem {
  queue_item_id: number;
  length?: number;
  three_line?: { line1: string; line2?: string; line3?: string };
}

interface TestZone {
  zone_id: string;
  display_name: string;
  state: 'playing' | 'paused' | 'loading' | 'stopped';
  now_playing?: {
    length?: number;
    image_key?: string;
    three_line?: { line1: string; line2: string; line3: string };
  };
}

interface TestZonesData {
  zones_added?: TestZone[];
}

const mocks = vi.hoisted(() => ({ options: null as TestRoonOptions | null }));

vi.mock('node-roon-api', () => ({
  default: class {
    constructor(options: TestRoonOptions) {
      mocks.options = options;
    }
    init_services() {}
    start_discovery() {}
  },
}));

vi.mock('node-roon-api-image', () => ({ default: class {} }));
vi.mock('node-roon-api-status', () => ({
  default: class {
    set_status() {}
  },
}));

import { RoonClient } from './roon.js';

describe('RoonClient queue subscriptions', () => {
  beforeEach(() => {
    mocks.options = null;
  });

  it('shares a bounded subscription and projects only the two tracks after current', () => {
    const transport = createTransport();
    const client = pairClient(transport);
    const first = vi.fn();
    const second = vi.fn();

    const stopFirst = client.subscribeQueue('zone-a', first);
    const stopSecond = client.subscribeQueue('zone-a', second);

    expect(transport.subscribeQueue).toHaveBeenCalledTimes(1);
    expect(transport.subscribeQueue).toHaveBeenCalledWith('zone-a', 3, expect.any(Function));

    transport.callbacks[0]('Subscribed', {
      items: [
        queueItem(1, 'Current', 'Artist 0', 180),
        queueItem(2, 'Next One', 'Artist 1', 181),
        queueItem(3, 'Next Two', 'Artist 2'),
      ],
    });

    const projected = [
      { title: 'Next One', artist: 'Artist 1', duration_seconds: 181 },
      { title: 'Next Two', artist: 'Artist 2' },
    ];
    expect(first).toHaveBeenLastCalledWith(projected);
    expect(second).toHaveBeenLastCalledWith(projected);

    transport.callbacks[0]('Subscribed', { items: [] });
    expect(first).toHaveBeenLastCalledWith([]);
    expect(second).toHaveBeenLastCalledWith([]);

    stopFirst();
    expect(transport.unsubscribe).not.toHaveBeenCalled();
    stopSecond();
    expect(transport.unsubscribe).toHaveBeenCalledTimes(1);
  });

  it('applies indexed insert/remove deltas and ignores callbacks from a stopped session', () => {
    const transport = createTransport();
    const client = pairClient(transport);
    const listener = vi.fn();
    const stop = client.subscribeQueue('zone-a', listener);
    const callback = transport.callbacks[0];

    callback('Subscribed', {
      items: [
        queueItem(1, 'Current', 'Artist 0'),
        queueItem(2, 'Removed', 'Artist 1'),
        queueItem(3, 'Retained', 'Artist 2'),
      ],
    });
    callback('Changed', {
      changes: [
        { operation: 'remove', index: 1, count: 1 },
        { operation: 'insert', index: 2, items: [queueItem(4, 'Inserted', 'Artist 3')] },
      ],
    });

    expect(listener).toHaveBeenLastCalledWith([
      { title: 'Retained', artist: 'Artist 2' },
      { title: 'Inserted', artist: 'Artist 3' },
    ]);

    stop();
    const callsAfterStop = listener.mock.calls.length;
    callback('Changed', { changes: [{ operation: 'remove', index: 0, count: 1 }] });
    expect(listener).toHaveBeenCalledTimes(callsAfterStop);
  });

  it('abandons the closing Core subscription and recreates it on reconnect', () => {
    const firstTransport = createTransport();
    const firstCore = core(firstTransport);
    const client = new RoonClient();
    mocks.options!.core_paired?.(firstCore);
    const listener = vi.fn();
    client.subscribeQueue('zone-a', listener);
    const staleCallback = firstTransport.callbacks[0];

    mocks.options!.core_unpaired?.(firstCore);
    expect(firstTransport.unsubscribe).not.toHaveBeenCalled();
    expect(listener).toHaveBeenLastCalledWith(null);

    const secondTransport = createTransport();
    mocks.options!.core_paired?.(core(secondTransport));
    expect(secondTransport.subscribeQueue).toHaveBeenCalledTimes(1);

    staleCallback('Subscribed', { items: [queueItem(1, 'Stale', 'Old')] });
    expect(listener).toHaveBeenLastCalledWith(null);

    secondTransport.callbacks[0]('Subscribed', {
      items: [queueItem(1, 'Current', 'Artist 0'), queueItem(2, 'Fresh', 'Artist 1')],
    });
    expect(listener).toHaveBeenLastCalledWith([{ title: 'Fresh', artist: 'Artist 1' }]);
  });

  it('ignores late zone updates and unpairing from a superseded Core', () => {
    const firstTransport = createTransport();
    const firstCore = core(firstTransport);
    const client = new RoonClient();
    mocks.options!.core_paired?.(firstCore);

    const secondTransport = createTransport();
    mocks.options!.core_paired?.(core(secondTransport));
    secondTransport.subscribe_zones.mock.calls[0][0]('Changed', {
      zones_added: [{ zone_id: 'new-zone', display_name: 'Current room', state: 'stopped' }],
    });
    firstTransport.subscribe_zones.mock.calls[0][0]('Changed', {
      zones_added: [{ zone_id: 'old-zone', display_name: 'Old room', state: 'stopped' }],
    });
    mocks.options!.core_unpaired?.(firstCore);

    expect(client.isConnected()).toBe(true);
    expect(client.getZones().map(zone => zone.id)).toEqual(['new-zone']);
  });

  it('builds a private read target from the paired Core, active track, and safe queue item', () => {
    const transport = createTransport();
    const client = pairClient(transport);
    transport.subscribe_zones.mock.calls[0][0]('Changed', {
      zones_added: [{
        zone_id: 'zone-a',
        display_name: 'Room',
        state: 'paused',
        now_playing: {
          image_key: 'artwork',
          three_line: { line1: 'Track', line2: 'Artist', line3: 'Album' },
        },
      }],
    });
    client.subscribeQueue('zone-a', vi.fn());
    transport.callbacks[0]('Subscribed', {
      items: [queueItem(42, 'Track', 'Artist', 180)],
    });

    expect(client.getLibraryPreviewTarget('zone-a')).toEqual({
      host: 'private-host',
      coreId: 'core',
      connectionGeneration: 1,
      zoneId: 'zone-a',
      queueItemId: 42,
      track: {
        title: 'Track',
        artist: 'Artist',
        album: 'Album',
        duration_seconds: 0,
        artwork_key: 'artwork',
      },
    });
    expect(client.getLibraryPreviewTarget('missing')).toBeNull();

    transport.callbacks[0]('Subscribed', {
      items: [{ ...queueItem(43, 'Track', 'Artist', 180), queue_item_id: Number.MAX_SAFE_INTEGER + 1 }],
    });
    expect(client.getLibraryPreviewTarget('zone-a')).not.toHaveProperty('queueItemId');
  });
});

function pairClient(transport: ReturnType<typeof createTransport>): RoonClient {
  const client = new RoonClient();
  mocks.options!.core_paired?.(core(transport));
  return client;
}

function core(transport: ReturnType<typeof createTransport>): TestCore {
  return {
    core_id: 'core',
    display_name: 'Core',
    display_version: '1',
    services: { RoonApiTransport: transport, RoonApiImage: {} },
    moo: { transport: { host: 'private-host' } },
  };
}

function createTransport() {
  const callbacks: QueueCallback[] = [];
  const unsubscribe = vi.fn();
  const subscribeQueue = vi.fn((_zone: string, _limit: number, callback: QueueCallback) => {
    callbacks.push(callback);
    return { unsubscribe };
  });
  return {
    callbacks,
    unsubscribe,
    subscribeQueue,
    subscribe_queue: subscribeQueue,
    subscribe_zones: vi.fn<(callback: (command: string, data: TestZonesData) => void) => void>(),
  };
}

function queueItem(id: number, title: string, artist: string, length?: number): TestQueueItem {
  return {
    queue_item_id: id,
    ...(length === undefined ? {} : { length }),
    three_line: { line1: title, line2: artist, line3: 'Album' },
  };
}
