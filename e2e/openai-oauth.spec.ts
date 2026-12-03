import { expect, test } from '@playwright/test';

const callback = 'http://localhost:1455/auth/callback?code=fixture-code&state=fixture-state';
const authorizationUrl = 'https://auth.openai.com/oauth/authorize?state=fixture-state&redirect_uri=http%3A%2F%2Flocalhost%3A1455%2Fauth%2Fcallback';

test('connects the direct subscription and saves it without the optional Codex runtime', async ({ page }, testInfo) => {
  let saved = {
    provider: 'anthropic', model: 'claude-haiku-4-5', apiKey: '',
    factsCount: 5, rotationInterval: 25, prompt: 'Facts about {title}', maxOutputTokens: 1024,
  };
  let connected = false;
  await page.routeWebSocket('**/ws**', socket => {
    socket.send(JSON.stringify({ type: 'connection', status: 'connected', roon_connected: false, roon_enabled: false }));
    socket.send(JSON.stringify({ type: 'zones', zones: [] }));
  });
  await page.route('https://fonts.googleapis.com/**', route => route.abort());
  await page.route('https://fonts.gstatic.com/**', route => route.abort());
  await page.route('**/api/**', async route => {
    const request = route.request();
    const pathname = new URL(request.url()).pathname;
    switch (pathname) {
      case '/api/codex/capabilities':
        return route.fulfill({ json: { enabled: false, generationEnabled: false } });
      case '/api/openai-oauth/account':
        return route.fulfill({ json: { state: 'signed-out', account: null } });
      case '/api/openai-oauth/login':
        return route.fulfill({ json: { attemptId: 'attempt-fixture', authorizationUrl, expiresAt: '2030-01-02T12:30:00Z' } });
      case '/api/openai-oauth/login/complete':
        expect(request.postDataJSON()).toEqual({ attemptId: 'attempt-fixture', callbackUrl: callback });
        connected = true;
        return route.fulfill({ json: {
          state: 'signed-in', account: { email: 'listener@example.com', planType: 'Plus' },
        } });
      case '/api/facts/config':
        if (request.method() === 'POST') {
          expect(connected).toBe(true);
          saved = { ...saved, ...request.postDataJSON() };
          return route.fulfill({ json: { success: true } });
        }
        return route.fulfill({ json: saved });
      case '/api/facts':
        expect(saved.provider).toBe('openai_oauth');
        return route.fulfill({ json: { facts: ['A fact from the connected subscription.'], cached: false } });
      default:
        return route.fulfill({ json: {} });
    }
  });

  await page.goto('/admin');
  await page.getByRole('button', { name: 'AI Facts' }).click();
  const provider = page.getByLabel('Provider', { exact: true });
  await expect(provider.locator('option[value="codex"]')).toHaveCount(0);
  await provider.selectOption('openai_oauth');
  await expect(page.getByLabel('Model', { exact: true })).toHaveValue('gpt-6-luna');
  await expect(page.getByLabel('API Key')).toHaveCount(0);
  await page.getByRole('button', { name: 'Sign in with ChatGPT' }).click();

  const authLink = page.getByRole('link', { name: 'Open ChatGPT authorization' });
  await expect(authLink).toHaveAttribute('href', authorizationUrl);
  await expect(authLink).toHaveAttribute('rel', 'noopener noreferrer');
  const callbackInput = page.getByLabel('Full callback URL');
  await expect(callbackInput).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('subscription-callback.png'), fullPage: true });

  await callbackInput.fill(callback);
  await page.getByRole('button', { name: 'Complete connection' }).click();
  await expect(page.getByText('listener@example.com')).toBeVisible();
  await expect(callbackInput).toHaveCount(0);

  await page.getByRole('button', { name: 'Save Configuration' }).click();
  await expect.poll(() => saved.provider).toBe('openai_oauth');
  await page.getByRole('button', { name: 'Test', exact: true }).click();
  await page.getByRole('button', { name: 'Get Facts' }).click();
  await expect(page.getByText('A fact from the connected subscription.')).toBeVisible();
});
