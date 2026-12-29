import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';

const serverUrl = process.env.E2E_SERVER_URL ?? 'http://localhost:3000';

// A cover requested while the device sleeps fails, and the server replays the
// same artwork key afterwards, so only the client can notice and try again.
for (const layout of ['detailed', 'cover', 'fullscreen', 'basic', 'facts-columns', 'boxset', 'album-wall', 'album-gallery']) {
  test(`${layout} recovers a cover that failed while the network was down`, async ({ page }) => {
    await expect.poll(async () => {
      try { return (await page.request.get(`${serverUrl}/api/health`)).status(); }
      catch { return 0; }
    }).toBe(200);
    const cover = await page.evaluate((seed) => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 200;
      const context = canvas.getContext('2d')!;
      context.fillStyle = '#c33';
      context.fillRect(0, 0, 200, 200);
      context.fillStyle = '#fff';
      context.fillText(seed, 10, 100);
      return canvas.toDataURL('image/jpeg');
    }, randomUUID());
    const zone = `recovery-${randomUUID()}`;
    const response = await page.request.post(`${serverUrl}/api/sources/${zone}/now-playing`, {
      data: {
        zone_name: 'Recovery', state: 'playing', title: 'Awake', artist: 'Sleeper', album: 'Morning',
        duration_seconds: 240, seek_position: 10, artwork_url: cover,
      },
    });
    expect(response.ok()).toBe(true);

    let offline = true;
    let failures = 0;
    await page.route('**/api/artwork/**', (route) => {
      // The first URL keeps failing, as a cached failure would: only a retry may succeed.
      if (!offline && route.request().url().includes('?retry=')) return route.continue();
      failures++;
      return route.abort('internetdisconnected');
    });
    await page.goto(`/?layout=${layout}&zone=${zone}`);
    await expect.poll(() => failures).toBeGreaterThan(0);

    offline = false;
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect.poll(() => page.locator('img.artwork').evaluateAll((images) =>
      images.length > 0 && images.every((image) => (image as HTMLImageElement).naturalWidth > 0),
    ), { timeout: 8000 }).toBe(true);
  });
}

// Seen on a Chromium kiosk after days on screen: the page's own requests are all
// cancelled, while its WebSocket and any new document still reach the server.
for (const layout of ['detailed', 'visualizer', 'album-gallery']) {
  test(`${layout} reloads a page that can no longer make requests`, async ({ page }) => {
    const zone = `dead-page-${randomUUID()}`;
    const play = async (title: string, color: string) => {
      const cover = await page.evaluate((fill) => {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 200;
        const context = canvas.getContext('2d')!;
        context.fillStyle = fill;
        context.fillRect(0, 0, 200, 200);
        return canvas.toDataURL('image/jpeg');
      }, color);
      const response = await page.request.post(`${serverUrl}/api/sources/${zone}/now-playing`, {
        data: {
          zone_name: 'Dead page', state: 'playing', title, artist: 'Sleeper', album: `${title} ${zone}`,
          duration_seconds: 240, seek_position: 10, artwork_url: cover,
        },
      });
      expect(response.ok()).toBe(true);
    };
    await expect.poll(async () => {
      try { return (await page.request.get(`${serverUrl}/api/health`)).status(); }
      catch { return 0; }
    }).toBe(200);
    await play('Before', '#c33');
    let loaded = 0;
    page.on('response', (response) => {
      if (response.url().includes('/api/artwork/') && response.ok()) loaded++;
    });
    await page.goto(`/?layout=${layout}&scene=led-ladder&zone=${zone}`);
    await expect.poll(() => loaded).toBeGreaterThan(0);

    let dead = true;
    let documents = 0;
    page.on('request', (request) => {
      if (request.isNavigationRequest() && request.frame() === page.mainFrame()) { dead = false; documents++; }
    });
    const loadedBefore = loaded;
    await page.route('**/api/**', (route) => {
      const request = route.request();
      return dead && !request.isNavigationRequest() && request.frame() === page.mainFrame()
        ? route.abort('aborted')
        : route.continue();
    });

    await play('After', '#3c3');
    await expect.poll(() => documents, { timeout: 15_000 }).toBe(1);
    await expect.poll(() => loaded).toBeGreaterThan(loadedBefore);
    if (layout === 'album-gallery') {
      await expect.poll(() => page.getByAltText(`After ${zone} by Sleeper`).evaluateAll((images) =>
        images.some((image) => (image as HTMLImageElement).naturalWidth > 0),
      )).toBe(true);
    } else {
      await expect(page.getByRole('heading', { name: 'After' })).toBeVisible();
    }
    await page.waitForTimeout(4000);
    expect(documents).toBe(1);
  });
}
