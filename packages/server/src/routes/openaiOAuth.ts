import { Router, type Request, type Response } from 'express';
import type { OpenAIOAuthAttempt, OpenAIOAuthStatus } from '@roon-screen-cover/shared';
import { OpenAIOAuthError, type OpenAIOAuthService } from '../openaiOAuth.js';
import { requireCodexSameOrigin } from './codex.js';

type AccountService = Pick<OpenAIOAuthService,
  'getStatus' | 'startLogin' | 'completeLogin' | 'cancelLogin' | 'logout'>;

export function createOpenAIOAuthRouter(service: AccountService): Router {
  const router = Router();

  router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    res.set('Referrer-Policy', 'no-referrer');
    if (!requireCodexSameOrigin(req, res)) return;
    next();
  });

  function validBody(req: Request, res: Response, keys: string[]): Record<string, unknown> | null {
    const body: unknown = req.body ?? {};
    if (typeof body !== 'object' || body === null || Array.isArray(body)
      || Object.keys(body).some(key => !keys.includes(key))) {
      res.status(400).json({ error: 'Invalid request', message: 'Unexpected account request fields.' });
      return null;
    }
    return body as Record<string, unknown>;
  }

  async function respond<T extends OpenAIOAuthStatus | OpenAIOAuthAttempt>(
    res: Response,
    operation: () => Promise<T>,
  ): Promise<void> {
    try {
      res.json(await operation());
    } catch (error) {
      if (error instanceof OpenAIOAuthError) {
        if (error.code === 'invalid-attempt') {
          res.status(400).json({ error: 'Invalid request', message: 'The sign-in attempt is invalid or expired.' });
          return;
        }
        if (error.code === 'not-connected' || error.code === 'reauth-required') {
          res.status(409).json({ error: 'Account unavailable', message: 'Reconnect the ChatGPT account and retry.' });
          return;
        }
      }
      res.status(503).json({ error: 'Unavailable', message: 'Unable to complete the account request. Please retry.' });
    }
  }

  router.get('/account', (_req, res) => respond(res, () => service.getStatus()));
  router.post('/login', (req, res) => {
    if (!validBody(req, res, [])) return;
    return respond(res, () => service.startLogin());
  });
  router.post('/login/complete', (req, res) => {
    const body = validBody(req, res, ['attemptId', 'callbackUrl']);
    if (!body) return;
    const attemptId = visibleString(body.attemptId, 512);
    const callbackUrl = visibleString(body.callbackUrl, 16_384);
    if (!attemptId || !callbackUrl) {
      res.status(400).json({ error: 'Invalid request', message: 'A valid sign-in attempt and callback URL are required.' });
      return;
    }
    return respond(res, () => service.completeLogin(attemptId, callbackUrl));
  });
  router.post('/login/cancel', (req, res) => {
    const body = validBody(req, res, ['attemptId']);
    if (!body) return;
    const attemptId = visibleString(body.attemptId, 512);
    if (!attemptId) {
      res.status(400).json({ error: 'Invalid request', message: 'A valid sign-in attempt is required.' });
      return;
    }
    return respond(res, () => service.cancelLogin(attemptId));
  });
  router.post('/logout', (req, res) => {
    if (!validBody(req, res, [])) return;
    return respond(res, () => service.logout());
  });
  return router;
}

function visibleString(value: unknown, max: number): string | null {
  return typeof value === 'string' && value.length > 0 && value.length <= max
    && !hasControlCharacter(value) ? value : null;
}

function hasControlCharacter(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}
