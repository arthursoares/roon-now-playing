// @vitest-environment node

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createServer, type Server } from 'http';
import { AddressInfo } from 'net';
import { WebSocket } from 'ws';
import { WebSocketManager } from './websocket.js';
import { ClientSettingsStore } from './clientSettings.js';
import fs from 'fs';
import { DEFAULT_DISPLAY_SETTINGS } from '@roon-screen-cover/shared';

const TEST_FILE = './test-websocket-client-settings.json';

describe('WebSocketManager settings replay', () => {
  let server: Server | undefined;
  const sockets: WebSocket[] = [];

  afterEach(async () => {
    for (const socket of sockets) socket.close();
    if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
    if (fs.existsSync(TEST_FILE)) fs.unlinkSync(TEST_FILE);
  });

  it('replays all persisted overrides when a display reconnects', async () => {
    server = createServer();
    const manager = new WebSocketManager(server, null);
    manager.setClientSettingsStore(new ClientSettingsStore(TEST_FILE));
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;

    const first = await connect(`ws://127.0.0.1:${port}/ws`, sockets);
    await vi.waitFor(() => expect(first.messages).toContainEqual({
      type: 'display_settings_update',
      settings: expect.objectContaining({
        idleMode: DEFAULT_DISPLAY_SETTINGS.idleMode,
        idleDelayMinutes: DEFAULT_DISPLAY_SETTINGS.idleDelayMinutes,
        nightDimmingEnabled: DEFAULT_DISPLAY_SETTINGS.nightDimmingEnabled,
      }),
    }));
    first.socket.send(JSON.stringify(metadata('screen:one')));
    await vi.waitFor(() => expect(manager.getClientById('screen:one')).toBeDefined());
    expect(manager.getAllClientsMetadata()[0]?.showRatingMetadata).toBe(true);

    const sibling = await connect(`ws://127.0.0.1:${port}/ws`, sockets);
    sibling.socket.send(JSON.stringify(metadata('screen:two')));
    await vi.waitFor(() => expect(manager.getClientById('screen:two')).toBeDefined());
    const admin = await connect(`ws://127.0.0.1:${port}/ws?admin=true`, sockets);

    expect(manager.pushSettingsToClient('screen:one', {
      scene: 'halo',
      visualizerRenderScale: 0.75,
      artworkScaleOverride: 68,
      enabledLayouts: ['ambient', 'cover'],
      lockInteractions: true,
      showRatingMetadata: false,
    })).toBe(true);
    expect(manager.getAllClientsMetadata()[0]?.showRatingMetadata).toBe(false);
    await vi.waitFor(() => {
      expect(first.messages).toContainEqual(expect.objectContaining({
        type: 'remote_settings',
        scene: 'halo',
        visualizerRenderScale: 0.75,
        lockInteractions: true,
        showRatingMetadata: false,
      }));
      expect(sibling.messages).toContainEqual(expect.objectContaining({
        type: 'remote_settings',
        scene: 'halo',
        visualizerRenderScale: 0.75,
        lockInteractions: true,
        showRatingMetadata: false,
      }));
      expect(admin.messages).toContainEqual(expect.objectContaining({
        type: 'client_updated',
        client: expect.objectContaining({ showRatingMetadata: false, scene: 'halo', visualizerRenderScale: 0.75 }),
      }));
    });
    // A display may report URL overrides; these must not replace the admin selection on disk.
    first.socket.send(JSON.stringify({ ...metadata('screen:one'), scene: 'liquid', visualizerRenderScale: 1 }));
    await vi.waitFor(() => {
      expect(first.messages.filter((message) => (message as { type: string }).type === 'connection')).toHaveLength(3);
    });
    first.socket.close();
    await new Promise<void>((resolve) => first.socket.once('close', () => resolve()));
    sibling.socket.close();
    await new Promise<void>((resolve) => sibling.socket.once('close', () => resolve()));
    manager.setClientSettingsStore(new ClientSettingsStore(TEST_FILE));

    const second = await connect(`ws://127.0.0.1:${port}/ws`, sockets);
    second.socket.send(JSON.stringify(metadata('screen:two')));

    await vi.waitFor(() => {
      expect(second.messages).toContainEqual(expect.objectContaining({
        type: 'remote_settings',
        scene: 'halo',
        visualizerRenderScale: 0.75,
        artworkScaleOverride: 68,
        enabledLayouts: ['ambient', 'cover'],
        lockInteractions: true,
        showRatingMetadata: false,
      }));
    });

    const updatedSettings = { ...DEFAULT_DISPLAY_SETTINGS, idleMode: 'black' as const, idleDelayMinutes: 9 };
    manager.broadcastDisplaySettings(updatedSettings);
    await vi.waitFor(() => expect(second.messages).toContainEqual({
      type: 'display_settings_update',
      settings: updatedSettings,
    }));

    expect(manager.removeClient('screen:two')).toBe(true);
    const reset = await connect(`ws://127.0.0.1:${port}/ws`, sockets);
    reset.socket.send(JSON.stringify(metadata('screen:after-reset')));
    await vi.waitFor(() => expect(manager.getAllClientsMetadata()[0]?.showRatingMetadata).toBe(true));
  });

  it('replays authoritative null overrides on first registration', async () => {
    const store = new ClientSettingsStore(TEST_FILE);
    store.set('screen', {
      layout: 'detailed',
      font: 'system',
      background: 'black',
      zoneId: null,
      zoneName: null,
      fontScaleOverride: null,
      artworkScaleOverride: null,
      enabledLayouts: null,
      lockInteractions: false,
    });
    server = createServer();
    const manager = new WebSocketManager(server, null);
    manager.setClientSettingsStore(store);
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;

    const client = await connect(`ws://127.0.0.1:${port}/ws`, sockets);
    client.socket.send(JSON.stringify(metadata('screen:new-session')));

    await vi.waitFor(() => {
      expect(client.messages).toContainEqual(expect.objectContaining({
        type: 'remote_settings',
        visualizerRenderScale: null,
        fontScaleOverride: null,
        artworkScaleOverride: null,
        enabledLayouts: null,
        lockInteractions: false,
        showRatingMetadata: true,
      }));
    });
  });

  it('sends each area’s meter feed to all its opted-in displays', async () => {
    server = createServer();
    const manager = new WebSocketManager(server, null);
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;
    const url = `ws://127.0.0.1:${port}/ws`;
    const zones = ['office', 'office', 'hifi', 'office'];
    const displays = await Promise.all(zones.map(() => connect(url, sockets)));
    displays.forEach(({ socket }, index) => {
      socket.send(JSON.stringify({
        ...metadata(`display:${index}`),
        zoneId: zones[index],
        audioSignal: index !== 3,
      }));
    });
    await vi.waitFor(() => {
      displays.forEach((_display, index) => expect(manager.getClientById(`display:${index}`)).toBeDefined());
    });

    const officeSignal = {
      sample_rate: 48000,
      format: 'S32_LE',
      dac: { name: 'Office DAC', bit_depth: 32 },
      peak_dbfs: [-3, -6],
      rms_dbfs: [-15, -18],
    } as const;
    const hifiSignal = { ...officeSignal, sample_rate: 192000, dac: { name: 'Topping D10s', bit_depth: 32 } };
    manager.publishAudioSignal('office', { ...officeSignal, peak_dbfs: [...officeSignal.peak_dbfs], rms_dbfs: [...officeSignal.rms_dbfs] });
    manager.publishAudioSignal('hifi', { ...hifiSignal, peak_dbfs: [...hifiSignal.peak_dbfs], rms_dbfs: [...hifiSignal.rms_dbfs] });

    const sentinel = { ...DEFAULT_DISPLAY_SETTINGS, idleDelayMinutes: 21 };
    manager.broadcastDisplaySettings(sentinel);
    await vi.waitFor(() => {
      for (const display of displays) {
        expect(display.messages).toContainEqual({ type: 'display_settings_update', settings: sentinel });
      }
    });
    const officePacket = { type: 'audio_signal', zone_id: 'office', signal: officeSignal };
    const hifiPacket = { type: 'audio_signal', zone_id: 'hifi', signal: hifiSignal };
    for (const display of displays.slice(0, 2)) {
      expect(display.messages).toContainEqual(officePacket);
      expect(display.messages).not.toContainEqual(hifiPacket);
    }
    expect(displays[2].messages).toContainEqual(hifiPacket);
    expect(displays[2].messages).not.toContainEqual(officePacket);
    expect(displays[3].messages).not.toContainEqual(officePacket);
    expect(displays[3].messages).not.toContainEqual(hifiPacket);
  });
});

function metadata(clientId: string) {
  return {
    type: 'client_metadata',
    clientId,
    layout: 'detailed',
    font: 'system',
    background: 'black',
    zoneId: null,
    zoneName: null,
    userAgent: null,
  };
}

async function connect(url: string, sockets: WebSocket[]) {
  const socket = new WebSocket(url);
  sockets.push(socket);
  const messages: unknown[] = [];
  socket.on('message', (data) => messages.push(JSON.parse(data.toString())));
  await new Promise<void>((resolve, reject) => {
    socket.once('open', () => resolve());
    socket.once('error', reject);
  });
  return { socket, messages };
}
