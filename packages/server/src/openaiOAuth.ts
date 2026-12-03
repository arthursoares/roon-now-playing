import { constants as fsConstants } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import type { OpenAIOAuthAttempt, OpenAIOAuthStatus } from '@roon-screen-cover/shared';
import { OPENAI_OAUTH_CALLBACK_URL } from '@roon-screen-cover/shared';

const CLIENT_ID = 'app_EMoamEEZ73f0CkXaXp7hrann';
const AUTHORIZE_URL = 'https://auth.openai.com/oauth/authorize';
const TOKEN_URL = 'https://auth.openai.com/oauth/token';
const SCOPE = 'openid profile email offline_access api.connectors.read api.connectors.invoke';
const ORIGINATOR = 'codex_cli_rs';
const ATTEMPT_TTL_MS = 10 * 60 * 1_000;
const MAX_PENDING_ATTEMPTS = 8;
const ACCESS_REFRESH_SKEW_MS = 5 * 60 * 1_000;
const MAX_FILE_BYTES = 256 * 1_024;
const MAX_TOKEN_RESPONSE_BYTES = 256 * 1_024;
const TOKEN_REQUEST_TIMEOUT_MS = 15_000;

export type OpenAIOAuthErrorCode = 'not-connected' | 'reauth-required' | 'invalid-attempt' | 'unavailable';

export class OpenAIOAuthError extends Error {
  constructor(readonly code: OpenAIOAuthErrorCode) {
    super(code);
    this.name = 'OpenAIOAuthError';
  }
}

export interface OpenAIOAuthAccess {
  connectionId: string;
  accessToken: string;
  accountId: string;
}

interface StoredAuthorization {
  version: 1;
  connectionId: string;
  accessToken: string;
  refreshToken: string;
  accountId: string;
  email: string | null;
  planType: string | null;
  expiresAtMs: number | null;
  needsReauth: boolean;
}

interface PendingAttempt {
  state: string;
  codeVerifier: string;
  expiresAtMs: number;
}

interface TokenResponse {
  accessToken: string;
  refreshToken: string | null;
  accountId: string | null;
  email: string | null;
  planType: string | null;
  expiresAtMs: number | null;
}

export class OpenAIOAuthService {
  private readonly directory: string;
  private readonly fetchImplementation: typeof fetch;
  private readonly now: () => number;
  private readonly attempts = new Map<string, PendingAttempt>();
  private authorization: StoredAuthorization | null = null;
  private initializePromise: Promise<void> | null = null;
  private mutation: Promise<void> = Promise.resolve();

  constructor(options: { directory?: string; fetch?: typeof fetch; now?: () => number } = {}) {
    this.directory = path.resolve(options.directory ?? path.join(process.env.DATA_DIR || './config', 'openai-oauth'));
    this.fetchImplementation = options.fetch ?? globalThis.fetch;
    this.now = options.now ?? Date.now;
  }

  async getStatus(): Promise<OpenAIOAuthStatus> {
    await this.initialize();
    return this.status();
  }

  async startLogin(): Promise<OpenAIOAuthAttempt> {
    try {
      await this.initialize();
      this.deleteExpiredAttempts();
      while (this.attempts.size >= MAX_PENDING_ATTEMPTS) {
        const oldest = this.attempts.keys().next().value as string | undefined;
        if (!oldest) break;
        this.attempts.delete(oldest);
      }
      const verifier = randomBytes(64).toString('base64url');
      const challenge = createHash('sha256').update(verifier).digest('base64url');
      const state = randomBytes(32).toString('base64url');
      const attemptId = randomBytes(24).toString('base64url');
      const expiresAtMs = this.now() + ATTEMPT_TTL_MS;
      const authorization = new URL(AUTHORIZE_URL);
      authorization.search = new URLSearchParams({
        response_type: 'code',
        client_id: CLIENT_ID,
        redirect_uri: OPENAI_OAUTH_CALLBACK_URL,
        scope: SCOPE,
        code_challenge: challenge,
        code_challenge_method: 'S256',
        id_token_add_organizations: 'true',
        codex_cli_simplified_flow: 'true',
        state,
        originator: ORIGINATOR,
      }).toString();
      this.attempts.set(attemptId, { state, codeVerifier: verifier, expiresAtMs });
      return { attemptId, authorizationUrl: authorization.href, expiresAt: new Date(expiresAtMs).toISOString() };
    } catch (error) {
      if (error instanceof OpenAIOAuthError) throw error;
      throw new OpenAIOAuthError('unavailable');
    }
  }

