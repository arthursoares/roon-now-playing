import { json, Router, type Response } from 'express';
import { isIP } from 'node:net';
import {
  AUDIO_SIGNAL_MIN_DBFS,
  AUDIO_SIGNAL_SPECTRUM_BANDS,
  type AudioSignalDac,
  type AudioSignalFrame,
} from '@roon-screen-cover/shared';
import {
  AudioSignalRegistry,
  AudioSignalRegistryError,
  type AudioSignalHelper,
  type AudioSignalOutput,
} from '../audioSignalRegistry.js';

interface AudioSignalOptions {
  registry: AudioSignalRegistry;
  resolveZone: (outputId: string | null, helperId: string) => string | null;
  listOutputs: () => AudioSignalOutput[];
  forward: (zoneId: string, signal: AudioSignalFrame) => void;
}

function sendRegistryError(error: unknown, res: Response): void {
  if (error instanceof AudioSignalRegistryError) {
    res.status(error.status).json({ error: error.message });
  } else {
    res.status(500).json({ error: 'Could not save audio signal settings' });
  }
}

function helperHostname(value: string | undefined): string | undefined {
  const hostname = value?.trim();
  if (
    !hostname
    || hostname.length > 128
    || !/^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$/.test(hostname)
  ) return undefined;
  return hostname;
}

function remoteAddress(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const address = value.startsWith('::ffff:') ? value.slice(7) : value;
  return isIP(address) ? address : undefined;
}

export function createAudioSignalAdminRouter(
  registry: AudioSignalRegistry | null,
  listOutputs: () => AudioSignalOutput[] = () => [],
): Router {
  const router = Router();
  const state = () => registry?.adminState(listOutputs()) ?? {
    configured: false,
    enabled: false,
    mode: 'paused',
    outputId: null,
    helpers: [],
    outputs: [],
  };

  router.get('/', (_req, res) => {
    res.set('Cache-Control', 'no-store').json(state());
  });

  router.patch('/', json({ limit: '1kb' }), (req, res) => {
    if (!registry?.legacy) {
      res.status(409).json({ error: 'Audio signal is not configured' });
      return;
    }
    const body = (req.body ?? {}) as { mode?: unknown; enabled?: unknown; outputId?: unknown };
    const mode = body.mode ?? (
      typeof body.enabled === 'boolean' ? (body.enabled ? 'running' : 'paused') : undefined
    );
    if (body.mode === undefined && body.enabled !== undefined && registry.legacy.mode === 'disabled') {
      res.status(409).json({ error: 'Use Allow helper to enable a disabled helper' });
      return;
    }
    try {
      registry.update('legacy', { mode, outputId: body.outputId }, listOutputs());
      res.json(state());
    } catch (error) {
      sendRegistryError(error, res);
    }
  });

  router.post('/helpers', json({ limit: '1kb' }), (req, res) => {
    if (!registry?.isConfigured) {
      res.status(409).json({ error: 'Audio signal is not configured' });
      return;
    }
    try {
      res.set('Cache-Control', 'no-store')
        .status(201)
        .json(registry.create(req.body ?? {}, listOutputs()));
    } catch (error) {
      sendRegistryError(error, res);
    }
  });

  router.patch('/helpers/:id', json({ limit: '1kb' }), (req, res) => {
    if (!registry?.isConfigured) {
      res.status(409).json({ error: 'Audio signal is not configured' });
      return;
    }
    try {
      registry.update(req.params.id, req.body ?? {}, listOutputs());
      res.json(state());
    } catch (error) {
      sendRegistryError(error, res);
    }
  });

  router.delete('/helpers/:id', (req, res) => {
    if (!registry?.isConfigured) {
      res.status(409).json({ error: 'Audio signal is not configured' });
      return;
    }
    try {
      registry.remove(req.params.id);
      res.json(state());
    } catch (error) {
      sendRegistryError(error, res);
    }
  });

  return router;
}

