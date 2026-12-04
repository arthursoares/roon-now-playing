<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import {
  OPENAI_OAUTH_CALLBACK_URL,
  validateOpenAIOAuthAuthorizationUrl,
  type OpenAIOAuthAttempt,
  type OpenAIOAuthStatus,
} from '@roon-screen-cover/shared';

const accountStatus = ref<OpenAIOAuthStatus | null>(null);
const loginAttempt = ref<OpenAIOAuthAttempt | null>(null);
const callbackUrl = ref('');
const message = ref<string | null>(null);
const busyAction = ref<'login' | 'complete' | 'cancel' | 'logout' | null>(null);

let mounted = false;
let requestEpoch = 0;
let controller: AbortController | null = null;

const safeAuthorizationUrl = computed(() => validateOpenAIOAuthAuthorizationUrl(loginAttempt.value?.authorizationUrl));

function errorMessage(payload: unknown, fallback: string): string {
  if (payload && typeof payload === 'object') {
    const candidate = payload as { message?: unknown; error?: unknown };
    if (typeof candidate.message === 'string' && candidate.message) return candidate.message;
    if (typeof candidate.error === 'string' && candidate.error) return candidate.error;
  }
  return fallback;
}

function isAccountStatus(payload: unknown): payload is OpenAIOAuthStatus {
  if (!payload || typeof payload !== 'object') return false;
  const candidate = payload as { state?: unknown; account?: unknown };
  return (candidate.state === 'signed-out' || candidate.state === 'signed-in' || candidate.state === 'reauth-required')
    && (candidate.account === null || typeof candidate.account === 'object');
}

function isLoginAttempt(payload: unknown): payload is OpenAIOAuthAttempt {
  if (!payload || typeof payload !== 'object') return false;
  const candidate = payload as Partial<OpenAIOAuthAttempt>;
  return typeof candidate.attemptId === 'string' && candidate.attemptId.length > 0
    && typeof candidate.authorizationUrl === 'string'
    && typeof candidate.expiresAt === 'string';
}

async function responsePayload(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function applyStatus(payload: unknown, fallback: string): boolean {
  if (!isAccountStatus(payload)) {
    message.value = fallback;
    return false;
  }
  accountStatus.value = payload;
  loginAttempt.value = null;
  return true;
}

async function refreshStatus(): Promise<void> {
  const epoch = ++requestEpoch;
  controller?.abort();
  const requestController = new AbortController();
  controller = requestController;
  message.value = null;

  try {
    const response = await fetch('/api/openai-oauth/account', { signal: requestController.signal });
    const payload = await responsePayload(response);
    if (!mounted || requestEpoch !== epoch) return;
    if (!response.ok) {
      message.value = errorMessage(payload, `Could not check the account (HTTP ${response.status}).`);
      return;
    }
    applyStatus(payload, 'The server returned an invalid account status.');
  } catch (error) {
    if (!requestController.signal.aborted && mounted && requestEpoch === epoch) {
      message.value = error instanceof Error ? error.message : 'Could not check the account.';
    }
  } finally {
    if (controller === requestController) controller = null;
  }
}

async function beginLogin(): Promise<void> {
  if (busyAction.value) return;
  const epoch = ++requestEpoch;
  controller?.abort();
  const requestController = new AbortController();
  controller = requestController;
  busyAction.value = 'login';
  message.value = null;
  callbackUrl.value = '';

  try {
    const response = await fetch('/api/openai-oauth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
      signal: requestController.signal,
    });
    const payload = await responsePayload(response);
    if (!mounted || requestEpoch !== epoch) return;
    if (!response.ok) {
      message.value = errorMessage(payload, `Could not start the connection (HTTP ${response.status}).`);
    } else if (isLoginAttempt(payload)) {
      loginAttempt.value = payload;
    } else {
      message.value = 'The server returned an invalid authorization attempt.';
    }
  } catch (error) {
    if (!requestController.signal.aborted && mounted && requestEpoch === epoch) {
      message.value = error instanceof Error ? error.message : 'Could not start the connection.';
    }
  } finally {
    if (controller === requestController) controller = null;
    if (mounted && requestEpoch === epoch) busyAction.value = null;
  }
}

