// @vitest-environment node

import { expect, it, vi } from 'vitest';
import { RoonClient } from './roon.js';

type Callback = (command: string, data?: Record<string, unknown>) => void;
type Core = ReturnType<typeof makeCore>;
type Options = { core_paired(core: Core): void; core_unpaired(core: Core): void };
const mocks = vi.hoisted(() => ({ options: null as Options | null }));

vi.mock('node-roon-api', () => ({
  default: class {
    constructor(options: Options) { mocks.options = options; }
    init_services() {}
  },
}));
vi.mock('node-roon-api-status', () => ({ default: class { set_status() {} } }));

function makeCore(id: string, host: unknown = '192.0.2.1') {
  const subscribe_zones = vi.fn<(callback: Callback) => void>();
  const subscribe_queue = vi.fn<(zone: string, limit: number, callback: Callback) => { unsubscribe(): void }>()
    .mockReturnValue({ unsubscribe: vi.fn() });
  return {
    core_id: id, display_name: 'Core', display_version: '1',
    services: { RoonApiTransport: { subscribe_zones, subscribe_queue }, RoonApiImage: {} },
    moo: { transport: { host } },
    zones(data: Record<string, unknown>) { subscribe_zones.mock.calls[0][0]('Changed', data); },
    queue(data: Record<string, unknown>) { subscribe_queue.mock.calls[0][2]('Subscribed', data); },
  };
}

const zone = {
  zone_id: 'aabbccdd',
  display_name: 'Room',
  state: 'paused',
  now_playing: {
    image_key: 'artwork',
    length: 180,
    three_line: { line1: 'Track', line2: 'Artist', line3: 'Album' },
  },
};

it('provides a passive target from the paired Core, selected track and known queue identity', () => {
  const client = new RoonClient();
  const core = makeCore('0123456789abcdef0123456789abcdef');
  mocks.options!.core_paired(core);
  core.zones({ zones_added: [zone] });

  expect(client.getLibraryTarget(zone.zone_id)).toEqual({
    host: '192.0.2.1',
    coreId: core.core_id,
    zoneId: zone.zone_id,
    connectionGeneration: 1,
    track: { title: 'Track', artist: 'Artist', album: 'Album', duration_seconds: 180, artwork_key: 'artwork' },
  });
  expect(core.services.RoonApiTransport.subscribe_queue).not.toHaveBeenCalled();

  const release = client.subscribeQueue(zone.zone_id, vi.fn());
  core.queue({ items: [{ queue_item_id: 0 }] });
  expect(client.getLibraryTarget(zone.zone_id)).toMatchObject({ queueItemId: 0 });
  core.queue({ items: [{ queue_item_id: Number.MAX_SAFE_INTEGER + 1 }] });
  expect(client.getLibraryTarget(zone.zone_id)).not.toHaveProperty('queueItemId');
  release();
  expect(client.getLibraryTarget(zone.zone_id)).not.toHaveProperty('queueItemId');
});

it('rejects stale targets, stopped zones, incomplete tracks and missing Core transport identity', () => {
  const client = new RoonClient();
  const firstCore = makeCore('first');
  mocks.options!.core_paired(firstCore);
  expect(client.getLibraryTarget(zone.zone_id)).toBeNull();
  firstCore.zones({ zones_added: [zone] });
  expect(client.getLibraryTarget(zone.zone_id)).toMatchObject({ connectionGeneration: 1 });
  firstCore.zones({ zones_changed: [{ ...zone, state: 'stopped' }] });
  expect(client.getLibraryTarget(zone.zone_id)).toBeNull();
  firstCore.zones({ zones_changed: [{ ...zone, now_playing: { three_line: { line1: 'Track', line3: ' ' } } }] });
  expect(client.getLibraryTarget(zone.zone_id)).toBeNull();

  const secondCore = makeCore('second', null);
  mocks.options!.core_paired(secondCore);
  firstCore.zones({ zones_changed: [zone] });
  expect(client.getLibraryTarget(zone.zone_id)).toBeNull();
  secondCore.zones({ zones_added: [zone] });
  expect(client.getLibraryTarget(zone.zone_id)).toBeNull();

  const thirdCore = makeCore('third', '192.0.2.2');
  mocks.options!.core_paired(thirdCore);
  thirdCore.zones({ zones_added: [zone] });
  expect(client.getLibraryTarget(zone.zone_id)).toMatchObject({
    connectionGeneration: 3, coreId: 'third', host: '192.0.2.2',
  });
  mocks.options!.core_unpaired(thirdCore);
  expect(client.getLibraryTarget(zone.zone_id)).toBeNull();
});