  completeLogin(attemptId: string, callbackUrl: string): Promise<OpenAIOAuthStatus> {
    return this.exclusive(async () => {
      await this.initialize();
      const attempt = this.pendingAttempt(attemptId);
      const code = parseCallback(callbackUrl, attempt.state);
      // Only a structurally valid callback consumes the PKCE verifier. A
      // mistyped paste can be corrected, while exchange attempts remain one-shot.
      this.attempts.delete(attemptId);
      const tokens = await this.exchangeAuthorizationCode(attempt.codeVerifier, code);
      if (!tokens.refreshToken || !tokens.accountId) throw new OpenAIOAuthError('invalid-attempt');
      const authorization: StoredAuthorization = {
        version: 1,
        connectionId: safeRandomUUID(),
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
        accountId: tokens.accountId,
        email: tokens.email,
        planType: tokens.planType,
        expiresAtMs: tokens.expiresAtMs,
        needsReauth: false,
      };
      await this.writeAuthorization(authorization);
      this.authorization = authorization;
      return this.status();
    });
  }

  cancelLogin(attemptId: string): Promise<OpenAIOAuthStatus> {
    return this.exclusive(async () => {
      await this.initialize();
      // Cancellation is deliberately idempotent so a UI can always dismiss a
      // stale, expired, or already-completed attempt and restart cleanly.
      this.attempts.delete(attemptId);
      return this.status();
    });
  }

  logout(): Promise<OpenAIOAuthStatus> {
    return this.exclusive(async () => {
      await this.initialize();
      await this.removeAuthorization();
      this.authorization = null;
      this.attempts.clear();
      return this.status();
    });
  }

  async getConnectionId(): Promise<string | null> {
    await this.initialize();
    return this.authorization && !this.authorization.needsReauth ? this.authorization.connectionId : null;
  }

  getAccess(connectionId: string): Promise<OpenAIOAuthAccess> {
    return this.exclusive(async () => {
      await this.initialize();
      const authorization = this.connectedAuthorization(connectionId);
      if (authorization.expiresAtMs === null
        || authorization.expiresAtMs <= this.now() + ACCESS_REFRESH_SKEW_MS) {
        return this.refreshCurrent(authorization);
      }
      return accessFor(authorization);
    });
  }

  refreshAccess(previous: OpenAIOAuthAccess): Promise<OpenAIOAuthAccess> {
    return this.exclusive(async () => {
      await this.initialize();
      const authorization = this.connectedAuthorization(previous.connectionId);
      // Another rejected request may have refreshed while this caller waited.
      if (authorization.accessToken !== previous.accessToken) return accessFor(authorization);
      return this.refreshCurrent(authorization);
    });
  }

  private initialize(): Promise<void> {
    if (!this.initializePromise) {
      this.initializePromise = this.loadAuthorization().catch(() => {
        this.initializePromise = null;
        throw new OpenAIOAuthError('unavailable');
      });
    }
    return this.initializePromise;
  }

  private async loadAuthorization(): Promise<void> {
    await ensurePrivateDirectory(this.directory);
    const target = this.authorizationPath();
    let file: fs.FileHandle | undefined;
    try {
      file = await fs.open(target, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW);
      await ensurePrivateFile(file);
      const stat = await file.stat();
      if (stat.size > MAX_FILE_BYTES) throw new Error('invalid credential file');
      const parsed: unknown = JSON.parse(await file.readFile('utf8'));
      this.authorization = parseStoredAuthorization(parsed);
      await file.chmod(0o600);
    } catch (error) {
      if (isMissingFile(error)) {
        this.authorization = null;
        return;
      }
      throw error;
    } finally {
      await file?.close();
    }
  }