async function mutateAccount(
  action: 'complete' | 'cancel' | 'logout',
  url: string,
  body: Record<string, string>,
): Promise<void> {
  if (busyAction.value) return;
  const epoch = ++requestEpoch;
  controller?.abort();
  const requestController = new AbortController();
  controller = requestController;
  busyAction.value = action;
  message.value = null;

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: requestController.signal,
    });
    const payload = await responsePayload(response);
    if (!mounted || requestEpoch !== epoch) return;
    if (!response.ok) {
      message.value = errorMessage(payload, `The request failed (HTTP ${response.status}).`);
    } else {
      applyStatus(payload, 'The server returned an invalid account status.');
    }
  } catch (error) {
    if (!requestController.signal.aborted && mounted && requestEpoch === epoch) {
      message.value = error instanceof Error ? error.message : 'The request failed.';
    }
  } finally {
    if (controller === requestController) controller = null;
    if (mounted && requestEpoch === epoch) busyAction.value = null;
  }
}

function completeLogin(): void {
  const attempt = loginAttempt.value;
  const submittedCallbackUrl = callbackUrl.value.trim();
  callbackUrl.value = '';
  if (!attempt || !submittedCallbackUrl) return;
  void mutateAccount('complete', '/api/openai-oauth/login/complete', {
    attemptId: attempt.attemptId,
    callbackUrl: submittedCallbackUrl,
  });
}

function cancelLogin(): void {
  const attemptId = loginAttempt.value?.attemptId;
  callbackUrl.value = '';
  if (!attemptId) return;
  void mutateAccount('cancel', '/api/openai-oauth/login/cancel', { attemptId });
}

function logout(): void {
  callbackUrl.value = '';
  void mutateAccount('logout', '/api/openai-oauth/logout', {});
}

