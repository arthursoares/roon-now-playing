import { describe, expect, it } from 'vitest';
import { validateCodexAuthorizationUrl } from './codex.js';

const issuer = 'https://auth.openai.com/oauth/authorize';
const loopback = 'http://127.0.0.1:1455/auth/callback';
const authorizeWith = (redirect: string) => `${issuer}?state=fixture&redirect_uri=${encodeURIComponent(redirect)}`;

describe('validateCodexAuthorizationUrl', () => {
  it.each([loopback, 'http://localhost:1455/auth/callback', 'http://[::1]:1455/auth/callback'])(
    'accepts the OpenAI authorization URL for callback %s', redirect => {
      expect(validateCodexAuthorizationUrl(authorizeWith(redirect))).toBe(authorizeWith(redirect));
    },
  );

  it.each([
    authorizeWith(loopback).replace('auth.openai.com', 'other.example'),
    authorizeWith(loopback).replace('https:', 'http:'),
    authorizeWith(loopback).replace('oauth/authorize', 'other'),
    authorizeWith('http://127.0.0.1.other.example:1455/auth/callback'),
    authorizeWith('http://localhost:1455/other'),
    authorizeWith('http://localhost:1455/auth/callback?other=1'),
    `${authorizeWith(loopback)}&redirect_uri=${encodeURIComponent(loopback)}`,
    issuer,
    null,
  ])('rejects an unsafe or malformed authorization URL', value => {
    expect(validateCodexAuthorizationUrl(value)).toBeNull();
  });
});
