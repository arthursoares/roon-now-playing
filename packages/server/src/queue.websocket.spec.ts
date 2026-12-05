// @vitest-environment node

import { EventEmitter } from 'events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createServer, type Server } from 'http';
import { type AddressInfo } from 'net';
import { WebSocket } from 'ws';
import type { QueueTrack } from '@roon-screen-cover/shared';
import type { RoonClient } from './roon.js';
import { WebSocketManager } from './websocket.js';

class FakeRoonClient extends EventEmitter {
  zones = [{ id: 'roon-zone', display_name: 'Roon Zone' }];
  readonly queueCallbacks: Array<(tracks: QueueTrack[] | null) => void> = [];
  readonly queueStops: ReturnType<typeof vi.fn>[] = [];
  readonly subscribeQueue = vi.fn((_zoneId: string, callback: (tracks: QueueTrack[] | null) => void) => {
    this.queueCallbacks.push(callback);
    const stop = vi.fn();
    this.queueStops.push(stop);
    return stop;
  });

  isConnected() { return true; }
  getZones() { return this.zones; }
  getNowPlaying() { return null; }
}

describe('WebSocket queue opt-in', () => {
  let server: Server | undefined;
  let manager: WebSocketManager | undefined;
  const sockets: WebSocket[] = [];

  afterEach(async () => {
    await manager?.close();
    manager = undefined;
    for (const socket of sockets) socket.terminate();
    if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = undefined;
    sockets.length = 0;
  });

  it('subscribes only opted-in clients and tears down on switch and disconnect', async () => {
    server = createServer();
    const roon = new FakeRoonClient();
    manager = new WebSocketManager(server, roon as unknown as RoonClient);
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;
    const client = await connect(`ws://127.0.0.1:${port}/ws`, sockets);

    client.socket.send(JSON.stringify({ type: 'subscribe', zone_id: 'roon-zone' }));
    await vi.waitFor(() => expect(client.messages).toContainEqual({
      type: 'album_history', zone_id: 'roon-zone', albums: [],
    }));
    expect(roon.subscribeQueue).not.toHaveBeenCalled();
    expect(client.messages.filter(isRoonQueueMessage)).toHaveLength(0);

    client.socket.send(JSON.stringify({
      type: 'subscribe',
      zone_id: 'roon-zone',
      include_queue: true,
    }));
    await vi.waitFor(() => expect(roon.subscribeQueue).toHaveBeenCalledTimes(1));

    const tracks = [{ title: 'Next', artist: 'Artist', duration_seconds: 123 }];
    roon.queueCallbacks[0](tracks);
    await vi.waitFor(() => expect(client.messages).toContainEqual({
      type: 'queue',
      zone_id: 'roon-zone',
      tracks,
    }));

    client.socket.send(JSON.stringify({
      type: 'subscribe',
      zone_id: 'external-zone',
      include_queue: true,
    }));
    await vi.waitFor(() => {
      expect(roon.queueStops[0]).toHaveBeenCalledTimes(1);
      expect(client.messages).toContainEqual({
        type: 'queue',
        zone_id: 'external-zone',
        tracks: null,
      });
    });

    client.socket.send(JSON.stringify({
      type: 'subscribe',
      zone_id: 'roon-zone',
      include_queue: true,
    }));
    await vi.waitFor(() => expect(roon.subscribeQueue).toHaveBeenCalledTimes(2));
    const oldZoneMessages = client.messages.filter(isRoonQueueMessage).length;
    roon.queueCallbacks[0]([{ title: 'Stale', artist: 'Old' }]);
    roon.emit('seek', 'roon-zone', 42);
    await vi.waitFor(() => expect(client.messages).toContainEqual({
      type: 'seek', zone_id: 'roon-zone', seek_position: 42,
    }));
    expect(client.messages.filter(isRoonQueueMessage)).toHaveLength(oldZoneMessages);

    client.socket.send(JSON.stringify({ type: 'unsubscribe' }));
    await vi.waitFor(() => expect(roon.queueStops[1]).toHaveBeenCalledTimes(1));
    client.socket.send(JSON.stringify({
      type: 'subscribe', zone_id: 'roon-zone', include_queue: true,
    }));
    await vi.waitFor(() => expect(roon.subscribeQueue).toHaveBeenCalledTimes(3));
    client.socket.close();
    await new Promise<void>((resolve) => client.socket.once('close', () => resolve()));
    await vi.waitFor(() => expect(roon.queueStops[2]).toHaveBeenCalledTimes(1));
  });

  it('starts a pending queue when Roon discovers the zone, without restarting it on zones updates', async () => {
    server = createServer();
    const roon = new FakeRoonClient();
    const knownZones = roon.zones;
    roon.zones = [];
    manager = new WebSocketManager(server, roon as unknown as RoonClient);
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;
    const client = await connect(`ws://127.0.0.1:${port}/ws`, sockets);
    client.socket.send(JSON.stringify({
      type: 'subscribe', zone_id: 'roon-zone', include_queue: true,
    }));
    await vi.waitFor(() => expect(client.messages).toContainEqual({
      type: 'queue', zone_id: 'roon-zone', tracks: null,
    }));
    expect(roon.subscribeQueue).not.toHaveBeenCalled();

    roon.zones = knownZones;
    roon.emit('zones', knownZones);
    roon.emit('zones', knownZones);
    expect(roon.subscribeQueue).toHaveBeenCalledExactlyOnceWith('roon-zone', expect.any(Function));
    const tracks = [{ title: 'Discovered', artist: 'Artist' }];
    roon.queueCallbacks[0](tracks);
    await vi.waitFor(() => expect(client.messages).toContainEqual({
      type: 'queue', zone_id: 'roon-zone', tracks,
    }));
  });

  it('releases the queue subscription once during shutdown', async () => {
    server = createServer();
    const roon = new FakeRoonClient();
    manager = new WebSocketManager(server, roon as unknown as RoonClient);
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;
    const client = await connect(`ws://127.0.0.1:${port}/ws`, sockets);
    client.socket.send(JSON.stringify({
      type: 'subscribe', zone_id: 'roon-zone', include_queue: true,
    }));
    await vi.waitFor(() => expect(roon.subscribeQueue).toHaveBeenCalledTimes(1));
    await manager.close();
    expect(roon.queueStops[0]).toHaveBeenCalledTimes(1);
  });
});

function isRoonQueueMessage(message: unknown): boolean {
  if (!message || typeof message !== 'object') return false;
  const value = message as { type?: unknown; zone_id?: unknown };
  return value.type === 'queue' && value.zone_id === 'roon-zone';
}

async function connect(url: string, sockets: WebSocket[]) {
  const socket = new WebSocket(url);
  sockets.push(socket);
  const messages: unknown[] = [];
  socket.on('message', (data) => messages.push(JSON.parse(data.toString())));
  await new Promise<void>((resolve, reject) => {
    socket.once('open', resolve);
    socket.once('error', reject);
  });
  return { socket, messages };
}
