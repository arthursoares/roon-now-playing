export const OPENAI_OAUTH_AUTHORIZE_URL = 'https://auth.openai.com/oauth/authorize';
export const OPENAI_OAUTH_CALLBACK_URL = 'http://localhost:1455/auth/callback';

export interface OpenAIOAuthStatus {
  state: 'signed-out' | 'signed-in' | 'reauth-required';
  account: { email: string | null; planType: string | null } | null;
}

export interface OpenAIOAuthAttempt {
  attemptId: string;
  authorizationUrl: string;
  expiresAt: string;
}

export function validateOpenAIOAuthAuthorizationUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 4096) return null;
  try {
    const url = new URL(value);
    const redirectURIs = url.searchParams.getAll('redirect_uri');
    if (url.origin + url.pathname !== OPENAI_OAUTH_AUTHORIZE_URL
      || url.username || url.password || url.hash
      || redirectURIs.length !== 1 || redirectURIs[0] !== OPENAI_OAUTH_CALLBACK_URL) return null;
    return url.href;
  } catch {
    return null;
  }
}
