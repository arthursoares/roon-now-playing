import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { logger } from './logger.js';

export type AudioSignalMode = 'running' | 'paused' | 'disabled';
export interface AudioSignalOutput {
  output_id: string;
  display_name: string;
  zone_id: string;
  zone_name?: string;
}
export interface AudioSignalHelper {
  id: string;
  name: string;
  mode: AudioSignalMode;
  outputId: string | null;
  runtime?: AudioSignalRuntime;
}
export interface AudioSignalRuntime {
  hostname?: string;
  address?: string;
  lastSeenAt: number;
  dac?: {
    name: string;
    sampleRate: number;
    bitDepth?: number;
  };
}
interface StoredHelper {
  id: string;
  name: string;
  mode: AudioSignalMode;
  outputId: string | null;
  tokenHash: string;
}
interface StoredRegistry {
  version: 2;
  legacy?: { mode: AudioSignalMode; outputId?: string };
  helpers: StoredHelper[];
  revokedTokenHashes?: string[];
}
interface RegistryOptions {
  enabled?: boolean;
  legacyToken?: string;
  legacyOutputId?: string;
}
const LIVE_HELPER_WINDOW_MS = 2_000;

function isMode(value: unknown): value is AudioSignalMode {
  return value === 'running' || value === 'paused' || value === 'disabled';
}
function isOutputId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 256
    && !/\p{Cc}/u.test(value);
}
function isName(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
    && value.trim().length <= 64 && !/\p{Cc}/u.test(value);
}
function digestToken(token: string): Buffer {
  return createHash('sha256').update(token).digest();
}
function publicHelper(helper: StoredHelper, runtime?: AudioSignalRuntime): AudioSignalHelper {
  return {
    id: helper.id,
    name: helper.name,
    mode: helper.mode,
    outputId: helper.outputId,
    ...(runtime ? { runtime } : {}),
  };
}
function legacyMode(settings: { mode?: unknown; enabled?: unknown }): AudioSignalMode | null {
  if (isMode(settings.mode)) return settings.mode;
  if (typeof settings.enabled === 'boolean') return settings.enabled ? 'running' : 'paused';
  return null;
}

export class AudioSignalRegistry {
  private readonly filePath: string;
  private readonly configured: boolean;
  private readonly legacyTokenHash: Buffer | null;
  private readonly legacyFallbackOutputId: string | null;
  private currentLegacyMode: AudioSignalMode = 'running';
  private legacySavedOutputId: string | null = null;
  private legacyStatePresent = false;
  private helpers: StoredHelper[] = [];
  private revokedTokenHashes: string[] = [];
  private readonly recentlyLive = new Map<string, number>();
  private readonly nextFrameAt = new Map<string, number>();
  private readonly runtimes = new Map<string, AudioSignalRuntime>();

  constructor(private readonly dataDir: string, options: RegistryOptions = {}) {
    this.filePath = join(dataDir, 'audio-signal-settings.json');
    this.configured = options.enabled === true || !!options.legacyToken;
    this.legacyTokenHash = options.legacyToken ? digestToken(options.legacyToken) : null;
    this.legacyFallbackOutputId = isOutputId(options.legacyOutputId)
      ? options.legacyOutputId : null;
    this.load();
  }

