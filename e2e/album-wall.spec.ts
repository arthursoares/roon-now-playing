import { test, expect, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const serverUrl = process.env.E2E_SERVER_URL ?? 'http://localhost:3000';

async function seedAlbums(page: Page, zone: string, count = 12) {
  await expect.poll(async () => {
    try { return (await page.request.get(`${serverUrl}/api/health`)).status(); }
    catch { return 0; }
  }).toBe(200);

  const covers = await page.evaluate((length) => Array.from({ length }, (_, i) => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 400;
    const context = canvas.getContext('2d')!;
    context.fillStyle = `hsl(${i * 31}, 35%, 26%)`;
    context.fillRect(0, 0, 400, 400);
    context.fillStyle = `hsl(${i * 31 + 35}, 70%, 66%)`;
    context.beginPath();
    context.arc(130 + i * 8, 145, 100 + i * 3, 0, Math.PI * 2);
    context.fill();
    context.fillStyle = '#fff';
    context.font = '24px sans-serif';
    context.fillText('LISTENING ROOM', 28, 315);
    context.font = 'bold 36px sans-serif';
    context.fillText(`VOL. ${String(i + 1).padStart(2, '0')}`, 28, 365);
    return canvas.toDataURL('image/jpeg');
  }), count);

  for (let i = 0; i < count; i++) {
    const response = await page.request.post(`${serverUrl}/api/sources/${zone}/now-playing`, {
      data: {
        zone_name: 'Listening room', state: 'playing', title: 'A Place Between the Notes',
        artist: `The Session ${i + 1}`, album: `Evening Studies ${i + 1}`,
        duration_seconds: 240, seek_position: 62, artwork_url: covers[i],
      },
    });
    expect(response.ok()).toBe(true);
  }
  return covers;
}

test('Album Wall retains and displays the complete zone history after reload', async ({ page }, testInfo) => {
  const zone = `wall-${randomUUID()}`;
  await seedAlbums(page, zone);
  const url = `/?layout=album-wall&zone=${zone}`;
  await page.goto(url);
  await expect(page.locator('.album-wall-layout')).toBeVisible();
  await expect(page.locator('.album-card')).toHaveCount(11);
  await expect(page.locator('.hero h1')).toHaveText('A Place Between the Notes');
  await expect(page.locator('.album-name').first()).toHaveText('Evening Studies 11');
  await expect(page.locator('.album-name').last()).toHaveText('Evening Studies 1');
  await expect.poll(() => page.locator('.album-wall-layout img').evaluateAll((images) =>
    images.every((image) => image instanceof HTMLImageElement && image.complete && image.naturalWidth > 0),
  )).toBe(true);

  await page.reload();
  await expect(page.locator('.album-card')).toHaveCount(11);
  await expect(page.locator('.hero .album')).toHaveText('Evening Studies 12');
  for (const scale of [1, 1.5]) {
    await page.evaluate((value) => document.documentElement.style.setProperty('--font-scale', String(value)), scale);
    await expect.poll(() => page.locator('.album-grid').evaluate((grid) => {
      const cards = [...grid.querySelectorAll('.album-card')];
      return cards.every((card) => {
        const bounds = card.getBoundingClientRect();
        return bounds.left >= 0 && bounds.right <= innerWidth + 1 && bounds.bottom <= innerHeight + 1;
      });
    }), { message: `All recent albums should fit at font scale ${scale}` }).toBe(true);
  }
  await page.evaluate(() => document.documentElement.style.setProperty('--font-scale', '1'));
  await expect.poll(() => page.locator('.album-card').evaluateAll((cards) =>
    cards.every((card) => getComputedStyle(card).opacity === '1'),
  )).toBe(true);

  const directory = path.join('e2e/screenshots/album-wall', testInfo.project.name);
  fs.mkdirSync(directory, { recursive: true });
  await page.screenshot({ path: path.join(directory, 'history.jpg'), type: 'jpeg', quality: 85, animations: 'disabled' });
});

