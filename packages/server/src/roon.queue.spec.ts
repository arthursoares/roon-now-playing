// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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

function makeCore() {
  const unsubscribe = vi.fn();
  const subscribe_queue = vi.fn<(zone: string, limit: number, callback: Callback) => { unsubscribe(): void }>()
    .mockReturnValue({ unsubscribe });
  const subscribe_zones = vi.fn<(callback: Callback) => void>();
  return {
    core_id: 'core', display_name: 'Core', display_version: '1',
    services: { RoonApiTransport: { subscribe_queue, subscribe_zones }, RoonApiImage: {} },
    unsubscribe,
  };
}

const item = (title: string, length?: number) => ({ two_line: { line1: title, line2: 'Artist' }, length });
const track = (title: string) => ({ title, artist: 'Artist' });
const zone = { zone_id: 'zone', display_name: 'Room', state: 'stopped' };
let client: RoonClient;
let core: Core;

beforeEach(() => {
  client = new RoonClient();
  core = makeCore();
  mocks.options!.core_paired(core);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('RoonClient queue subscription', () => {
  it('shares and replays bounded snapshots, with independent references for the same callback', () => {
    const listener = vi.fn();
    const transport = core.services.RoonApiTransport;
    transport.subscribe_zones.mock.calls[0][0]('Changed', { zones_added: [zone] });
    const stopFirst = client.subscribeQueue('zone', listener);
    expect(transport.subscribe_queue).toHaveBeenCalledWith('zone', 3, expect.any(Function));
    const callback = transport.subscribe_queue.mock.calls[0][2];
    callback('Subscribed', { items: [item('Current'), item('Next', 180), item('Later'), item('Excluded')] });
    const expected = [{ ...track('Next'), duration_seconds: 180 }, track('Later')];
    expect(listener).toHaveBeenLastCalledWith(expected);
    const stopSecond = client.subscribeQueue('zone', listener);
    expect(listener).toHaveBeenCalledTimes(2);
    expect(listener).toHaveBeenLastCalledWith(expected);
    expect(transport.subscribe_queue).toHaveBeenCalledTimes(1);
    stopFirst();
    stopFirst();
    expect(core.unsubscribe).not.toHaveBeenCalled();
    callback('Changed', { changes: [
      { operation: 'remove', index: 1, count: 1 },
      { operation: 'insert', index: 2, items: [item('Added')] },
    ] });
    expect(listener).toHaveBeenLastCalledWith([track('Later'), track('Added')]);
    callback('Changed', { changes: [
      { operation: 'insert', index: 1, items: Array.from({ length: 4 }, () => item('Temporary')) },
      { operation: 'remove', index: 1, count: 4 },
    ] });
    expect(listener).toHaveBeenLastCalledWith([track('Later'), track('Added')]);
    callback('Subscribed', { items: [] });
    expect(listener).toHaveBeenLastCalledWith([]);
    stopSecond();
    expect(core.unsubscribe).toHaveBeenCalledTimes(1);
    const calls = listener.mock.calls.length;
    callback('Subscribed', { items: [item('Stale')] });
    expect(listener).toHaveBeenCalledTimes(calls);
  });

  it('ignores deltas without a snapshot and drops stale queue and zone callbacks on reconnect', () => {
    const listener = vi.fn();
    client.subscribeQueue('zone', listener);
    const old = core.services.RoonApiTransport;
    expect(old.subscribe_queue).not.toHaveBeenCalled();
    expect(listener).toHaveBeenLastCalledWith(null);
    listener.mockClear();
    old.subscribe_zones.mock.calls[0][0]('Changed', { zones_added: [zone] });
    const callback = old.subscribe_queue.mock.calls[0][2];
    callback('Changed', { changes: [{ operation: 'insert', index: 0, items: [item('Stale')] }] });
    expect(listener).not.toHaveBeenCalled();
    mocks.options!.core_unpaired(core);
    expect(core.unsubscribe).not.toHaveBeenCalled();
    expect(listener).toHaveBeenLastCalledWith(null);
    const newCore = makeCore();
    mocks.options!.core_paired(newCore);
    const fresh = newCore.services.RoonApiTransport;
    expect(fresh.subscribe_queue).not.toHaveBeenCalled();
    callback('Subscribed', { items: [item('Current'), item('Stale')] });
    old.subscribe_zones.mock.calls[0][0]('Changed', {
      zones_added: [{ zone_id: 'stale', display_name: 'Stale', state: 'stopped' }],
    });
    mocks.options!.core_unpaired(core);
    expect(client.isConnected()).toBe(true);
    expect(client.getZones()).toEqual([]);
    expect(listener).toHaveBeenLastCalledWith(null);
    fresh.subscribe_zones.mock.calls[0][0]('Changed', { zones_added: [zone] });
    expect(fresh.subscribe_queue).toHaveBeenCalledTimes(1);
    fresh.subscribe_queue.mock.calls[0][2]('Subscribed', { items: [item('Current'), item('Fresh')] });
    expect(listener).toHaveBeenLastCalledWith([track('Fresh')]);
  });

  it('retries a transient terminal response after the initial zone snapshot', () => {
    vi.useFakeTimers();
    const listener = vi.fn();
    const release = client.subscribeQueue('zone', listener);
    const transport = core.services.RoonApiTransport;
    expect(transport.subscribe_queue).not.toHaveBeenCalled();
    transport.subscribe_zones.mock.calls[0][0]('Subscribed', { zones: [zone] });
    const callback = transport.subscribe_queue.mock.calls[0][2];
    listener.mockClear();
    callback('Unsubscribed');
    callback('Subscribed', { items: [item('Current'), item('Stale')] });
    expect(listener).toHaveBeenCalledExactlyOnceWith(null);
    vi.advanceTimersByTime(249);
    expect(transport.subscribe_queue).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    expect(transport.subscribe_queue).toHaveBeenCalledTimes(2);
    transport.subscribe_queue.mock.calls[1][2]('Subscribed', { items: [item('Current'), item('Back')] });
    expect(listener).toHaveBeenLastCalledWith([track('Back')]);
    release();
    mocks.options!.core_unpaired(core);
  });

  it.each(['release', 'zone removal', 'unpair', 'Core replacement'])('cancels the scheduled retry on %s', (event) => {
    vi.useFakeTimers();
    const transport = core.services.RoonApiTransport;
    const zones = transport.subscribe_zones.mock.calls[0][0];
    zones('Changed', { zones_added: [zone] });
    const release = client.subscribeQueue('zone', vi.fn());
    transport.subscribe_queue.mock.calls[0][2]('Unsubscribed');
    expect(vi.getTimerCount()).toBe(1);
    if (event === 'release') release();
    else if (event === 'zone removal') zones('Changed', { zones_removed: ['zone'] });
    else if (event === 'Core replacement') mocks.options!.core_paired(makeCore());
    else mocks.options!.core_unpaired(core);
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(2000);
    expect(transport.subscribe_queue).toHaveBeenCalledTimes(1);
    if (event === 'zone removal') {
      zones('Changed', { zones_added: [zone] });
      expect(transport.subscribe_queue).toHaveBeenCalledTimes(2);
    }
    release();
  });

  it('bounds retries on synchronous subscription errors', () => {
    vi.useFakeTimers();
    const transport = core.services.RoonApiTransport;
    transport.subscribe_zones.mock.calls[0][0]('Changed', { zones_added: [zone] });
    transport.subscribe_queue.mockImplementation(() => { throw new Error('Temporary'); });
    const listener = vi.fn();
    const release = client.subscribeQueue('zone', listener);
    expect(transport.subscribe_queue).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(250);
    expect(transport.subscribe_queue).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(500);
    expect(transport.subscribe_queue).toHaveBeenCalledTimes(3);
    vi.advanceTimersByTime(1000);
    expect(transport.subscribe_queue).toHaveBeenCalledTimes(4);
    expect(vi.getTimerCount()).toBe(0);
    expect(listener).toHaveBeenLastCalledWith(null);
    release();
  });
});