  get isConfigured(): boolean { return this.configured }
  get legacy(): AudioSignalHelper | null {
    const fallback = this.legacySavedOutputId ?? this.legacyFallbackOutputId;
    const outputId = (
      this.legacySavedOutputId === null
      && this.helpers.some((helper) => helper.outputId === fallback)
    ) ? null : fallback;
    return this.legacyTokenHash ? {
      id: 'legacy',
      name: 'Existing helper',
      mode: this.currentLegacyMode,
      outputId,
      ...(this.runtimes.get('legacy') ? { runtime: this.runtimes.get('legacy') } : {}),
    } : null;
  }
  get(id: string): AudioSignalHelper | null {
    if (id === 'legacy') return this.legacy;
    const helper = this.helpers.find((candidate) => candidate.id === id);
    return helper ? publicHelper(helper, this.runtimes.get(id)) : null;
  }
  authenticate(authorization: string | undefined): AudioSignalHelper | null {
    const authentication = this.authenticateRequest(authorization);
    return authentication && !authentication.revoked ? authentication.helper : null;
  }
  authenticateRequest(
    authorization: string | undefined,
  ): { helper: AudioSignalHelper; revoked: boolean } | null {
    if (!authorization?.startsWith('Bearer ')) return null;
    const supplied = digestToken(authorization.slice(7));
    if (this.legacyTokenHash && timingSafeEqual(supplied, this.legacyTokenHash)) {
      return { helper: this.legacy!, revoked: false };
    }
    for (const helper of this.helpers) {
      const expected = Buffer.from(helper.tokenHash, 'hex');
      if (expected.length === supplied.length && timingSafeEqual(supplied, expected)) {
        return { helper: publicHelper(helper, this.runtimes.get(helper.id)), revoked: false };
      }
    }
    for (const tokenHash of this.revokedTokenHashes) {
      const expected = Buffer.from(tokenHash, 'hex');
      if (expected.length === supplied.length && timingSafeEqual(supplied, expected)) {
        return {
          helper: { id: 'revoked', name: 'Removed helper', mode: 'disabled', outputId: null },
          revoked: true,
        };
      }
    }
    return null;
  }
  adminState(outputs: AudioSignalOutput[]) {
    const legacy = this.legacy;
    return {
      configured: this.configured,
      enabled: legacy?.mode === 'running',
      mode: legacy?.mode ?? 'paused',
      outputId: legacy?.outputId ?? null,
      helpers: [
        ...(legacy ? [legacy] : []),
        ...this.helpers.map((helper) => publicHelper(helper, this.runtimes.get(helper.id))),
      ],
      outputs,
    };
  }

  create(input: { name: unknown; outputId: unknown }, outputs: AudioSignalOutput[]) {
    if (!isName(input.name)) throw new AudioSignalRegistryError(400, 'Helper name must be 1 to 64 characters');
    if (!isOutputId(input.outputId)) throw new AudioSignalRegistryError(400, 'Roon output is required');
    this.validateOutput(input.outputId, outputs);
    this.assertOutputAvailable(input.outputId);
    const token = 'rnp_' + randomBytes(32).toString('base64url');
    const helper: StoredHelper = {
      id: randomUUID(),
      name: input.name.trim(),
      mode: 'running',
      outputId: input.outputId,
      tokenHash: digestToken(token).toString('hex'),
    };
    const previous = this.helpers;
    this.helpers = [...previous, helper];
    try { this.save(); } catch (error) { this.helpers = previous; throw error; }
    return { helper: publicHelper(helper), token };
  }

  update(
    id: string,
    input: { name?: unknown; mode?: unknown; outputId?: unknown },
    outputs: AudioSignalOutput[],
  ): AudioSignalHelper {
    const current = this.get(id);
    if (!current) throw new AudioSignalRegistryError(404, 'Helper not found');
    if (input.name !== undefined && !isName(input.name)) {
      throw new AudioSignalRegistryError(400, 'Helper name must be 1 to 64 characters');
    }
    if (input.mode !== undefined && !isMode(input.mode)) {
      throw new AudioSignalRegistryError(400, 'Mode must be running, paused, or disabled');
    }
    if (input.outputId !== undefined && !isOutputId(input.outputId)) {
      throw new AudioSignalRegistryError(400, 'Roon output is required');
    }
    if (input.name === undefined && input.mode === undefined && input.outputId === undefined) {
      throw new AudioSignalRegistryError(400, 'Name, mode, or output ID is required');
    }
    if (input.outputId !== undefined && input.outputId !== current.outputId) {
      this.validateOutput(input.outputId, outputs);
      this.assertOutputAvailable(input.outputId, id);
    }
    if (id === 'legacy') {
      const previousMode = this.currentLegacyMode;
      const previousOutput = this.legacySavedOutputId;
      if (input.mode !== undefined) this.currentLegacyMode = input.mode;
      if (input.outputId !== undefined) this.legacySavedOutputId = input.outputId;
      try { this.save(); } catch (error) {
        this.currentLegacyMode = previousMode;
        this.legacySavedOutputId = previousOutput;
        throw error;
      }
      if (input.outputId !== undefined || input.mode !== undefined) {
        this.recentlyLive.delete(id);
      }
      return this.legacy!;
    }
    const index = this.helpers.findIndex((helper) => helper.id === id);
    const replacement: StoredHelper = {
      ...this.helpers[index],
      ...(input.name !== undefined ? { name: input.name.trim() } : {}),
      ...(input.mode !== undefined ? { mode: input.mode } : {}),
      ...(input.outputId !== undefined ? { outputId: input.outputId } : {}),
    };
    const previous = this.helpers;
    this.helpers = previous.map((helper, helperIndex) => helperIndex === index ? replacement : helper);
    try { this.save(); } catch (error) { this.helpers = previous; throw error; }
    if (input.outputId !== undefined || input.mode !== undefined) {
      this.recentlyLive.delete(id);
    }
    return publicHelper(replacement);
  }