test('Album Wall clears history on zone changes and renders missing artwork', async ({ page }) => {
  const first = `wall-${randomUUID()}`;
  const second = `wall-${randomUUID()}`;
  await seedAlbums(page, first, 3);
  const response = await page.request.post(`${serverUrl}/api/sources/${second}/now-playing`, {
    data: { zone_name: 'Other room', state: 'playing', title: 'No cover yet', artist: 'New artist', album: 'New album' },
  });
  expect(response.ok()).toBe(true);
  await page.goto(`/?layout=album-wall&zone=${first}`);
  await expect(page.locator('.album-card')).toHaveCount(2);
  await page.goto(`/?layout=album-wall&zone=${second}`);
  await expect(page.locator('.hero h1')).toHaveText('No cover yet');
  await expect(page.locator('.album-card')).toHaveCount(0);
  await expect(page.locator('.hero-placeholder')).toBeVisible();
  await expect(page.locator('.empty-history')).toBeVisible();
});

async function expectCoverMosaic(page: Page, full = true) {
  await expect.poll(() => page.locator('.gallery-card').evaluateAll((cards) => {
    let coveredArea = 0;
    const sources = new Set<string>();
    const squareTiles = cards.every((card) => {
      const frame = card.getBoundingClientRect();
      const image = card.querySelector('img');
      const visibleWidth = Math.max(0, Math.min(frame.right, innerWidth) - Math.max(frame.left, 0));
      const visibleHeight = Math.max(0, Math.min(frame.bottom, innerHeight) - Math.max(frame.top, 0));
      coveredArea += visibleWidth * visibleHeight;
      if (!image || sources.has(image.src)) return false;
      sources.add(image.src);
      return Math.abs(frame.width - frame.height) <= 1 && frame.width > 15 &&
        visibleWidth > 0 && visibleHeight > 0 && image.complete && image.naturalWidth > 0 &&
        getComputedStyle(image).objectFit === 'contain';
    });
    if (!cards.length || !squareTiles) return 'invalid';
    return Math.abs(coveredArea - innerWidth * innerHeight) < innerWidth * innerHeight * 0.001 ? 'full' : 'sparse';
  }), { message: 'Every tile should be square and have a unique, loaded cover' })
    .toMatch(full ? /^full$/ : /^(full|sparse)$/);
}

test('Album Gallery fills the viewport with covers only and clips only at screen edges', async ({ page }, testInfo) => {
  const zone = `gallery-${randomUUID()}`;
  await seedAlbums(page, zone, 50);
  await page.goto(`/?layout=album-gallery&zone=${zone}`);
  const gallery = page.locator('.album-gallery-layout');
  await expect(gallery).toBeVisible();
  await expect.poll(() => page.locator('.gallery-card').count()).toBeGreaterThan(12);
  await expect(page.locator('.gallery-card[aria-hidden="true"]')).toHaveCount(0);
  await expect(page.locator('.hero, .gallery-header, .album-copy, .current-marker')).toHaveCount(0);
  expect((await gallery.innerText()).trim()).toBe('');
  await expect(page.locator('.gallery-card').first()).toHaveAttribute('aria-current', 'true');
  await expect(page.locator('.gallery-card').first().locator('img')).toHaveAttribute('alt', 'Evening Studies 50 by The Session 50');
  await expectCoverMosaic(page);
  const directory = path.join('e2e/screenshots/album-gallery', testInfo.project.name);
  fs.mkdirSync(directory, { recursive: true });
  await page.screenshot({ path: path.join(directory, 'gallery.jpg'), type: 'jpeg', quality: 85, animations: 'disabled' });
});

