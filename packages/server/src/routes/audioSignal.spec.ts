// @vitest-environment node

import { afterEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AudioSignalControl, createAudioSignalAdminRouter, createAudioSignalRouter } from './audioSignal.js';

const signal = {
  sample_rate: 48000,
  format: 'S32_LE',
  peak_dbfs: [-3, -6],
  rms_dbfs: [-15, -18],
  spectrum_dbfs: Array<number>(24).fill(-34),
};

describe('experimental audio signal ingress', () => {
  let server: Server;
  let dataDir: string;
  let availableOutputs: Array<{ output_id: string; display_name: string; zone_id: string }>;
  const forward = vi.fn();

  async function start(
    resolveZone: (outputId: string | null) => string | null = () => 'paired-zone',
    configured = true,
    fallbackOutputId?: string,
  ): Promise<string> {
    forward.mockClear();
    availableOutputs = [
      { output_id: 'out', display_name: 'DAC', zone_id: 'paired-zone' },
      { output_id: 'admin-output', display_name: 'Admin DAC', zone_id: 'paired-zone' },
    ];
    dataDir = mkdtempSync(join(tmpdir(), 'roon-audio-control-'));
    const control = configured ? new AudioSignalControl(dataDir, fallbackOutputId) : null;
    const app = express();
    app.use('/admin', createAudioSignalAdminRouter(
      control,
      () => availableOutputs,
    ));
    if (control) {
      app.use('/signal', createAudioSignalRouter({
        token: 'test-token',
        control,
        resolveZone,
        listOutputs: () => [{ output_id: 'out', display_name: 'DAC', zone_id: 'paired-zone' }],
        forward,
      }));
    }
    server = createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}/signal`;
  }

  afterEach(async () => {
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
    if (dataDir) rmSync(dataDir, { recursive: true, force: true });
  });

  function post(url: string, payload: unknown, token = 'test-token') {
    return fetch(url, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
  }

  function patch(url: string, payload: unknown) {
    return fetch(new URL('/admin', url), {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
  }

  it('pauses ingress and preserves the helper state across restarts', async () => {
    const url = await start();
    const getControl = () => fetch(`${url}/control`, { headers: { authorization: 'Bearer test-token' } });
    expect((await fetch(`${url}/control`)).status).toBe(401);
    const initial = await getControl();
    expect(initial.headers.get('cache-control')).toBe('no-store');
    expect(await initial.json()).toEqual({ enabled: true });

    expect(await (await patch(url, { mode: 'paused' })).json()).toMatchObject({
      configured: true, enabled: false, mode: 'paused', outputId: null,
    });
    expect(await (await getControl()).json()).toEqual({ enabled: false });
    expect(new AudioSignalControl(dataDir).enabled).toBe(false);
    expect((await post(url, signal)).status).toBe(503);
    expect(forward).not.toHaveBeenCalled();

    expect((await patch(url, { enabled: 'false' })).status).toBe(400);
    expect(await (await patch(url, { enabled: true })).json()).toMatchObject({
      configured: true, enabled: true, mode: 'running', outputId: null,
    });
    expect(await (await getControl()).json()).toEqual({ enabled: true });
    expect((await post(url, signal)).status).toBe(204);
  });

  it('only sends a shutdown command while the saved mode is disabled', async () => {
    const url = await start();
    const getControl = () => fetch(`${url}/control`, { headers: { authorization: 'Bearer test-token' } });

    expect(await (await patch(url, { mode: 'disabled' })).json()).toMatchObject({
      configured: true, enabled: false, mode: 'disabled', outputId: null,
    });
    expect(await (await getControl()).text()).toBe('{"enabled":false,"shutdown":true}');
    expect((await fetch(`${url}/control`)).status).toBe(401);
    expect(new AudioSignalControl(dataDir).mode).toBe('disabled');
    expect((await post(url, signal)).status).toBe(503);
    expect(forward).not.toHaveBeenCalled();

    expect((await patch(url, { mode: 'shutdown' })).status).toBe(400);
    expect((await patch(url, { enabled: true })).status).toBe(409);
    expect(await (await patch(url, { mode: 'running' })).json()).toMatchObject({
      configured: true, enabled: true, mode: 'running', outputId: null,
    });
    expect(await (await getControl()).json()).toEqual({ enabled: true });
  });

  it('loads the legacy pause setting', async () => {
    await start();
    const settings = join(dataDir, 'audio-signal-settings.json');
    writeFileSync(settings, '{"enabled":false}');
    const legacy = new AudioSignalControl(dataDir, 'environment-output');
    expect(legacy.mode).toBe('paused');
    expect(legacy.outputId).toBe('environment-output');
    writeFileSync(settings, '{"enabled":true}');
    expect(new AudioSignalControl(dataDir).mode).toBe('running');
    writeFileSync(settings, '{"mode":"paused"}');
    expect(new AudioSignalControl(dataDir, 'environment-output').outputId).toBe('environment-output');
  });

  it('uses the environment output until Admin saves a selection', async () => {
    let resolvedOutput: string | null = null;
    const url = await start((outputId) => {
      resolvedOutput = outputId;
      return outputId ? 'paired-zone' : null;
    }, true, 'environment-output');

    const initial = await fetch(new URL('/admin', url));
    expect(await initial.json()).toMatchObject({
      outputId: 'environment-output',
      outputs: expect.arrayContaining([
        { output_id: 'out', display_name: 'DAC', zone_id: 'paired-zone' },
      ]),
    });
    expect((await post(url, signal)).status).toBe(204);
    expect(resolvedOutput).toBe('environment-output');

    expect(await (await patch(url, { outputId: 'admin-output' })).json()).toMatchObject({
      mode: 'running',
      outputId: 'admin-output',
    });
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect((await post(url, signal)).status).toBe(204);
    expect(resolvedOutput).toBe('admin-output');
    expect(await (await patch(url, { mode: 'paused' })).json()).toMatchObject({
      mode: 'paused',
      outputId: 'admin-output',
    });
    const reloaded = new AudioSignalControl(dataDir, 'different-environment-output');
    expect(reloaded.mode).toBe('paused');
    expect(reloaded.outputId).toBe('admin-output');
  });

  it('does not persist the environment fallback during mode-only saves', async () => {
    const url = await start(undefined, true, 'first-environment-output');
    expect(await (await patch(url, { mode: 'paused' })).json()).toMatchObject({
      mode: 'paused',
      outputId: 'first-environment-output',
    });

    const reloaded = new AudioSignalControl(dataDir, 'second-environment-output');
    expect(reloaded.mode).toBe('paused');
    expect(reloaded.outputId).toBe('second-environment-output');
  });

  it('preserves a disconnected selection and validates output changes', async () => {
    const url = await start();
    availableOutputs.push({
      output_id: 'disconnected-output',
      display_name: 'Temporary DAC',
      zone_id: 'temporary-zone',
    });
    const selected = await (await patch(url, { outputId: 'disconnected-output' })).json();
    expect(selected).toMatchObject({ outputId: 'disconnected-output' });
    expect(selected.outputs).toEqual(expect.arrayContaining([
      expect.objectContaining({ output_id: 'disconnected-output' }),
    ]));
    availableOutputs = [];
    expect(await (await fetch(new URL('/admin', url))).json()).toMatchObject({
      outputId: 'disconnected-output',
      outputs: [],
    });
    expect((await patch(url, { outputId: 'missing-output' })).status).toBe(409);
    expect((await patch(url, { outputId: 'disconnected-output' })).status).toBe(200);
    expect((await patch(url, { outputId: '' })).status).toBe(400);
    expect((await patch(url, { outputId: 'bad\noutput' })).status).toBe(400);
    expect((await patch(url, {})).status).toBe(400);
  });

  it('keeps the active setting when a change cannot be saved', async () => {
    const url = await start();
    rmSync(dataDir, { recursive: true });
    writeFileSync(dataDir, 'the data directory is no longer writable');
    expect((await patch(url, { mode: 'disabled' })).status).toBe(500);
    const status = await fetch(new URL('/admin', url));
    expect(await status.json()).toMatchObject({
      configured: true, enabled: true, mode: 'running', outputId: null,
    });
  });

  it('reports the experimental helper as unavailable without a configured token', async () => {
    const url = await start(undefined, false);
    const status = await fetch(new URL('/admin', url));
    expect(await status.json()).toMatchObject({
      configured: false, enabled: false, mode: 'paused', outputId: null, outputs: [],
    });
    expect((await patch(url, { mode: 'running' })).status).toBe(409);
  });

  it('authenticates before accepting signals or listing outputs', async () => {
    const url = await start();
    expect((await post(url, signal, 'wrong')).status).toBe(401);
    expect((await fetch(`${url}/outputs`)).status).toBe(401);
    const outputs = await fetch(`${url}/outputs`, { headers: { authorization: 'Bearer test-token' } });
    expect(await outputs.json()).toEqual({
      outputs: [{ output_id: 'out', display_name: 'DAC', zone_id: 'paired-zone' }],
    });
    expect(forward).not.toHaveBeenCalled();
  });

  it('forwards well-formed data only to the current registered zone', async () => {
    let zone = 'paired-zone';
    const url = await start(() => zone);
    expect((await post(url, { ...signal, zone_id: 'untrusted-zone', samples: [1, 2] })).status).toBe(204);
    expect(forward).toHaveBeenLastCalledWith('paired-zone', signal);
    zone = 'grouped-zone';
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect((await post(url, signal)).status).toBe(204);
    expect(forward).toHaveBeenLastCalledWith('grouped-zone', signal);
  });

  it('forwards the negotiated rate and only the permitted DAC details', async () => {
    const url = await start();
    const dac = { name: 'Topping D10s', bit_depth: 32 };
    expect((await post(url, {
      ...signal,
      sample_rate: 96000,
      dac: { ...dac, name: ' Topping D10s ', serial: 'local-only', path: '/dev/snd/pcm1p' },
    })).status).toBe(204);
    expect(forward).toHaveBeenLastCalledWith('paired-zone', { ...signal, sample_rate: 96000, dac });
  });

  it('rejects invalid DAC details', async () => {
    const url = await start();
    for (const dac of [
      null, [], { name: ' ' }, { name: 'X'.repeat(97) }, { name: 'Topping\nD10s' },
      { name: 'DAC', bit_depth: '32' }, { name: 'DAC', bit_depth: 33 },
    ]) {
      expect((await post(url, { ...signal, dac })).status).toBe(400);
    }
    expect(forward).not.toHaveBeenCalled();
  });

  it('rejects invalid levels, formats and spectrum shape', async () => {
    const url = await start();
    for (const invalid of [
      { ...signal, peak_dbfs: [2, -4] },
      { ...signal, rms_dbfs: [-30] },
      { ...signal, spectrum_dbfs: [-30] },
      { ...signal, sample_rate: 0 },
      { ...signal, format: 'DSD_U32_BE' },
    ]) {
      expect((await post(url, invalid)).status).toBe(400);
    }
    expect(forward).not.toHaveBeenCalled();
  });

  it('drops data when the mapped output lacks an active zone', async () => {
    const url = await start(() => null);
    expect((await post(url, signal)).status).toBe(409);
    expect(forward).not.toHaveBeenCalled();
  });
});
