// @vitest-environment node

import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { WebSocket } from 'ws';
import type { NowPlaying, ServerMessage } from '@roon-screen-cover/shared';
import type { RoonClient } from './roon.js';
import { WebSocketManager } from './websocket.js';

describe('WebSocket previous track payload', () => {
  let server: Server | undefined;
  const sockets: WebSocket[] = [];

  afterEach(async () => {
    for (const socket of sockets.splice(0)) socket.terminate();
    if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = undefined;
  });

  it('includes previous track in initial and live payloads and omits it when unavailable', async () => {
    const initial = nowPlaying('Current', { title: 'Earlier', artist: 'Earlier Artist' });
    const roon = Object.assign(new EventEmitter(), {
      getZones: () => [{ id: 'room', display_name: 'Room' }],
      getNowPlaying: () => initial,
      isConnected: () => true,
    });
    server = createServer();
    new WebSocketManager(server, roon as unknown as RoonClient);
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));

    const socket = new WebSocket(`ws://127.0.0.1:${(server.address() as AddressInfo).port}/ws`);
    sockets.push(socket);
    const messages: ServerMessage[] = [];
    socket.on('message', data => messages.push(JSON.parse(data.toString())));
    await new Promise<void>((resolve, reject) => {
      socket.once('open', resolve);
      socket.once('error', reject);
    });
    socket.send(JSON.stringify({ type: 'subscribe', zone_id: 'room' }));

    await vi.waitFor(() => expect(messages).toContainEqual(expect.objectContaining({
      type: 'now_playing',
      previous_track: { title: 'Earlier', artist: 'Earlier Artist' },
    })));

    roon.emit('now_playing', nowPlaying('Next', { title: 'Current', artist: 'Artist' }));
    await vi.waitFor(() => expect(messages).toContainEqual(expect.objectContaining({
      type: 'now_playing',
      track: expect.objectContaining({ title: 'Next' }),
      previous_track: { title: 'Current', artist: 'Artist' },
    })));

    roon.emit('now_playing', nowPlaying('No Prior'));
    await vi.waitFor(() => {
      const payload = [...messages].reverse().find(message =>
        message.type === 'now_playing' && message.track?.title === 'No Prior'
      );
      expect(payload).toBeDefined();
      expect(payload).not.toHaveProperty('previous_track');
    });
  });
});

function nowPlaying(title: string, previous_track?: NowPlaying['previous_track']): NowPlaying {
  return {
    zone_id: 'room',
    state: 'playing',
    seek_position: 0,
    track: {
      title,
      artist: 'Artist',
      album: 'Album',
      duration_seconds: 180,
      artwork_key: null,
    },
    ...(previous_track ? { previous_track } : {}),
  };
}