test('Album Gallery never repeats covers to pad small collections or phone screens', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'TV-1080p', 'This regression supplies its own viewport sizes');
  for (const count of [1, 3, 5, 11, 12]) {
    const zone = `partial-gallery-${randomUUID()}`;
    await seedAlbums(page, zone, count);
    await page.goto(`/?layout=album-gallery&zone=${zone}`);
    await expect(page.locator('.gallery-card')).toHaveCount(count);
    await expectCoverMosaic(page, false);
  }
  for (const viewport of [{ width: 600, height: 400 }, { width: 568, height: 320 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(viewport);
    await expectCoverMosaic(page, false);
  }
});

test('a compilation stays a single cover across track artists and reloads', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'TV-1080p', 'Checks the shared album identity, independent of geometry');
  const zone = `compilation-${randomUUID()}`;
  const [cover] = await seedAlbums(page, zone, 1);
  const response = await page.request.post(`${serverUrl}/api/sources/${zone}/now-playing`, {
    data: {
      zone_name: 'Listening room', state: 'playing', title: 'Another song', artist: 'Guest artist',
      album: 'Evening Studies 1', artwork_url: cover,
    },
  });
  expect(response.ok()).toBe(true);
  await page.goto(`/?layout=album-wall&zone=${zone}`);
  await expect(page.locator('.hero h1')).toHaveText('Another song');
  await expect(page.locator('.album-card')).toHaveCount(0);
  await page.goto(`/?layout=album-gallery&zone=${zone}`);
  await expect(page.locator('.gallery-card img')).toHaveCount(1);
  await page.reload();
  await expect(page.locator('.gallery-card img')).toHaveCount(1);
  await expectCoverMosaic(page, false);
});

test('a later track without artwork uses the saved album cover in both layouts', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'TV-1080p', 'Checks the shared disk cache, independent of geometry');
  const zone = `cached-${randomUUID()}`;
  await seedAlbums(page, zone, 1);
  const response = await page.request.post(`${serverUrl}/api/sources/${zone}/now-playing`, {
    data: {
      zone_name: 'Listening room', state: 'playing', title: 'Track two',
      artist: 'The Session 1', album: 'Evening Studies 1',
    },
  });
  expect(response.ok()).toBe(true);
  await page.goto(`/?layout=album-wall&zone=${zone}`);
  await expect(page.locator('.hero h1')).toHaveText('Track two');
  const artwork = page.locator('.hero-artwork');
  await expect(artwork).toBeVisible();
  await expect.poll(() => artwork.evaluate(image => (image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  const url = await artwork.getAttribute('src');
  await expect(page.locator('.album-card')).toHaveCount(0);
  await page.goto(`/?layout=album-gallery&zone=${zone}`);
  await expect(page.locator('.gallery-card img')).toHaveAttribute('src', url!);
});

test('both album layouts rotate in older covers without changing the current album', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'TV-1080p', 'Checks the live rotation clock once');
  test.setTimeout(60_000);
  const zone = `rotation-${randomUUID()}`;
  await seedAlbums(page, zone, 54);
  await page.clock.install();
  for (const [layout, selector, current] of [
    ['album-gallery', '.gallery-card img:not([alt=""])', '.gallery-card[aria-current="true"] img:not([alt=""])'],
    ['album-wall', '.album-card img:not([alt=""])', '.hero img'],
  ] as const) {
    await page.goto(`/?layout=${layout}&zone=${zone}`);
    const covers = () => page.locator(selector).evaluateAll(images => images.map(image => (image as HTMLImageElement).src));
    await expect.poll(async () => (await covers()).length).toBeGreaterThan(8);
    const hero = await page.locator(current).first().getAttribute('src');
    const original = await covers();
    expect(new Set(original).size).toBe(original.length);
    await expect.poll(async () => (await covers()).some(src => !original.includes(src)), { timeout: 14_000 }).toBe(true);
    await expect(page.locator(current).first()).toHaveAttribute('src', hero!);
    await expect.poll(async () => new Set(await covers()).size).toBe(original.length);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.reload();
    await expect.poll(async () => (await covers()).length).toBe(original.length);
    const still = await covers();
    await page.clock.fastForward(18_000);
    expect(await covers()).toEqual(still);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
  }
});