  remove(id: string): void {
    if (id === 'legacy') {
      throw new AudioSignalRegistryError(409, 'The environment-backed helper cannot be removed');
    }
    const removed = this.helpers.find((helper) => helper.id === id);
    if (!removed) {
      throw new AudioSignalRegistryError(404, 'Helper not found');
    }
    const previous = this.helpers;
    const previousRevoked = this.revokedTokenHashes;
    this.helpers = previous.filter((helper) => helper.id !== id);
    this.revokedTokenHashes = [...this.revokedTokenHashes, removed.tokenHash];
    try { this.save(); } catch (error) {
      this.helpers = previous;
      this.revokedTokenHashes = previousRevoked;
      throw error;
    }
    this.recentlyLive.delete(id);
    this.nextFrameAt.delete(id);
    this.runtimes.delete(id);
  }

  observe(id: string, observation: AudioSignalRuntime): void {
    if (!this.get(id) || !Number.isFinite(observation.lastSeenAt)) return;
    const current = this.runtimes.get(id);
    this.runtimes.set(id, {
      ...(current ?? {}),
      ...(observation.hostname ? { hostname: observation.hostname } : {}),
      ...(observation.address ? { address: observation.address } : {}),
      lastSeenAt: observation.lastSeenAt,
      ...(observation.dac ? { dac: { ...observation.dac } } : {}),
    });
  }

  acceptFrame(helperId: string, now: number): boolean {
    const next = this.nextFrameAt.get(helperId) ?? 0;
    if (now < next) return false;
    this.nextFrameAt.set(helperId, now + 20);
    return true;
  }

  shouldForward(
    helperId: string,
    zoneId: string,
    outputs: AudioSignalOutput[],
    now = performance.now(),
  ): boolean {
    this.recentlyLive.set(helperId, now);
    const helperByOutput = new Map<string, string>();
    for (const helper of [this.legacy, ...this.helpers.map((candidate) => publicHelper(candidate))]) {
      if (helper?.outputId && helper.mode === 'running') {
        helperByOutput.set(helper.outputId, helper.id);
      }
    }
    for (const output of outputs) {
      if (output.zone_id !== zoneId) continue;
      const candidateId = helperByOutput.get(output.output_id);
      const seenAt = candidateId ? this.recentlyLive.get(candidateId) : undefined;
      if (candidateId && seenAt !== undefined && now - seenAt <= LIVE_HELPER_WINDOW_MS) {
        return candidateId === helperId;
      }
    }
    return true;
  }

