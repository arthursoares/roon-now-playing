// @vitest-environment node

import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AudioSignalRegistry, type AudioSignalOutput } from './audioSignalRegistry.js';

const outputs: AudioSignalOutput[] = [
  { output_id: 'kitchen-output', display_name: 'Kitchen DAC', zone_id: 'kitchen', zone_name: 'Kitchen' },
  { output_id: 'study-output', display_name: 'Study DAC', zone_id: 'study', zone_name: 'Study' },
];

describe('AudioSignalRegistry', () => {
  let directory = '';

  function registry(options: {
    enabled?: boolean;
    legacyToken?: string;
    legacyOutputId?: string;
  } = {}): AudioSignalRegistry {
    directory ||= mkdtempSync(join(tmpdir(), 'roon-audio-helpers-'));
    return new AudioSignalRegistry(directory, options);
  }

  afterEach(() => {
    if (directory) rmSync(directory, { recursive: true, force: true });
    directory = '';
  });

  it('isolates generated helper tokens and reloads only their digests', () => {
    const first = registry({ enabled: true });
    const kitchen = first.create({ name: 'Kitchen Pi', outputId: 'kitchen-output' }, outputs);
    const study = first.create({ name: 'Study Pi', outputId: 'study-output' }, outputs);

    expect(kitchen.token).not.toBe(study.token);
    expect(first.authenticate('Bearer ' + kitchen.token)?.id).toBe(kitchen.helper.id);
    expect(first.authenticate('Bearer ' + study.token)?.id).toBe(study.helper.id);
    expect(first.authenticate('Bearer wrong-token')).toBeNull();

    const saved = readFileSync(join(directory, 'audio-signal-settings.json'), 'utf8');
    expect(saved).not.toContain(kitchen.token);
    expect(saved).not.toContain(study.token);

    const reloaded = registry({ enabled: true });
    expect(reloaded.authenticate('Bearer ' + kitchen.token)?.outputId).toBe('kitchen-output');
    expect(reloaded.authenticate('Bearer ' + study.token)?.outputId).toBe('study-output');
  });

  it('preserves the environment-backed helper and migrates single-helper settings', () => {
    const first = registry({
      legacyToken: 'existing-secret',
      legacyOutputId: 'kitchen-output',
    });
    expect(first.authenticate('Bearer existing-secret')).toMatchObject({
      id: 'legacy',
      name: 'Existing helper',
      outputId: 'kitchen-output',
    });
    expect(first.adminState(outputs)).toMatchObject({
      configured: true,
      enabled: true,
      mode: 'running',
      outputId: 'kitchen-output',
      helpers: [expect.objectContaining({ id: 'legacy', name: 'Existing helper' })],
    });
  });

  it('retains legacy state while its environment token is temporarily absent', () => {
    const first = registry({ legacyToken: 'existing-secret', legacyOutputId: 'kitchen-output' });
    first.update('legacy', { mode: 'paused', outputId: 'study-output' }, outputs);
    registry({ enabled: true }).create(
      { name: 'Kitchen Pi', outputId: 'kitchen-output' },
      outputs,
    );

    const restored = registry({ legacyToken: 'restored-secret' });
    expect(restored.legacy).toMatchObject({ mode: 'paused', outputId: 'study-output' });
  });

  it('reserves a stored legacy output while its token is absent', () => {
    const first = registry({ legacyToken: 'existing-secret' });
    first.update('legacy', { mode: 'paused', outputId: 'kitchen-output' }, outputs);
    const withoutToken = registry({ enabled: true });
    expect(() => withoutToken.create(
      { name: 'Duplicate', outputId: 'kitchen-output' },
      outputs,
    )).toThrow('already paired');
  });

  it('rejects duplicate output assignments and preserves disconnected bindings', () => {
    const value = registry({ enabled: true });
    const kitchen = value.create({ name: 'Kitchen Pi', outputId: 'kitchen-output' }, outputs);
    expect(() => value.create({ name: 'Duplicate', outputId: 'kitchen-output' }, outputs))
      .toThrow('already paired');

    value.update(kitchen.helper.id, { mode: 'paused' }, []);
    expect(value.get(kitchen.helper.id)).toMatchObject({
      mode: 'paused',
      outputId: 'kitchen-output',
    });
    expect(() => value.update(kitchen.helper.id, { outputId: 'missing' }, []))
      .toThrow('no longer available');
  });

  it('revokes deleted helpers while retaining the legacy registration', () => {
    const value = registry({ enabled: true, legacyToken: 'existing-secret' });
    const created = value.create({ name: 'Kitchen Pi', outputId: 'kitchen-output' }, outputs);
    value.remove(created.helper.id);
    expect(value.authenticate('Bearer ' + created.token)).toBeNull();
    expect(value.authenticateRequest('Bearer ' + created.token)).toMatchObject({
      revoked: true,
      helper: { mode: 'disabled', outputId: null },
    });
    expect(() => value.remove('legacy')).toThrow('cannot be removed');

    const reloaded = registry({ enabled: true, legacyToken: 'existing-secret' });
    expect(reloaded.authenticateRequest('Bearer ' + created.token)).toMatchObject({
      revoked: true,
    });
  });

  it('selects one recently live helper for a grouped zone in Roon output order', () => {
    const value = registry({ enabled: true });
    const kitchen = value.create({ name: 'Kitchen Pi', outputId: 'kitchen-output' }, outputs).helper;
    const study = value.create({ name: 'Study Pi', outputId: 'study-output' }, outputs).helper;
    const grouped = [
      { ...outputs[0], zone_id: 'grouped', zone_name: 'Kitchen + Study' },
      { ...outputs[1], zone_id: 'grouped', zone_name: 'Kitchen + Study' },
    ];

    expect(value.shouldForward(study.id, 'grouped', grouped, 1_000)).toBe(true);
    expect(value.shouldForward(kitchen.id, 'grouped', grouped, 1_010)).toBe(true);
    expect(value.shouldForward(study.id, 'grouped', grouped, 1_020)).toBe(false);
    expect(value.shouldForward(study.id, 'grouped', grouped, 4_500)).toBe(true);
  });

  it('keeps runtime presence in memory and removes it with the helper', () => {
    const value = registry({ enabled: true });
    const created = value.create(
      { name: 'Kitchen Pi', outputId: 'kitchen-output' },
      outputs,
    ).helper;
    value.observe(created.id, {
      hostname: 'kitchen-pi',
      address: '192.168.4.20',
      lastSeenAt: 1_700_000_000_000,
      dac: { name: 'Topping D10s', sampleRate: 96_000, bitDepth: 32 },
    });
    expect(value.adminState(outputs).helpers[0].runtime).toEqual({
      hostname: 'kitchen-pi',
      address: '192.168.4.20',
      lastSeenAt: 1_700_000_000_000,
      dac: { name: 'Topping D10s', sampleRate: 96_000, bitDepth: 32 },
    });

    const reloaded = registry({ enabled: true });
    expect(reloaded.adminState(outputs).helpers[0]).not.toHaveProperty('runtime');
    value.remove(created.id);
    expect(value.adminState(outputs).helpers).toEqual([]);
  });
});
