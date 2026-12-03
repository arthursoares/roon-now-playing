// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NowPlaying } from '@roon-screen-cover/shared';

interface TestCore {
  core_id: string;
  display_name: string;
  display_version: string;
  services: Record<string, unknown>;
}

interface TestRoonOptions {
  core_paired?: (core: TestCore) => void;
  core_unpaired?: (core: TestCore) => void;
}

interface TestZone {
  zone_id: string;
  display_name: string;
  state: 'playing' | 'paused' | 'loading' | 'stopped';
  seek_position?: number;
  now_playing?: {
    length?: number;
    image_key?: string;
    three_line?: { line1: string; line2: string; line3: string };
  };
}

type ZonesCallback = (command: string, data?: {
  zones?: TestZone[];
  zones_added?: TestZone[];
  zones_removed?: string[];
  zones_changed?: TestZone[];
  zones_seek_changed?: Array<{ zone_id: string; seek_position: number }>;
}) => void;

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

describe('RoonClient previous track observation', () => {
  beforeEach(() => {
    mocks.options = null;
  });

  it('records only complete playing-track transitions', () => {
    const transport = createTransport();
    const client = pairClient(transport);
    const updates: NowPlaying[] = [];
    client.on('now_playing', (update) => updates.push(update));

    transport.zones('Changed', { zones_added: [zone('room', 'First', 'Artist A', 'Album A', 180)] });
    expect(updates.at(-1)).not.toHaveProperty('previous_track');

    transport.zones('Changed', {
      zones_changed: [zone('room', 'First', 'Artist A', 'Album A', 180, 'playing', 'new-artwork')],
      zones_seek_changed: [{ zone_id: 'room', seek_position: 45 }],
    });
    expect(updates.at(-1)).not.toHaveProperty('previous_track');

    transport.zones('Changed', {
      zones_changed: [zone('room', 'Second', 'Artist B', 'Album B', 200, 'paused')],
    });
    expect(updates.at(-1)).not.toHaveProperty('previous_track');

    transport.zones('Changed', {
      zones_changed: [zone('room', 'Second', 'Artist B', 'Album B', 200)],
    });
    expect(updates.at(-1)?.previous_track).toEqual({ title: 'First', artist: 'Artist A' });

    transport.zones('Changed', {
      zones_changed: [zone('room', 'Second', 'Artist B', 'Album B', 200, 'playing', 'other-artwork')],
    });
    expect(updates.at(-1)?.previous_track).toEqual({ title: 'First', artist: 'Artist A' });

    transport.zones('Changed', {
      zones_changed: [zone('room', 'Third', 'Artist C', 'Album C', 240, 'paused')],
    });
    expect(updates.at(-1)).not.toHaveProperty('previous_track');

    transport.zones('Changed', {
      zones_changed: [zone('room', 'Second', 'Artist B', 'Album B', 200, 'paused')],
    });
    expect(updates.at(-1)?.previous_track).toEqual({ title: 'First', artist: 'Artist A' });

    transport.zones('Changed', {
      zones_changed: [zone('room', 'Incomplete', 'Artist C', '', 0)],
    });
    expect(updates.at(-1)).not.toHaveProperty('previous_track');

    transport.zones('Changed', {
      zones_changed: [zone('room', 'Third', 'Artist C', 'Album C', 240)],
    });
    expect(updates.at(-1)?.previous_track).toEqual({ title: 'Second', artist: 'Artist B' });
    expect(client.getNowPlaying('room')?.previous_track).toEqual({
      title: 'Second',
      artist: 'Artist B',
    });
  });

  it('isolates zones and clears observations for removed zones and replacement Cores', () => {
    const firstTransport = createTransport();
    const client = pairClient(firstTransport);

    firstTransport.zones('Changed', {
      zones_added: [
        zone('room', 'Room One', 'Room Artist', 'Room Album', 180),
        zone('kitchen', 'Kitchen One', 'Kitchen Artist', 'Kitchen Album', 190),
      ],
    });
    firstTransport.zones('Changed', {
      zones_changed: [zone('room', 'Room Two', 'Room Artist', 'Room Album', 181)],
    });

    expect(client.getNowPlaying('room')?.previous_track).toEqual({
      title: 'Room One',
      artist: 'Room Artist',
    });
    expect(client.getNowPlaying('kitchen')).not.toHaveProperty('previous_track');

    firstTransport.zones('Changed', { zones_removed: ['room'] });
    firstTransport.zones('Changed', {
      zones_added: [zone('room', 'Room Three', 'Room Artist', 'Room Album', 182)],
    });
    expect(client.getNowPlaying('room')).not.toHaveProperty('previous_track');

    const secondTransport = createTransport();
    mocks.options!.core_paired?.(core(secondTransport, 'second'));
    secondTransport.zones('Changed', {
      zones_added: [zone('kitchen', 'Kitchen Two', 'Kitchen Artist', 'Kitchen Album', 191)],
    });
    expect(client.getNowPlaying('kitchen')).not.toHaveProperty('previous_track');

    firstTransport.zones('Changed', {
      zones_changed: [zone('kitchen', 'Stale', 'Old Core', 'Old Album', 300)],
    });
    expect(client.getNowPlaying('kitchen')?.track?.title).toBe('Kitchen Two');
  });
});

function pairClient(transport: ReturnType<typeof createTransport>): RoonClient {
  const client = new RoonClient();
  mocks.options!.core_paired?.(core(transport, 'first'));
  return client;
}

function core(transport: ReturnType<typeof createTransport>, id: string): TestCore {
  return {
    core_id: id,
    display_name: `Core ${id}`,
    display_version: '1',
    services: { RoonApiTransport: transport, RoonApiImage: {} },
  };
}

function createTransport() {
  let zonesCallback: ZonesCallback | undefined;
  return {
    subscribe_zones: vi.fn((callback: ZonesCallback) => { zonesCallback = callback; }),
    subscribe_queue: vi.fn(),
    zones(command: string, data: Parameters<ZonesCallback>[1]) {
      zonesCallback?.(command, data);
    },
  };
}

function zone(
  zoneId: string,
  title: string,
  artist: string,
  album: string,
  duration: number,
  state: TestZone['state'] = 'playing',
  artwork = 'artwork'
): TestZone {
  return {
    zone_id: zoneId,
    display_name: zoneId,
    state,
    seek_position: 0,
    now_playing: {
      length: duration,
      image_key: artwork,
      three_line: { line1: title, line2: artist, line3: album },
    },
  };
}