function attemptDeadline(expiresAt: string): string {
  const date = new Date(expiresAt);
  return Number.isNaN(date.getTime()) ? expiresAt : date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

onMounted(() => {
  mounted = true;
  void refreshStatus();
});

onBeforeUnmount(() => {
  mounted = false;
  requestEpoch += 1;
  callbackUrl.value = '';
  controller?.abort();
  controller = null;
});
</script>

<template>
  <section class="openai-oauth-account-panel" aria-labelledby="openai-oauth-account-title">
    <header>
      <h2 id="openai-oauth-account-title">OpenAI subscription</h2>
      <p>Experimental: connect a ChatGPT subscription directly. This is separate from an OpenAI API key.</p>
    </header>

    <p class="availability-note">
      Connect here first, then use the separate <strong>Save Configuration</strong> button to select this provider for AI Facts.
    </p>

    <p v-if="message" role="alert" class="account-message">{{ message }}</p>

    <div class="account-controls">
      <div v-if="!accountStatus" role="status" class="status-row">Checking account status…</div>

      <div v-else-if="loginAttempt" class="account-state pending-state">
        <p class="waiting-label">Authorize this connection</p>
        <ol>
          <li>
            <a
              v-if="safeAuthorizationUrl"
              :href="safeAuthorizationUrl"
              target="_blank"
              rel="noopener noreferrer"
              referrerpolicy="no-referrer"
              class="authorization-link"
            >Open ChatGPT authorization</a>
            <span v-else class="account-message" role="alert">The server returned an unrecognized authorization address.</span>
          </li>
          <li>After authorization, the localhost page may fail to load. Copy the full URL from its address bar and paste it below.</li>
        </ol>
        <form class="callback-form" @submit.prevent="completeLogin">
          <label for="openai-oauth-callback-url">Full callback URL</label>
          <input
            id="openai-oauth-callback-url"
            v-model="callbackUrl"
            type="url"
            autocomplete="off"
            spellcheck="false"
            :placeholder="`${OPENAI_OAUTH_CALLBACK_URL}?code=…`"
            :disabled="busyAction !== null"
          />
          <p class="privacy-note">The callback URL is sent directly to this server to finish sign-in. It is cleared from this page when submitted or cancelled.</p>
          <div class="button-row">
            <button type="submit" class="primary-button" :disabled="busyAction !== null || !callbackUrl.trim()">
              {{ busyAction === 'complete' ? 'Connecting…' : 'Complete connection' }}
            </button>
            <button type="button" class="secondary-button danger-button" :disabled="busyAction !== null" @click="cancelLogin">
              {{ busyAction === 'cancel' ? 'Cancelling…' : 'Cancel' }}
            </button>
          </div>
        </form>
        <p class="deadline">This attempt ends around {{ attemptDeadline(loginAttempt.expiresAt) }}.</p>
      </div>

      <div v-else-if="accountStatus.state === 'signed-out'" class="account-state">
        <p>No OpenAI subscription is connected.</p>
        <button type="button" class="primary-button" :disabled="busyAction !== null" @click="beginLogin">
          {{ busyAction === 'login' ? 'Starting…' : 'Sign in with ChatGPT' }}
        </button>
      </div>

      <div v-else class="account-state signed-in-state">
        <p v-if="accountStatus.state === 'signed-in'" class="connected-label">Connected</p>
        <p v-else class="reauth-label" role="status">Reconnect required</p>
        <dl v-if="accountStatus.account">
          <div v-if="accountStatus.account.email">
            <dt>Email</dt>
            <dd>{{ accountStatus.account.email }}</dd>
          </div>
          <div v-if="accountStatus.account.planType">
            <dt>Plan</dt>
            <dd>{{ accountStatus.account.planType }}</dd>
          </div>
        </dl>
        <p v-if="accountStatus.state === 'reauth-required'">The saved connection can no longer be used. Authorize it again to continue.</p>
        <div class="button-row">
          <button v-if="accountStatus.state === 'reauth-required'" type="button" class="primary-button" :disabled="busyAction !== null" @click="beginLogin">
            {{ busyAction === 'login' ? 'Starting…' : 'Reconnect' }}
          </button>
          <button type="button" class="secondary-button danger-button" :disabled="busyAction !== null" @click="logout">
            {{ busyAction === 'logout' ? 'Signing out…' : 'Sign out' }}
          </button>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.openai-oauth-account-panel {
  padding: 24px;
  border: 1px solid var(--border-subtle, #2b2b30);
  border-radius: var(--radius-lg, 12px);
  background: var(--bg-elevated, #111113);
  color: var(--text-primary, #f5f5f5);
}

header h2 {
  margin: 0 0 6px;
  font-size: 18px;
}

header p,
.account-state p,
.privacy-note,
.deadline {
  margin: 0;
  color: var(--text-muted, #9ca3af);
  font-size: 13px;
  line-height: 1.5;
}

.availability-note {
  margin: 18px 0;
  padding: 12px 14px;
  border: 1px solid var(--border-subtle, #2b2b30);
  border-radius: var(--radius-md, 8px);
  background: var(--bg-surface, #18181b);
  color: var(--text-secondary, #d1d5db);
  font-size: 13px;
}

.account-controls,
.account-state,
.callback-form {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.pending-state ol {
  margin: 0;
  padding-left: 22px;
  color: var(--text-secondary, #d1d5db);
  font-size: 13px;
  line-height: 1.6;
}

.pending-state li + li {
  margin-top: 8px;
}

.authorization-link {
  display: inline-block;
  max-width: 100%;
  box-sizing: border-box;
}

.callback-form label {
  color: var(--text-secondary, #d1d5db);
  font-size: 13px;
  font-weight: 600;
}

.callback-form input {
  width: 100%;
  box-sizing: border-box;
  padding: 10px 12px;
  border: 1px solid var(--border-default, #3f3f46);
  border-radius: var(--radius-sm, 6px);
  background: var(--bg-base, #0a0a0b);
  color: var(--text-primary, #f5f5f5);
  font: inherit;
  font-family: var(--font-mono, monospace);
  font-size: 12px;
}

.button-row {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
}

.primary-button,
.secondary-button,
.authorization-link {
  align-self: flex-start;
  padding: 9px 13px;
  border: 1px solid var(--border-default, #3f3f46);
  border-radius: var(--radius-sm, 6px);
  background: var(--bg-surface, #18181b);
  color: var(--text-secondary, #d1d5db);
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  text-decoration: none;
}

.primary-button,
.authorization-link {
  border-color: var(--accent-primary, #f59e0b);
  background: var(--accent-primary, #f59e0b);
  color: #111;
}

button:disabled,
input:disabled {
  cursor: not-allowed;
  opacity: 0.55;
}

.account-message {
  margin: 0;
  padding: 10px 12px;
  border: 1px solid rgba(239, 68, 68, 0.35);
  border-radius: var(--radius-md, 8px);
  background: rgba(239, 68, 68, 0.1);
  color: #fca5a5;
  font-size: 13px;
}

.status-row {
  color: var(--text-muted, #9ca3af);
  font-size: 13px;
}

.waiting-label,
.connected-label {
  color: var(--accent-success, #10b981) !important;
  font-weight: 700;
}

.reauth-label {
  color: var(--accent-primary, #f59e0b) !important;
  font-weight: 700;
}

dl {
  margin: 0;
}

dl div {
  display: grid;
  grid-template-columns: 72px 1fr;
  padding: 5px 0;
}

dt {
  color: var(--text-muted, #9ca3af);
}

dd {
  margin: 0;
  color: var(--text-secondary, #d1d5db);
}

.openai-oauth-account-panel dd {
  overflow-wrap: anywhere;
}

.danger-button {
  color: #fca5a5;
}
</style>