  private status(): OpenAIOAuthStatus {
    if (!this.authorization) return { state: 'signed-out', account: null };
    return {
      state: this.authorization.needsReauth ? 'reauth-required' : 'signed-in',
      account: { email: this.authorization.email, planType: this.authorization.planType },
    };
  }

  private connectedAuthorization(connectionId: string): StoredAuthorization {
    const authorization = this.authorization;
    if (!authorization || authorization.connectionId !== connectionId) throw new OpenAIOAuthError('not-connected');
    if (authorization.needsReauth) throw new OpenAIOAuthError('reauth-required');
    return authorization;
  }

  private pendingAttempt(attemptId: string): PendingAttempt {
    const attempt = this.attempts.get(attemptId);
    if (!attempt || this.now() >= attempt.expiresAtMs) {
      this.attempts.delete(attemptId);
      throw new OpenAIOAuthError('invalid-attempt');
    }
    return attempt;
  }

  private deleteExpiredAttempts(): void {
    for (const [id, attempt] of this.attempts) {
      if (this.now() >= attempt.expiresAtMs) this.attempts.delete(id);
    }
  }

  private async exchangeAuthorizationCode(codeVerifier: string, code: string): Promise<TokenResponse> {
    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: OPENAI_OAUTH_CALLBACK_URL,
      client_id: CLIENT_ID,
      code_verifier: codeVerifier,
    });
    const response = await this.safeFetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', originator: ORIGINATOR },
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(TOKEN_REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) {
      throw new OpenAIOAuthError(response.status >= 400 && response.status < 500 ? 'invalid-attempt' : 'unavailable');
    }
    try {
      return parseTokenResponse(await readBoundedJSON(response));
    } catch {
      throw new OpenAIOAuthError('unavailable');
    }
  }

  private async refreshCurrent(current: StoredAuthorization): Promise<OpenAIOAuthAccess> {
    const response = await this.safeFetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json', originator: ORIGINATOR },
      body: JSON.stringify({ client_id: CLIENT_ID, grant_type: 'refresh_token', refresh_token: current.refreshToken }),
      redirect: 'error',
      signal: AbortSignal.timeout(TOKEN_REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) {
      if (response.status === 400 || response.status === 401) {
        const marked = { ...current, needsReauth: true };
        await this.writeAuthorization(marked);
        this.authorization = marked;
        throw new OpenAIOAuthError('reauth-required');
      }
      throw new OpenAIOAuthError('unavailable');
    }
    let tokens: TokenResponse;
    try {
      tokens = parseTokenResponse(await readBoundedJSON(response));
    } catch {
      throw new OpenAIOAuthError('unavailable');
    }
    if (tokens.accountId && tokens.accountId !== current.accountId) {
      const marked = { ...current, needsReauth: true };
      await this.writeAuthorization(marked);
      this.authorization = marked;
      throw new OpenAIOAuthError('reauth-required');
    }
    const refreshed: StoredAuthorization = {
      ...current,
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken ?? current.refreshToken,
      accountId: tokens.accountId ?? current.accountId,
      email: tokens.email ?? current.email,
      planType: tokens.planType ?? current.planType,
      expiresAtMs: tokens.expiresAtMs,
      needsReauth: false,
    };
    await this.writeAuthorization(refreshed);
    this.authorization = refreshed;
    return accessFor(refreshed);
  }

  private async safeFetch(input: string, init: RequestInit): Promise<Response> {
    try {
      return await this.fetchImplementation(input, init);
    } catch {
      throw new OpenAIOAuthError('unavailable');
    }
  }

  private async writeAuthorization(authorization: StoredAuthorization): Promise<void> {
    let temporary: string | null = null;
    try {
      await ensurePrivateDirectory(this.directory);
      await validateExistingTarget(this.authorizationPath());
      const serialized = `${JSON.stringify(authorization)}\n`;
      if (Buffer.byteLength(serialized) > MAX_FILE_BYTES) throw new Error('credential file too large');
      temporary = path.join(this.directory, `.auth-${randomUUID()}.tmp`);
      let file: fs.FileHandle | undefined;
      try {
        file = await fs.open(
          temporary,
          fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | fsConstants.O_NOFOLLOW,
          0o600,
        );
        await file.writeFile(serialized);
        await file.chmod(0o600);
        await file.sync();
      } finally {
        await file?.close();
      }
      await fs.rename(temporary, this.authorizationPath());
      temporary = null;
    } catch {
      if (temporary) await fs.unlink(temporary).catch(() => undefined);
      throw new OpenAIOAuthError('unavailable');
    }
  }

  private async removeAuthorization(): Promise<void> {
    try {
      await validateExistingTarget(this.authorizationPath());
      await fs.unlink(this.authorizationPath());
    } catch (error) {
      if (isMissingFile(error)) return;
      if (error instanceof OpenAIOAuthError) throw error;
      throw new OpenAIOAuthError('unavailable');
    }
  }

  private authorizationPath(): string {
    return path.join(this.directory, 'auth.json');
  }

  private exclusive<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.mutation.then(operation, operation);
    this.mutation = result.then(() => undefined, () => undefined);
    return result;
  }
}

