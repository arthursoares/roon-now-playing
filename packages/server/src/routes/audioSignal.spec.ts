// @vitest-environment node

import express from 'express';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AudioSignalRegistry, type AudioSignalOutput } from '../audioSignalRegistry.js';
import { createAudioSignalAdminRouter, createAudioSignalRouter } from './audioSignal.js';

const signal = {
  sample_rate: 48_000,
  format: 'S32_LE',
  peak_dbfs: [-3, -6],
  rms_dbfs: [-15, -18],
  spectrum_dbfs: Array<number>(24).fill(-34),
};
const outputs: AudioSignalOutput[] = [
  { output_id: 'kitchen-output', display_name: 'Kitchen DAC', zone_id: 'kitchen', zone_name: 'Kitchen' },
  { output_id: 'study-output', display_name: 'Study DAC', zone_id: 'study', zone_name: 'Study' },
];

describe('experimental audio signal ingress', () => {
  let server: Server | undefined;
  let directory = '';
  const forward = vi.fn();

  async function start(options: { legacy?: boolean; enabled?: boolean } = {}) {
    directory = mkdtempSync(join(tmpdir(), 'roon-audio-router-'));
    const registry = new AudioSignalRegistry(directory, {
      enabled: options.enabled,
      legacyToken: options.legacy === false ? undefined : 'legacy-token',
      legacyOutputId: options.legacy === false ? undefined : 'kitchen-output',
    });
    const app = express();
    app.use('/admin', createAudioSignalAdminRouter(registry, () => outputs));
    app.use('/signal', createAudioSignalRouter({
      registry,
      resolveZone: (outputId) => outputs.find((output) => output.output_id === outputId)?.zone_id ?? null,
      listOutputs: () => outputs,
      forward,
    }));
    server = createServer(app);
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
    return { origin, registry };
  }

  afterEach(async () => {
    if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
    if (directory) rmSync(directory, { recursive: true, force: true });
    server = undefined;
    directory = '';
    forward.mockClear();
  });

  const auth = (token: string) => ({ authorization: 'Bearer ' + token });
  const post = (
    origin: string,
    token: string,
    payload: unknown = signal,
    hostname?: string,
  ) => fetch(origin + '/signal', {
    method: 'POST',
    headers: {
      ...auth(token),
      'content-type': 'application/json',
      ...(hostname ? { 'x-audio-signal-host': hostname } : {}),
    },
    body: JSON.stringify(payload),
  });

  it('keeps the legacy control and ingress contract', async () => {
    const { origin } = await start();
    expect((await fetch(origin + '/signal/control')).status).toBe(401);
    expect(await (await fetch(origin + '/signal/control', { headers: auth('legacy-token') })).json())
      .toEqual({ enabled: true });
    expect((await post(origin, 'legacy-token')).status).toBe(204);
    expect(forward).toHaveBeenLastCalledWith('kitchen', signal);

    const paused = await fetch(origin + '/admin', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ mode: 'paused' }),
    });
    expect(await paused.json()).toMatchObject({ mode: 'paused', outputId: 'kitchen-output' });
    expect((await post(origin, 'legacy-token')).status).toBe(503);
  });

  it('creates two independently authenticated and rate-limited helpers', async () => {
    const { origin } = await start({ legacy: false, enabled: true });
    const create = (name: string, outputId: string) => fetch(origin + '/admin/helpers', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name, outputId }),
    });
    const kitchen = await (await create('Kitchen Pi', 'kitchen-output')).json();
    const study = await (await create('Study Pi', 'study-output')).json();
    expect(kitchen.token).not.toBe(study.token);

    expect((await post(origin, kitchen.token)).status).toBe(204);
    expect((await post(origin, kitchen.token)).status).toBe(429);
    expect((await post(origin, study.token)).status).toBe(204);
    expect(forward.mock.calls.map(([zone]) => zone)).toEqual(['kitchen', 'study']);
    expect((await post(origin, 'wrong')).status).toBe(401);
  });

  it('reports authenticated helper presence and last valid DAC details', async () => {
    const { origin } = await start({ legacy: false, enabled: true });
    const registration = await fetch(origin + '/admin/helpers', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Kitchen Pi', outputId: 'kitchen-output' }),
    });
    const created = await registration.json();

    await fetch(origin + '/signal/control', {
      headers: {
        ...auth(created.token),
        'x-audio-signal-host': ' kitchen-pi.local ',
        'x-forwarded-for': '203.0.113.8',
      },
    });
    let helper = (await (await fetch(origin + '/admin')).json()).helpers[0];
    expect(helper.runtime).toMatchObject({
      hostname: 'kitchen-pi.local',
      address: '127.0.0.1',
      lastSeenAt: expect.any(Number),
    });
    expect(JSON.stringify(helper.runtime)).not.toContain('203.0.113.8');

    expect((await post(origin, created.token, {
      ...signal,
      sample_rate: 192_000,
      dac: { name: 'Topping D10s', bit_depth: 32 },
    }, 'kitchen-pi.local')).status).toBe(204);
    helper = (await (await fetch(origin + '/admin')).json()).helpers[0];
    expect(helper.runtime.dac).toEqual({
      name: 'Topping D10s',
      sampleRate: 192_000,
      bitDepth: 32,
    });

    expect((await post(origin, created.token, { ...signal, sample_rate: 0 }, 'spoofed')).status)
      .toBe(400);
    helper = (await (await fetch(origin + '/admin')).json()).helpers[0];
    expect(helper.runtime.hostname).toBe('kitchen-pi.local');
    expect(helper.runtime.dac.sampleRate).toBe(192_000);
  });

  it('does not expose tokens in Admin state and revokes removed helpers', async () => {
    const { origin } = await start({ legacy: false, enabled: true });
    const registration = await fetch(origin + '/admin/helpers', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Kitchen Pi', outputId: 'kitchen-output' }),
    });
    expect(registration.status).toBe(201);
    expect(registration.headers.get('cache-control')).toBe('no-store');
    const created = await registration.json();
    const state = await (await fetch(origin + '/admin')).text();
    expect(state).not.toContain(created.token);
    expect(state).toContain('Kitchen Pi');

    expect((await fetch(origin + '/admin/helpers/' + created.helper.id, { method: 'DELETE' })).status)
      .toBe(200);
    expect((await post(origin, created.token)).status).toBe(401);
    expect(await (await fetch(origin + '/signal/control', {
      headers: auth(created.token),
    })).text()).toBe('{"enabled":false,"shutdown":true}');
    expect((await fetch(origin + '/signal/outputs', {
      headers: auth(created.token),
    })).status).toBe(401);
  });

  it('prevents assigning the same Roon output twice', async () => {
    const { origin } = await start({ legacy: false, enabled: true });
    const body = JSON.stringify({ name: 'Kitchen Pi', outputId: 'kitchen-output' });
    expect((await fetch(origin + '/admin/helpers', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body,
    })).status).toBe(201);
    const duplicate = await fetch(origin + '/admin/helpers', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body,
    });
    expect(duplicate.status).toBe(409);
    expect(await duplicate.text()).toContain('already paired');
  });

  it('returns exact helper control responses for pause and shutdown', async () => {
    const { origin } = await start({ legacy: false, enabled: true });
    const created = await (await fetch(origin + '/admin/helpers', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Kitchen Pi', outputId: 'kitchen-output' }),
    })).json();
    const control = () => fetch(origin + '/signal/control', { headers: auth(created.token) });
    await fetch(origin + '/admin/helpers/' + created.helper.id, {
      method: 'PATCH', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ mode: 'paused' }),
    });
    expect(await (await control()).text()).toBe('{"enabled":false}');
    await fetch(origin + '/admin/helpers/' + created.helper.id, {
      method: 'PATCH', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ mode: 'disabled' }),
    });
    expect(await (await control()).text()).toBe('{"enabled":false,"shutdown":true}');
  });

  it('rejects malformed frames before forwarding', async () => {
    const { origin } = await start();
    for (const payload of [
      { ...signal, sample_rate: 0 },
      { ...signal, peak_dbfs: [2, -4] },
      { ...signal, spectrum_dbfs: [-30] },
      { ...signal, format: 'DSD_U32_BE' },
    ]) {
      expect((await post(origin, 'legacy-token', payload)).status).toBe(400);
    }
    expect(forward).not.toHaveBeenCalled();
  });
});
