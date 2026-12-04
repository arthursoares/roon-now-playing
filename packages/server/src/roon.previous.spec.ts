// @vitest-environment node

import { expect, it, vi } from 'vitest';
import type { NowPlaying } from '@roon-screen-cover/shared';
import { RoonClient } from './roon.js';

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

type ZonesData = { zones_added?: ReturnType<typeof zone>[]; zones_changed?: ReturnType<typeof zone>[]; zones_removed?: string[] };
type ZonesCallback = (command: string, data: ZonesData) => void;

function makeCore(id: string) {
  const subscribe_zones = vi.fn<(callback: ZonesCallback) => void>();
  return {
    core_id: id, display_name: id, display_version: '1',
    services: { RoonApiTransport: { subscribe_zones }, RoonApiImage: {} },
    zones(data: ZonesData) { subscribe_zones.mock.calls[0][0]('Changed', data); },
  };
}

function zone(id: string, title: string, state = 'playing', length = 180, image = 'artwork') {
  return {
    zone_id: id, display_name: id, state,
    now_playing: { length, image_key: image, three_line: { line1: title, line2: 'Artist', line3: 'Album' } },
  };
}

it('observes transitions only between complete playing tracks and retains previous while paused', () => {
  const client = new RoonClient();
  const core = makeCore('first');
  mocks.options!.core_paired(core);
  const updates: NowPlaying[] = [];
  client.on('now_playing', (update) => updates.push(update));

  core.zones({ zones_added: [zone('room', 'First')] });
  core.zones({ zones_changed: [zone('room', 'First', 'playing', 180, 'new-artwork')] });
  expect(updates.at(-1)).not.toHaveProperty('previous_track');
  core.zones({ zones_changed: [zone('room', 'Incomplete', 'playing', 0)] });
  expect(updates.at(-1)).not.toHaveProperty('previous_track');
  core.zones({ zones_changed: [zone('room', 'Second', 'paused')] });
  expect(updates.at(-1)).not.toHaveProperty('previous_track');
  core.zones({ zones_changed: [zone('room', 'Second')] });
  expect(updates.at(-1)?.previous_track).toEqual({ title: 'First', artist: 'Artist' });
  core.zones({ zones_changed: [zone('room', 'Second', 'paused')] });
  expect(client.getNowPlaying('room')?.previous_track).toEqual({ title: 'First', artist: 'Artist' });
});

it('isolates observations by zone and clears them after zone removal or Core replacement', () => {
  const client = new RoonClient();
  const core = makeCore('first');
  mocks.options!.core_paired(core);
  core.zones({ zones_added: [zone('room', 'First'), zone('kitchen', 'Kitchen')] });
  core.zones({ zones_changed: [zone('room', 'Second')] });
  expect(client.getNowPlaying('room')?.previous_track).toEqual({ title: 'First', artist: 'Artist' });
  expect(client.getNowPlaying('kitchen')).not.toHaveProperty('previous_track');
  core.zones({ zones_removed: ['room'] });
  core.zones({ zones_added: [zone('room', 'Third')] });
  expect(client.getNowPlaying('room')).not.toHaveProperty('previous_track');

  const replacement = makeCore('second');
  mocks.options!.core_paired(replacement);
  replacement.zones({ zones_added: [zone('kitchen', 'New')] });
  expect(client.getNowPlaying('kitchen')).not.toHaveProperty('previous_track');
  core.zones({ zones_changed: [zone('kitchen', 'Stale')] });
  expect(client.getNowPlaying('kitchen')?.track?.title).toBe('New');
});