function parseCallback(value: string, expectedState: string): string {
  try {
    if (typeof value !== 'string' || value.length > 16_384) throw new Error('invalid callback');
    const url = new URL(value);
    if (url.origin + url.pathname !== OPENAI_OAUTH_CALLBACK_URL || url.username || url.password || url.hash) {
      throw new Error('invalid callback');
    }
    const codes = url.searchParams.getAll('code');
    const states = url.searchParams.getAll('state');
    if (codes.length !== 1 || states.length !== 1 || !boundedStringOrNull(codes[0], 16_384)
      || !safeEqual(states[0]!, expectedState)) throw new Error('invalid callback');
    return codes[0]!;
  } catch {
    throw new OpenAIOAuthError('invalid-attempt');
  }
}

function safeRandomUUID(): string {
  try { return randomUUID(); } catch { throw new OpenAIOAuthError('unavailable'); }
}

function safeEqual(actual: string, expected: string): boolean {
  const left = Buffer.from(actual);
  const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}

function parseTokenResponse(value: unknown): TokenResponse {
  const record = asRecord(value);
  const accessToken = boundedString(record.access_token, 1, 131_072);
  const refreshToken = nullableString(record.refresh_token, 131_072);
  const claims = parseIdentityClaims(nullableString(record.id_token, 131_072));
  return {
    accessToken,
    refreshToken,
    accountId: claims.accountId,
    email: claims.email,
    planType: claims.planType,
    expiresAtMs: jwtExpiry(accessToken),
  };
}

async function readBoundedJSON(response: Response): Promise<unknown> {
  const declaredLength = Number(response.headers.get('content-length'));
  if (Number.isFinite(declaredLength) && declaredLength > MAX_TOKEN_RESPONSE_BYTES) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error('response too large');
  }
  if (!response.body) throw new Error('empty response');
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > MAX_TOKEN_RESPONSE_BYTES) throw new Error('response too large');
      chunks.push(value);
    }
  } finally {
    if (length > MAX_TOKEN_RESPONSE_BYTES) await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
}

function parseIdentityClaims(idToken: string | null): { accountId: string | null; email: string | null; planType: string | null } {
  const payload = jwtPayload(idToken);
  if (!payload) return { accountId: null, email: null, planType: null };
  try {
    const claims = asRecord(JSON.parse(payload));
    const auth = optionalRecord(claims['https://api.openai.com/auth']);
    const profile = optionalRecord(claims['https://api.openai.com/profile']);
    return {
      accountId: nullableString(auth?.chatgpt_account_id, 512),
      email: nullableString(claims.email, 1_024) ?? nullableString(profile?.email, 1_024),
      planType: nullableString(auth?.chatgpt_plan_type, 256),
    };
  } catch {
    return { accountId: null, email: null, planType: null };
  }
}