  private validateOutput(outputId: string, outputs: AudioSignalOutput[]): void {
    if (!outputs.some((output) => output.output_id === outputId)) {
      throw new AudioSignalRegistryError(409, 'Roon output is no longer available; refresh the output list');
    }
  }
  private assertOutputAvailable(outputId: string, exceptId?: string): void {
    const storedLegacy = (
      this.legacyStatePresent
      && (this.legacySavedOutputId ?? this.legacyFallbackOutputId)
    ) ? {
        id: 'legacy',
        name: 'Existing helper',
        mode: this.currentLegacyMode,
        outputId: this.legacySavedOutputId ?? this.legacyFallbackOutputId,
      } : this.legacy;
    const duplicate = [storedLegacy, ...this.helpers.map((helper) => publicHelper(helper))]
      .find((helper) => helper && helper.id !== exceptId && helper.outputId === outputId);
    if (duplicate) throw new AudioSignalRegistryError(409, 'Roon output is already paired with another helper');
  }
  private load(): void {
    let raw: string;
    try { raw = readFileSync(this.filePath, 'utf8'); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        this.currentLegacyMode = 'paused';
        logger.error('Failed to read audio signal settings. Helpers paused.');
      }
      return;
    }
    try {
      const parsed = JSON.parse(raw) as StoredRegistry & { enabled?: unknown; mode?: unknown; outputId?: unknown };
      if (parsed.version === 2) {
        this.loadRegistry(parsed);
      } else {
        const mode = legacyMode(parsed);
        if (!mode) throw new Error('Invalid legacy helper mode');
        this.currentLegacyMode = mode;
        this.legacyStatePresent = true;
        if (parsed.outputId !== undefined) {
          if (!isOutputId(parsed.outputId)) throw new Error('Invalid legacy output');
          this.legacySavedOutputId = parsed.outputId;
        }
      }
    } catch {
      this.currentLegacyMode = 'paused';
      this.helpers = [];
      logger.error('Invalid audio signal settings. Helpers paused.');
    }
  }
  private loadRegistry(registry: StoredRegistry): void {
    if (!Array.isArray(registry.helpers)) throw new Error('Invalid helper list');
    if (registry.legacy) {
      if (!isMode(registry.legacy.mode)) throw new Error('Invalid legacy mode');
      if (registry.legacy.outputId !== undefined && !isOutputId(registry.legacy.outputId)) {
        throw new Error('Invalid legacy output');
      }
      this.currentLegacyMode = registry.legacy.mode;
      this.legacySavedOutputId = registry.legacy.outputId ?? null;
      this.legacyStatePresent = true;
    }
    const ids = new Set<string>();
    const outputs = new Set<string>();
    this.helpers = registry.helpers.map((helper) => {
      if (!helper || !isOutputId(helper.id) || !isName(helper.name) || !isMode(helper.mode)
        || (helper.outputId !== null && !isOutputId(helper.outputId))
        || !/^[0-9a-f]{64}$/.test(helper.tokenHash) || ids.has(helper.id)
        || (helper.outputId !== null && outputs.has(helper.outputId))) {
        throw new Error('Invalid helper');
      }
      ids.add(helper.id);
      if (helper.outputId) outputs.add(helper.outputId);
      return {
        id: helper.id,
        name: helper.name.trim(),
        mode: helper.mode,
        outputId: helper.outputId,
        tokenHash: helper.tokenHash,
      };
    });
    const legacyOutput = this.legacySavedOutputId ?? this.legacyFallbackOutputId;
    if (legacyOutput && outputs.has(legacyOutput)) {
      throw new Error('Duplicate legacy output');
    }
    const revoked = registry.revokedTokenHashes ?? [];
    if (!Array.isArray(revoked) || revoked.some((hash) => !/^[0-9a-f]{64}$/.test(hash))) {
      throw new Error('Invalid revoked helper tokens');
    }
    this.revokedTokenHashes = [...new Set(revoked)];
  }
  private save(): void {
    mkdirSync(this.dataDir, { recursive: true });
    const temporary = this.filePath + '.' + process.pid + '.' + randomUUID() + '.tmp';
    const stored: StoredRegistry = {
      version: 2,
      ...(this.legacyTokenHash || this.legacyStatePresent ? {
        legacy: {
          mode: this.currentLegacyMode,
          ...(this.legacySavedOutputId ? { outputId: this.legacySavedOutputId } : {}),
        },
      } : {}),
      helpers: this.helpers,
      ...(this.revokedTokenHashes.length > 0
        ? { revokedTokenHashes: this.revokedTokenHashes }
        : {}),
    };
    writeFileSync(temporary, JSON.stringify(stored));
    renameSync(temporary, this.filePath);
  }
}

export class AudioSignalRegistryError extends Error {
  constructor(readonly status: number, message: string) { super(message) }
}
