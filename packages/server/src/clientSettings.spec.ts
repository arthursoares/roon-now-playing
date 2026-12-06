import { describe, it, expect, afterEach } from 'vitest';
import fs from 'fs';
import { ClientSettingsStore, type ClientSettings } from './clientSettings.js';

const TEST_FILE = './test-client-settings.json';

describe('ClientSettingsStore', () => {
  afterEach(() => {
    if (fs.existsSync(TEST_FILE)) fs.unlinkSync(TEST_FILE);
  });

  it('should return null for unknown device', () => {
    const store = new ClientSettingsStore(TEST_FILE);
    expect(store.get('unknown')).toBeNull();
  });

  it('should persist and retrieve settings', () => {
    const store = new ClientSettingsStore(TEST_FILE);
    const settings: ClientSettings = {
      layout: 'visualizer',
      font: 'inter' as const,
      background: 'gradient-radial' as const,
      scene: 'halo',
      visualizerRenderScale: 0.75,
      zoneId: 'zone-1',
      zoneName: 'HiFi',
      fontScaleOverride: null,
      artworkScaleOverride: 72,
      enabledLayouts: ['ambient', 'cover'],
      lockInteractions: false,
    };
    store.set('device-1', settings);
    expect(store.get('device-1')).toEqual({ ...settings, showRatingMetadata: true });

    const persisted = JSON.parse(fs.readFileSync(TEST_FILE, 'utf8'));
    expect(persisted['device-1']).toEqual({ ...settings, showRatingMetadata: true });
  });

  it('should persist lockInteractions across a reload', () => {
    const store1 = new ClientSettingsStore(TEST_FILE);
    store1.set('device-1', {
      layout: 'detailed' as const,
      font: 'system' as const,
      background: 'black' as const,
      zoneId: null,
      zoneName: null,
      fontScaleOverride: null,
      artworkScaleOverride: null,
      enabledLayouts: null,
      lockInteractions: true,
    });

    const store2 = new ClientSettingsStore(TEST_FILE);
    expect(store2.get('device-1')!.lockInteractions).toBe(true);
  });

  it('should load from disk on construction', () => {
    const store1 = new ClientSettingsStore(TEST_FILE);
    store1.set('device-1', {
      layout: 'minimal' as const,
      font: 'system' as const,
      background: 'black' as const,
      zoneId: null,
      zoneName: null,
      fontScaleOverride: null,
      artworkScaleOverride: 80,
      enabledLayouts: ['minimal'],
      lockInteractions: false,
    });

    const store2 = new ClientSettingsStore(TEST_FILE);
    const loaded = store2.get('device-1');
    expect(loaded).not.toBeNull();
    expect(loaded!.layout).toBe('minimal');
    expect(loaded!.artworkScaleOverride).toBe(80);
    expect(loaded!.enabledLayouts).toEqual(['minimal']);
  });

  it('fills new optional settings when loading a legacy file', () => {
    fs.writeFileSync(TEST_FILE, JSON.stringify({
      'device-1': {
        layout: 'minimal',
        font: 'system',
        background: 'black',
        zoneId: null,
        zoneName: null,
        fontScaleOverride: null,
      },
      'device-2': { layout: 'visualizer', scene: 'invalid', visualizerRenderScale: '0.75' },
    }));

    const store = new ClientSettingsStore(TEST_FILE);

    expect(store.get('device-1')).toMatchObject({
      artworkScaleOverride: null,
      enabledLayouts: null,
      lockInteractions: false,
      showRatingMetadata: true,
      visualizerRenderScale: null,
    });
    expect(store.get('device-1')?.scene).toBeUndefined();
    expect(store.get('device-2')?.scene).toBeUndefined();
    expect(store.get('device-2')?.visualizerRenderScale).toBeNull();
  });

  it('should delete settings', () => {
    const store = new ClientSettingsStore(TEST_FILE);
    store.set('device-1', {
      layout: 'detailed' as const,
      font: 'system' as const,
      background: 'black' as const,
      zoneId: null,
      zoneName: null,
      fontScaleOverride: null,
      artworkScaleOverride: null,
      enabledLayouts: null,
      lockInteractions: false,
    });
    store.delete('device-1');
    expect(store.get('device-1')).toBeNull();
  });
});
