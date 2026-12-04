import { createHash, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { json, Router } from 'express';
import {
  AUDIO_SIGNAL_MIN_DBFS,
  AUDIO_SIGNAL_SPECTRUM_BANDS,
  type AudioSignalDac,
  type AudioSignalFrame,
} from '@roon-screen-cover/shared';
import { logger } from '../logger.js';

interface AudioSignalOptions {
  token: string;
  control: AudioSignalControl;
  resolveZone: () => string | null;
  listOutputs: () => Array<{ output_id: string; display_name: string; zone_id: string }>;
  forward: (zoneId: string, signal: AudioSignalFrame) => void;
}

type AudioSignalMode = 'running' | 'paused' | 'disabled';

function isAudioSignalMode(value: unknown): value is AudioSignalMode {
  return value === 'running' || value === 'paused' || value === 'disabled';
}

function modeFromSettings({ mode, enabled }: { mode?: unknown; enabled?: unknown }): unknown {
  if (mode === undefined && typeof enabled === 'boolean') return enabled ? 'running' : 'paused';
  return mode;
}

export class AudioSignalControl {
  private readonly filePath: string;
  private currentMode: AudioSignalMode = 'running';

  constructor(private readonly dataDir: string) {
    this.filePath = join(dataDir, 'audio-signal-settings.json');
    let saved: string;
    try {
      saved = readFileSync(this.filePath, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        this.currentMode = 'paused';
        logger.error('Failed to read audio signal settings. Helper paused.');
      }
      return;
    }

    try {
      const mode = modeFromSettings(JSON.parse(saved));
      if (!isAudioSignalMode(mode)) throw new Error('Invalid audio signal mode');
      this.currentMode = mode;
    } catch {
      this.currentMode = 'paused';
      logger.error('Invalid audio signal settings. Helper paused.');
    }
  }

  get enabled(): boolean {
    return this.currentMode === 'running';
  }

  get mode(): AudioSignalMode {
    return this.currentMode;
  }

  setMode(mode: AudioSignalMode): void {
    mkdirSync(this.dataDir, { recursive: true });
    const temporary = `${this.filePath}.tmp`;
    writeFileSync(temporary, JSON.stringify({ mode }));
    renameSync(temporary, this.filePath);
    this.currentMode = mode;
  }
}

export function createAudioSignalAdminRouter(control: AudioSignalControl | null): Router {
  const router = Router();
  const state = () => ({
    configured: control !== null,
    enabled: control?.enabled ?? false,
    mode: control?.mode ?? 'paused',
  });

  router.get('/', (_req, res) => {
    res.set('Cache-Control', 'no-store').json(state());
  });

  router.patch('/', json({ limit: '1kb' }), (req, res) => {
    if (!control) {
      res.status(409).json({ error: 'Audio signal is not configured' });
      return;
    }
    const settings = (req.body ?? {}) as { mode?: unknown; enabled?: unknown };
    const mode = modeFromSettings(settings);
    if (!isAudioSignalMode(mode)) {
      res.status(400).json({ error: 'Mode must be running, paused, or disabled' });
      return;
    }
    if (settings.mode === undefined && control.mode === 'disabled') {
      res.status(409).json({ error: 'Use Allow helper to enable a disabled helper' });
      return;
    }
    try {
      control.setMode(mode);
    } catch {
      logger.error('Failed to save audio signal settings');
      res.status(500).json({ error: 'Could not save audio signal settings' });
      return;
    }
    res.json(state());
  });

  return router;
}

function isDbfs(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= AUDIO_SIGNAL_MIN_DBFS && value <= 0;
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

  const { sample_rate, format, peak_dbfs, rms_dbfs, spectrum_dbfs, dac } = body as Partial<AudioSignalFrame>;
  if (
    typeof sample_rate !== 'number' || !Number.isInteger(sample_rate) || sample_rate < 32000 || sample_rate > 384000 ||
    format !== 'S32_LE' || !isStereoLevels(peak_dbfs) || !isStereoLevels(rms_dbfs)
  ) return null;

  if (spectrum_dbfs !== undefined && (
    !Array.isArray(spectrum_dbfs) ||
    spectrum_dbfs.length !== AUDIO_SIGNAL_SPECTRUM_BANDS ||
    !spectrum_dbfs.every(isDbfs)
  )) return null;

  const output = dac === undefined ? undefined : parseDac(dac);
  if (output === null) return null;

  return {
    sample_rate, format, peak_dbfs, rms_dbfs,
    ...(output ? { dac: output } : {}),
    ...(spectrum_dbfs ? { spectrum_dbfs } : {}),
  };
}

export function createAudioSignalRouter({ token, control, resolveZone, listOutputs, forward }: AudioSignalOptions): Router {
  const router = Router();
  const expected = createHash('sha256').update(`Bearer ${token}`).digest();
  let nextFrameAt = 0;

  router.use((req, res, next) => {
    const authorization = req.get('authorization');
    if (!authorization || !timingSafeEqual(createHash('sha256').update(authorization).digest(), expected)) {
      res.sendStatus(401);
      return;
    }
    next();
  });

  router.get('/outputs', (_req, res) => {
    res.json({ outputs: listOutputs() });
  });

  router.get('/control', (_req, res) => {
    res.set('Cache-Control', 'no-store').json(control.mode === 'disabled'
      ? { enabled: false, shutdown: true }
      : { enabled: control.enabled });
  });

  router.post('/', json({ limit: '2kb' }), (req, res) => {
    if (!control.enabled) {
      res.sendStatus(503);
      return;
    }
    const signal = parseSignal(req.body);
    if (!signal) {
      res.sendStatus(400);
      return;
    }

    const now = performance.now();
    if (now < nextFrameAt) {
      res.sendStatus(429);
      return;
    }
    nextFrameAt = now + 20;

    const zoneId = resolveZone();
    if (!zoneId) {
      res.sendStatus(409);
      return;
    }
    forward(zoneId, signal);
    res.status(204).end();
  });

  return router;
}
