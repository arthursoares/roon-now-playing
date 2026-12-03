/** Account connection and optional subscription research capabilities. */
export interface CodexCapabilities {
  enabled: boolean;
  generationEnabled: boolean;
}

export type CodexLoginMethod = 'device' | 'browser';

type CodexLogin = {
  loginId: string;
  /** Local attempt deadline. */
  expiresAt: string;
} & ({
  /** The original device-code response omits this field. */
  method?: 'device';
  verificationUrl: string;
  userCode: string;
} | {
  method: 'browser';
  authorizationUrl: string;
});

export interface CodexAccountStatus {
  state: 'unavailable' | 'signed-out' | 'signing-in' | 'signed-in';
  account: { email: string | null; planType: string | null } | null;
  login: CodexLogin | null;
  error: string | null;
  generationEnabled: boolean;
}

/** Only the OpenAI authorization page with a managed loopback callback. */
export function validateCodexAuthorizationUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 4096) return null;
  try {
    const url = new URL(value);
    if (url.origin !== 'https://auth.openai.com' || url.pathname !== '/oauth/authorize' ||
        url.username || url.password || url.hash) return null;

    const redirects = url.searchParams.getAll('redirect_uri');
    if (redirects.length !== 1) return null;
    const callback = new URL(redirects[0]);
    if (callback.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(callback.hostname) ||
        !callback.port || callback.port === '0' || callback.pathname !== '/auth/callback' ||
        callback.username || callback.password || callback.search || callback.hash) return null;

    return url.href;
  } catch {
    return null;
  }
}