function isDbfs(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
    && value >= AUDIO_SIGNAL_MIN_DBFS && value <= 0;
}
function isStereoLevels(value: unknown): value is [number, number] {
  return Array.isArray(value) && value.length === 2 && value.every(isDbfs);
}
function parseDac(value: unknown): AudioSignalDac | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const { name, bit_depth } = value as Partial<AudioSignalDac>;
  if (typeof name !== 'string' || /\p{Cc}/u.test(name)) return null;
  const trimmed = name.trim();
  if (!trimmed || trimmed.length > 96) return null;
  if (bit_depth === undefined) return { name: trimmed };
  if (!Number.isInteger(bit_depth) || bit_depth < 1 || bit_depth > 32) return null;
  return { name: trimmed, bit_depth };
}
function parseSignal(body: unknown): AudioSignalFrame | null {
  if (!body || typeof body !== 'object') return null;
  const { sample_rate, format, peak_dbfs, rms_dbfs, spectrum_dbfs, dac } =
    body as Partial<AudioSignalFrame>;
  if (
    typeof sample_rate !== 'number' || !Number.isInteger(sample_rate)
    || sample_rate < 32000 || sample_rate > 384000
    || format !== 'S32_LE' || !isStereoLevels(peak_dbfs) || !isStereoLevels(rms_dbfs)
  ) return null;
  if (spectrum_dbfs !== undefined && (
    !Array.isArray(spectrum_dbfs)
    || spectrum_dbfs.length !== AUDIO_SIGNAL_SPECTRUM_BANDS
    || !spectrum_dbfs.every(isDbfs)
  )) return null;
  const output = dac === undefined ? undefined : parseDac(dac);
  if (output === null) return null;
  return {
    sample_rate,
    format,
    peak_dbfs,
    rms_dbfs,
    ...(output ? { dac: output } : {}),
    ...(spectrum_dbfs ? { spectrum_dbfs } : {}),
  };
}

export function createAudioSignalRouter({
  registry,
  resolveZone,
  listOutputs,
  forward,
}: AudioSignalOptions): Router {
  const router = Router();
  const authenticated = new WeakMap<object, { helper: AudioSignalHelper; revoked: boolean }>();

  router.use((req, res, next) => {
    const authentication = registry.authenticateRequest(req.get('authorization'));
    if (!authentication) {
      res.sendStatus(401);
      return;
    }
    if (authentication.revoked && !(req.method === 'GET' && req.path === '/control')) {
      res.sendStatus(401);
      return;
    }
    authenticated.set(req, authentication);
    next();
  });

  router.get('/outputs', (_req, res) => {
    res.json({ outputs: listOutputs() });
  });
  router.get('/control', (req, res) => {
    const helper = authenticated.get(req)!.helper;
    registry.observe(helper.id, {
      ...(helperHostname(req.get('x-audio-signal-host'))
        ? { hostname: helperHostname(req.get('x-audio-signal-host')) }
        : {}),
      ...(remoteAddress(req.socket.remoteAddress)
        ? { address: remoteAddress(req.socket.remoteAddress) }
        : {}),
      lastSeenAt: Date.now(),
      ...(helper.runtime?.dac ? { dac: helper.runtime.dac } : {}),
    });
    res.set('Cache-Control', 'no-store').json(helper.mode === 'disabled'
      ? { enabled: false, shutdown: true }
      : { enabled: helper.mode === 'running' });
  });
  router.post('/', json({ limit: '2kb' }), (req, res) => {
    const authenticatedHelper = authenticated.get(req)!.helper;
    const helper = registry.get(authenticatedHelper.id);
    if (!helper) {
      res.sendStatus(401);
      return;
    }
    if (helper.mode !== 'running') {
      res.sendStatus(503);
      return;
    }
    const signal = parseSignal(req.body);
    if (!signal) {
      res.sendStatus(400);
      return;
    }
    registry.observe(helper.id, {
      ...(helperHostname(req.get('x-audio-signal-host'))
        ? { hostname: helperHostname(req.get('x-audio-signal-host')) }
        : {}),
      ...(remoteAddress(req.socket.remoteAddress)
        ? { address: remoteAddress(req.socket.remoteAddress) }
        : {}),
      lastSeenAt: Date.now(),
      ...(signal.dac ? {
        dac: {
          name: signal.dac.name,
          sampleRate: signal.sample_rate,
          ...(signal.dac.bit_depth !== undefined ? { bitDepth: signal.dac.bit_depth } : {}),
        },
      } : helper.runtime?.dac ? { dac: helper.runtime.dac } : {}),
    });
    const now = performance.now();
    if (!registry.acceptFrame(helper.id, now)) {
      res.sendStatus(429);
      return;
    }
    const zoneId = resolveZone(helper.outputId, helper.id);
    if (!zoneId) {
      res.sendStatus(409);
      return;
    }
    if (!registry.shouldForward(helper.id, zoneId, listOutputs(), now)) {
      res.status(202).end();
      return;
    }
    forward(zoneId, signal);
    res.status(204).end();
  });
  return router;
}