function jwtExpiry(token: string): number | null {
  const payload = jwtPayload(token);
  if (!payload) return null;
  try {
    const exp = asRecord(JSON.parse(payload)).exp;
    return typeof exp === 'number' && Number.isSafeInteger(exp) && exp > 0 ? exp * 1_000 : null;
  } catch {
    return null;
  }
}

function jwtPayload(token: string | null): string | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 3 || !parts[1] || parts[1].length > 32_768) return null;
  try {
    return Buffer.from(parts[1], 'base64url').toString('utf8');
  } catch {
    return null;
  }
}

function parseStoredAuthorization(value: unknown): StoredAuthorization {
  const record = asRecord(value);
  if (record.version !== 1 || typeof record.needsReauth !== 'boolean') throw new Error('invalid credential file');
  const expiresAtMs = record.expiresAtMs;
  if (expiresAtMs !== null && (typeof expiresAtMs !== 'number' || !Number.isSafeInteger(expiresAtMs) || expiresAtMs <= 0)) {
    throw new Error('invalid credential file');
  }
  return {
    version: 1,
    connectionId: boundedString(record.connectionId, 36, 36),
    accessToken: boundedString(record.accessToken, 1, 131_072),
    refreshToken: boundedString(record.refreshToken, 1, 131_072),
    accountId: boundedString(record.accountId, 1, 512),
    email: nullableString(record.email, 1_024),
    planType: nullableString(record.planType, 256),
    expiresAtMs,
    needsReauth: record.needsReauth,
  };
}

function accessFor(authorization: StoredAuthorization): OpenAIOAuthAccess {
  return {
    connectionId: authorization.connectionId,
    accessToken: authorization.accessToken,
    accountId: authorization.accountId,
  };
}

function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('invalid object');
  return value as Record<string, unknown>;
}

function optionalRecord(value: unknown): Record<string, unknown> | null {
  try { return asRecord(value); } catch { return null; }
}

function boundedString(value: unknown, min: number, max: number): string {
  if (typeof value !== 'string' || value.length < min || value.length > max || hasControlCharacter(value)) {
    throw new Error('invalid string');
  }
  return value;
}

function hasControlCharacter(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function boundedStringOrNull(value: unknown, max: number): string | null {
  try { return boundedString(value, 1, max); } catch { return null; }
}

function nullableString(value: unknown, max: number): string | null {
  if (value === null || value === undefined || value === '') return null;
  return boundedString(value, 1, max);
}

async function ensurePrivateDirectory(directory: string): Promise<void> {
  await fs.mkdir(directory, { recursive: true, mode: 0o700 });
  const stat = await fs.lstat(directory);
  const wrongOwner = typeof process.getuid === 'function' && stat.uid !== process.getuid();
  if (!stat.isDirectory() || stat.isSymbolicLink() || wrongOwner) throw new Error('unsafe credential directory');
  await fs.chmod(directory, 0o700);
}

async function ensurePrivateFile(file: fs.FileHandle): Promise<void> {
  const stat = await file.stat();
  const wrongOwner = typeof process.getuid === 'function' && stat.uid !== process.getuid();
  if (!stat.isFile() || stat.nlink !== 1 || wrongOwner) throw new Error('unsafe credential file');
}

async function validateExistingTarget(target: string): Promise<void> {
  let file: fs.FileHandle | undefined;
  try {
    file = await fs.open(target, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW);
    await ensurePrivateFile(file);
  } catch (error) {
    if (isMissingFile(error)) return;
    throw new OpenAIOAuthError('unavailable');
  } finally {
    await file?.close();
  }
}

function isMissingFile(error: unknown): boolean {
  return !!error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT';
}
