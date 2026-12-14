import { test, expect, type Page, type WebSocketRoute } from '@playwright/test';
import {
  BACKGROUNDS,
  LAYOUTS,
  type BackgroundType,
  type LayoutType,
  type Track,
} from '../packages/shared/src/index.ts';
import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';

// Get __dirname equivalent for ES modules
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Screenshot output directory
const SCREENSHOT_DIR = 'e2e/screenshots';

// Test artwork path
const TEST_ARTWORK_PATH = path.join(__dirname, '..', 'assets', 'artwork_radiohead-in_rainbows.jpg');
const TEST_ZONE_NAME = 'Test Spotify Player';
const artworkRequestCounts = new WeakMap<Page, number>();

/**
 * Test Plan: Layout Column Height Constraints
 *
 * Scenario: Facts/two-column layouts should constrain second column to artwork height
 *   Given a layout with artwork and facts columns (facts-columns, facts-overlay)
 *   When the viewport is in landscape/desktop mode (width >= 900px)
 *   Then the facts column height should not exceed the artwork height
 *   And overflow content should be properly contained
 *
 * Scenario: Basic layout should render without errors
 *   Given the basic layout for legacy browsers
 *   When loaded on any viewport size
 *   Then it should render without JavaScript errors
 *   And display the expected elements
 */

// Test viewports are defined in playwright.config.ts

/**
 * Set up mock artwork route interception
 */
async function setupMockArtwork(page: Page): Promise<void> {
  // Read the artwork file
  const artworkBuffer = fs.readFileSync(TEST_ARTWORK_PATH);

  // Intercept artwork requests and serve our test image
  artworkRequestCounts.set(page, 0);
  await page.route('**/artwork/**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'image/jpeg',
      body: artworkBuffer,
    });
    artworkRequestCounts.set(page, (artworkRequestCounts.get(page) ?? 0) + 1);
  });

  // Also intercept direct URL requests for artwork
  await page.route('**/test-artwork.jpg', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'image/jpeg',
      body: artworkBuffer,
    });
  });
}

/**
 * Push mock playback data to the test zone with artwork
 */
async function pushMockPlayback(page: Page): Promise<void> {
  // Embed the bundled cover as a data: URL so the SERVER can resolve it without
  // needing an HTTP route. The server's cacheExternalArtwork does fetch(url) and
  // returns null on failure; in CI there is no /test-artwork.jpg route, so an
  // http:// URL would 404 → artwork_key null → the client (which only renders
  // /api/artwork/<key>) shows a placeholder. A data: URL fetch succeeds and
  // caches the real bytes, giving a non-null key and real artwork in the matrix.
  const artworkDataUrl = `data:image/jpeg;base64,${fs.readFileSync(TEST_ARTWORK_PATH).toString('base64')}`;
  await expect.poll(async () => {
    try {
      const response = await page.request.post(
        'http://localhost:3000/api/sources/test-spotify/now-playing',
        {
          data: {
            zone_name: TEST_ZONE_NAME,
            state: 'playing',
            title: '15 Step',
            artist: 'Radiohead',
            album: 'In Rainbows',
            duration_seconds: 237,
            seek_position: 45,
            artwork_url: artworkDataUrl,
          },
        },
      );
      return response.status();
    } catch {
      return 0;
    }
  }, {
    message: 'server should accept deterministic mock playback',
    timeout: 10_000,
  }).toBe(200);
}

/**
 * Mock facts data for testing
 */
const MOCK_FACTS = [
  "In Rainbows was released in 2007 with a revolutionary 'pay what you want' model, allowing fans to download the album for any price they chose, including free.",
  "The album was recorded over two years at Radiohead's own studio in Oxfordshire, marking the band's first fully self-produced record.",
  "15 Step features an unusual 5/4 time signature, with children's voices recorded at a school near the studio adding to its distinctive sound.",
];

/**
 * Set up route interception for facts API to return mock data
 */
async function setupMockFactsApi(page: Page): Promise<void> {
  // Mock the facts config endpoint (indicates API is configured)
  await page.route('**/api/facts/config', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        hasApiKey: true,
        rotationInterval: 30,
      }),
    });
  });

  // Mock the facts endpoint
  await page.route('**/api/facts', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        facts: MOCK_FACTS,
        cached: false,
        generatedAt: new Date().toISOString(),
      }),
    });
  });
}

function fixtureUrl(layout: LayoutType, background: BackgroundType): string {
  const params = new URLSearchParams({ layout, background, zone: TEST_ZONE_NAME });
  return `/?${params}`;
}

async function expectFixture(page: Page, layout: LayoutType): Promise<void> {
  const layoutRoot = page.locator(`.${layout}-layout`);
  await expect(layoutRoot).toBeVisible({ timeout: 10_000 });

  if (layout === 'visualizer') {
    // The default scene draws the cover into a canvas instead of an artwork image.
    await expect(layoutRoot.locator('canvas.visualizer-canvas')).toBeAttached();
    const title = layoutRoot.locator('.visualizer-under .visualizer-title');
    await expect(title).toHaveText('15 Step');
    await expect(title).toBeVisible();
    return;
  }

  const artwork = layoutRoot.locator('img.artwork, img.bg-artwork, img.artwork-bg').last();
  const gradient = layoutRoot.locator('.gradient-layer');
  if (layout === 'minimal' && await gradient.count()) {
    await expect(gradient).toBeVisible();
    await expect.poll(() => gradient.evaluate((element) => getComputedStyle(element).backgroundImage)).not.toBe('none');
    await expect.poll(() => artworkRequestCounts.get(page) ?? 0).toBeGreaterThan(0);
  } else {
    await expect(artwork).toBeVisible();
    await expect.poll(
      () => artwork.evaluate((image) => image instanceof HTMLImageElement && image.complete && image.naturalWidth > 0),
      { message: `${layout} should decode the fixture artwork` },
    ).toBe(true);
  }

  if (layout.startsWith('facts-')) {
    await expect(layoutRoot.locator('.fact-text').first()).toContainText(MOCK_FACTS[0]);
  }
}

test.beforeEach(async ({ page }) => {
  await setupMockArtwork(page);
  await setupMockFactsApi(page);
  await pushMockPlayback(page);
});

test.describe('Library rating metadata', () => {
  const requested = (process.env.MATRIX_LAYOUTS || '').split(',').map((layout) => layout.trim()).filter(Boolean);
  const layouts = requested.length ? LAYOUTS.filter((layout) => requested.includes(layout)) : LAYOUTS;
  for (const layout of layouts) {
    const subject = layout === 'visualizer' ? 'Visualizer default scene' : 'Library rating metadata and Up Next';
    test(`${subject}: ${layout}`, async ({ page }, testInfo) => {
      const upcoming = [
        { title: 'Bodysnatchers', artist: 'Radiohead' },
        { title: 'Nude', artist: 'Radiohead' },
        { title: 'Weird Fishes', artist: 'Radiohead' },
      ];
      let track: Track | null = null;
      let queueZone: string | null = null;
      let displaySocket: WebSocketRoute | undefined;
      await page.routeWebSocket(/\/ws$/, (socket) => {
        displaySocket = socket;
        const upstream = socket.connectToServer();
        upstream.onMessage((data) => {
          const message = JSON.parse(data.toString());
          if (message.type === 'now_playing') track = message.track;
          if (message.type === 'connection') {
            socket.send(JSON.stringify({ ...message, roon_connected: true, roon_enabled: true }));
          } else if (message.type === 'queue') {
            queueZone = message.zone_id;
            socket.send(JSON.stringify({ ...message, tracks: upcoming }));
          } else {
            socket.send(data);
          }
        });
      });
      await page.route('**/api/roon/library-details/*', (route) => route.fulfill({
        json: { track, details: { albumFavorite: true, albumRating: 4.5, ratingSource: 'profile', trackHeart: 'favorite' } },
      }));

      await page.goto(fixtureUrl(layout, 'black'));
      await expectFixture(page, layout);
      const root = page.locator(`.${layout}-layout`);
      const rating = root.locator('.album-rating-metadata');
      // Box Set's disc and box covers take the place of the rating.
      const showsAlbumRating = layout !== 'album-gallery' && layout !== 'boxset';
      const expectRating = () => showsAlbumRating
        ? expect(rating).toBeVisible() : expect(rating).toHaveCount(0);
      const titleFree = ['cover', 'fullscreen', 'album-gallery'].includes(layout);
      const showsHeart = !titleFree && layout !== 'boxset';
      const next = root.getByText('Bodysnatchers', { exact: false });
      if (layout !== 'visualizer') {
        await expectRating();
        await expect(root.locator('.track-favorite-icon')).toHaveCount(showsHeart ? 1 : 0);
        if (!titleFree) await expect(next).toBeVisible();
      }

      if (process.env.MATRIX_LAYOUTS) {
        const directory = path.join(SCREENSHOT_DIR, 'library-metadata', 'up-next-implementation', testInfo.project.name);
        fs.mkdirSync(directory, { recursive: true });
        if (layout === 'vu' || layout === 'spectrum' || layout === 'visualizer') {
          await expect.poll(() => queueZone).not.toBeNull();
          displaySocket!.send(JSON.stringify({
            type: 'audio_signal',
            zone_id: queueZone,
            signal: {
              sample_rate: 48000, format: 'S32_LE', peak_dbfs: [-3, -5], rms_dbfs: [-14, -17],
              spectrum_dbfs: [
                -44, -33, -29, -21, -22, -18, -24, -23, -25, -24, -26, -28,
                -29, -25, -31, -30, -32, -31, -36, -34, -39, -43, -46, -52,
              ],
            },
          }));
          if (layout !== 'visualizer') await expect(root.locator('.stage-fallback')).toHaveCount(0);
        }
        await page.screenshot({ path: path.join(directory, `${layout}.jpg`), type: 'jpeg', animations: 'disabled' });
      }

      // The default Visualizer scene shows title, artist, and progress, not ratings or Up Next.
      if (layout === 'visualizer') return;

      if (titleFree) {
        await expect(next).toHaveCount(0);
      } else {
        await expect(next).toBeInViewport({ ratio: 1 });
      }
      await expect(root.getByText('Nude', { exact: false })).toHaveCount(layout === 'album-wall' ? 1 : 0);
      await expect(root.getByText('Weird Fishes', { exact: false })).toHaveCount(0);
      if (layout === 'album-wall') {
        const numbersBesideTitles = await root.locator('.up-next-item').evaluateAll((items) =>
          items.every((item) => {
            const number = item.querySelector('.up-next-number')!.getBoundingClientRect();
            const title = item.querySelector('.up-next-title')!.getBoundingClientRect();
            return number.right <= title.left + 1 && number.top < title.bottom && title.top < number.bottom;
          }));
        expect(numbersBesideTitles).toBe(true);
      }
      const viewport = page.viewportSize()!;
      if (viewport.height > viewport.width && ['ambient', 'basic'].includes(layout)) {
        const label = await root.locator('.up-next-label').boundingBox();
        const item = await root.locator('.up-next-title').boundingBox();
        expect(item!.x - (label!.x + label!.width)).toBeLessThan(24);
        const row = await root.locator('.up-next').boundingBox();
        expect(Math.abs((label!.x + item!.x + item!.width) / 2 - (row!.x + row!.width / 2)))
          .toBeLessThan(layout === 'ambient' ? 45 : 12); // Ambient includes the artist.
      }
      const frame = showsAlbumRating ? await rating.boundingBox() : null;
      if (showsAlbumRating) {
        expect(frame?.x).toBeGreaterThanOrEqual(0);
        expect(frame!.x + frame!.width).toBeLessThanOrEqual(viewport.width + 1);
        expect(frame?.y).toBeGreaterThanOrEqual(0);
        expect(frame!.y + frame!.height).toBeLessThanOrEqual(viewport.height + 1);
        if (viewport.width >= 3840 && ['detailed', 'cover', 'fullscreen'].includes(layout)) {
          expect(await rating.evaluate((row) => parseFloat(getComputedStyle(row).fontSize)))
            .toBeGreaterThanOrEqual(24);
        }
      }
      if (['ambient', 'facts-columns'].includes(layout)) {
        const artwork = await root.locator('.artwork-wrapper').boundingBox();
        expect(Math.abs(frame!.x - artwork!.x)).toBeLessThan(2);
        expect(Math.abs(frame!.width - artwork!.width)).toBeLessThan(2);
      }
      if (layout === 'facts-columns' && viewport.width >= 900) {
        const fact = await root.locator('.facts-area').boundingBox();
        const metadata = await root.locator('.metadata').boundingBox();
        expect(metadata!.y - (fact!.y + fact!.height)).toBeGreaterThanOrEqual(8);
      }
      if (layout === 'detailed' || layout === 'fullscreen') {
        const painted = await root.locator('img.artwork').evaluate((image: HTMLImageElement) => {
          const box = image.getBoundingClientRect();
          const scale = Math.min(box.width / image.naturalWidth, box.height / image.naturalHeight);
          const width = image.naturalWidth * scale;
          const height = image.naturalHeight * scale;
          return {
            left: box.left + (box.width - width) / 2,
            width,
            bottom: box.top + (box.height + height) / 2,
          };
        });
        expect(Math.abs(frame!.x - painted.left)).toBeLessThan(2);
        expect(Math.abs(frame!.width - painted.width)).toBeLessThan(2);
        expect(frame!.y - painted.bottom).toBeGreaterThanOrEqual(0);
        const ratingSize = await rating.evaluate((row) => parseFloat(getComputedStyle(row).fontSize));
        expect(frame!.y - painted.bottom).toBeLessThanOrEqual(Math.max(8, ratingSize * 0.45) + 1);
      }

      displaySocket!.send(JSON.stringify({ type: 'remote_settings', showRatingMetadata: false }));
      await expect(rating).toHaveCount(0);
      await expect(root.locator('.track-favorite-icon')).toHaveCount(0);
      if (!titleFree) await expect(next).toBeVisible();
      displaySocket!.send(JSON.stringify({ type: 'remote_settings', showRatingMetadata: true }));
      await expectRating();
      await expect(root.locator('.track-favorite-icon')).toHaveCount(showsHeart ? 1 : 0);

      const queueRow = root.locator('.up-next');
      if (['basic', 'album-wall', 'vu', 'spectrum'].includes(layout)) {
        const short = await queueRow.boundingBox();
        displaySocket!.send(JSON.stringify({
          type: 'queue', zone_id: queueZone,
          tracks: [
            { title: `Unbroken${'X'.repeat(240)}`, artist: 'Radiohead' },
            { title: `Multiword ${'long title '.repeat(30)}`, artist: 'Radiohead' },
          ],
        }));
        await expect(queueRow.getByText(/^UnbrokenX/)).toBeAttached();
        if (layout === 'album-wall') await expect(queueRow.getByText(/^Multiword long title/)).toBeAttached();
        const long = await queueRow.boundingBox();
        expect(long!.height).toBeLessThanOrEqual(short!.height * 2 + 1);
        await expect(queueRow).toBeInViewport({ ratio: 1 });
        if (layout === 'basic') await expect(root.locator('.progress-section')).toBeInViewport({ ratio: 1 });
      }

      displaySocket!.send(JSON.stringify({ type: 'queue', zone_id: queueZone, tracks: [] }));
      await expect(queueRow).toHaveCount(0);
      await expectRating();
    });
  }
});

test.describe('Layout Column Height Constraints', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto(fixtureUrl('facts-columns', 'black'));
    await expectFixture(page, 'facts-columns');
  });

  test('facts column should not exceed artwork height in desktop view', async ({ page, viewport }) => {
    // Skip for portrait/narrow viewports where layout is stacked
    if (!viewport || viewport.width < 900) {
      test.skip();
      return;
    }

    // Get element dimensions
    const dimensions = await page.evaluate(() => {
      const artworkWrapper = document.querySelector('.artwork-wrapper');
      const factsColumn = document.querySelector('.facts-column');

      if (!artworkWrapper || !factsColumn) {
        return { error: 'Elements not found' };
      }

      const artworkRect = artworkWrapper.getBoundingClientRect();
      const factsRect = factsColumn.getBoundingClientRect();

      return {
        artworkHeight: artworkRect.height,
        factsHeight: factsRect.height,
        factsInlineHeight: factsColumn.getAttribute('style'),
      };
    });

    // Verify elements were found
    expect(dimensions).not.toHaveProperty('error');

    // Allow 1px tolerance for rounding
    expect(dimensions.factsHeight).toBeLessThanOrEqual(dimensions.artworkHeight + 1);
  });

  test('overflow content should be contained within column bounds', async ({ page, viewport }) => {
    // Skip for portrait/narrow viewports
    if (!viewport || viewport.width < 900) {
      test.skip();
      return;
    }

    // Inject long content to test overflow
    await page.evaluate(() => {
      const factText = document.querySelector('.fact-text, .error-message, .no-playback-text');
      if (factText) {
        (factText as HTMLElement).textContent = 'This is a very long fact that repeats. '.repeat(50);
      }
    });

    const factViewport = page.locator('.fact-viewport');
    await expect(factViewport).toHaveClass(/fact-viewport--overflow/);
    await expect.poll(() => factViewport.evaluate((viewport) => {
      const measured = parseFloat(getComputedStyle(viewport).getPropertyValue('--scroll-overflow'));
      return measured - (viewport.querySelector('.fact-content')!.scrollHeight - viewport.clientHeight);
    })).toBe(0);
    const end = await factViewport.evaluate(async (viewport) => {
      const content = viewport.querySelector('.fact-content')!;
      const scroll = content.getAnimations().find((animation) =>
        animation instanceof CSSAnimation && animation.animationName.startsWith('factScroll'));
      if (!scroll) throw new Error('Expected overflowing fact to scroll');
      scroll.pause();
      await scroll.ready;
      scroll.currentTime = Number(scroll.effect!.getTiming().duration) / 2;
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      const range = document.createRange();
      range.selectNodeContents(content.querySelector('.fact-text')!);
      const lineBoxes = range.getClientRects();
      return {
        lastLine: lineBoxes[lineBoxes.length - 1].bottom,
        viewportBottom: viewport.getBoundingClientRect().bottom,
        transform: getComputedStyle(content).transform,
        progress: scroll.effect!.getComputedTiming().progress,
        overflow: getComputedStyle(content).getPropertyValue('--scroll-overflow'),
        fade: getComputedStyle(content).getPropertyValue('--fact-fade'),
      };
    });
    expect(end.viewportBottom - end.lastLine, JSON.stringify(end)).toBeGreaterThan(0);

    // Measure overflow
    const overflow = await page.evaluate(() => {
      const factsColumn = document.querySelector('.facts-column');
      const artworkWrapper = document.querySelector('.artwork-wrapper');

      if (!factsColumn || !artworkWrapper) {
        return { error: 'Elements not found' };
      }

      return {
        factsHeight: factsColumn.getBoundingClientRect().height,
        factsScrollHeight: factsColumn.scrollHeight,
        artworkHeight: artworkWrapper.getBoundingClientRect().height,
        hasOverflow: factsColumn.scrollHeight > factsColumn.clientHeight,
      };
    });

    expect(overflow).not.toHaveProperty('error');

    // Column height should still respect artwork constraint
    expect(overflow.factsHeight).toBeLessThanOrEqual(overflow.artworkHeight + 1);
  });
});

test.describe('Basic Layout Rendering', () => {
  test('should render without JavaScript errors', async ({ page }) => {
    const errors: string[] = [];

    // Collect console errors
    page.on('console', (msg) => {
      if (msg.type() === 'error' && !msg.text().includes('favicon')) {
        errors.push(msg.text());
      }
    });

    // Collect page errors
    page.on('pageerror', (err) => {
      errors.push(err.message);
    });

    await page.goto(fixtureUrl('basic', 'black'));
    await expectFixture(page, 'basic');

    // Check for essential elements
    await expect(page.locator('.basic-layout')).toBeVisible();
    await expect(page.locator('.artwork-wrapper')).toBeVisible();

    expect(errors).toHaveLength(0);
  });

  test('should display the fixture artwork', async ({ page }) => {
    await page.goto(fixtureUrl('basic', 'black'));
    await expectFixture(page, 'basic');
  });
});

test.describe('Background semantics', () => {
  test('Basic applies solid colors and falls back from an unsupported URL override', async ({ page }) => {
    const root = page.locator('.basic-layout');
    await page.goto(fixtureUrl('basic', 'white'));
    await expectFixture(page, 'basic');
    await expect(root).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    await expect(root.locator('.title')).toHaveCSS('color', 'rgb(0, 0, 0)');

    await page.goto(fixtureUrl('basic', 'blur-heavy'));
    await expectFixture(page, 'basic');
    await expect(root).toHaveCSS('background-color', 'rgb(0, 0, 0)');
    await expect(root.locator('.title')).toHaveCSS('color', 'rgb(255, 255, 255)');
    await expect(root.locator('.artwork-bg')).toHaveCount(0);
  });

  test('Minimal keeps its artwork default and replaces artwork with an effect when supported', async ({ page }) => {
    const root = page.locator('.minimal-layout');
    await page.goto(fixtureUrl('minimal', 'white'));
    await expectFixture(page, 'minimal');
    await expect(root.locator('img.artwork')).toHaveCSS('object-fit', 'cover');
    await expect(root.locator('.gradient-layer')).toHaveCount(0);

    await page.goto(fixtureUrl('minimal', 'gradient-radial-corner'));
    await expectFixture(page, 'minimal');
    await expect(root.locator('img.artwork')).toHaveCount(0);
    await expect(root.locator('.gradient-layer')).toHaveCSS('background-image', /^radial-gradient/);
    await expect(root.locator('.title')).toHaveText('15 Step');
  });

  for (const layout of ['facts-overlay', 'facts-carousel'] as const) {
    test(`${layout} retains its artwork treatment with a white override`, async ({ page }) => {
      await page.goto(fixtureUrl(layout, 'white'));
      await expectFixture(page, layout);
      const root = page.locator(`.${layout}-layout`);
      await expect(root).toHaveCSS('background-color', 'rgb(0, 0, 0)');
      const artwork = root.locator('.artwork-background img').last();
      await expect(artwork).toHaveCSS('filter', layout === 'facts-overlay' ? 'none' : /^blur\(/);
    });
  }

  test('Album Gallery retains a neutral backdrop with a white override', async ({ page }) => {
    await page.goto(fixtureUrl('album-gallery', 'white'));
    await expectFixture(page, 'album-gallery');
    await expect(page.locator('.album-gallery-layout')).toHaveCSS('background-color', 'rgb(0, 0, 0)');
  });
});

test.describe('Responsive Layout Behavior', () => {
  test('should switch to column layout on narrow viewports', async ({ page, viewport }) => {
    if (!viewport || viewport.width >= 900) {
      test.skip();
      return;
    }

    await page.goto(fixtureUrl('facts-columns', 'black'));
    await expectFixture(page, 'facts-columns');

    // In narrow view, content should be stacked (flex-direction: column)
    const direction = await page.evaluate(() => {
      const content = document.querySelector('.content');
      if (!content) return null;
      return window.getComputedStyle(content).flexDirection;
    });

    expect(direction).toBe('column');
  });

  test('should use row layout on wide viewports', async ({ page, viewport }) => {
    if (!viewport || viewport.width < 900) {
      test.skip();
      return;
    }

    await page.goto(fixtureUrl('facts-columns', 'black'));
    await expectFixture(page, 'facts-columns');

    // In wide view, content should be side-by-side (flex-direction: row)
    const direction = await page.evaluate(() => {
      const content = document.querySelector('.content');
      if (!content) return null;
      return window.getComputedStyle(content).flexDirection;
    });

    expect(direction).toBe('row');
  });
});

/**
 * Scenario: Box Set shows the playing disc's cover and the box set's below the details
 *   Given library details with a disc that has its own cover, and the track's format
 *   When the Box Set layout renders
 *   Then the disc cover is the main artwork, the box set cover sits under the zone line,
 *     the format badge is on the zone line, and everything stays on screen
 */
test.describe('Box Set layout', () => {
  const DISC_COVER = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600">
    <rect width="600" height="600" fill="#24476b"/><circle cx="300" cy="300" r="190" fill="#e8c547"/>
    <text x="300" y="325" font-family="sans-serif" font-size="72" text-anchor="middle" fill="#24476b">DISC 3</text></svg>`;

  for (const withDisc of [true, false]) {
    test(`${withDisc ? 'box set disc' : 'single-disc album'} fits the screen`, async ({ page }, testInfo) => {
      let track: Track | null = null;
      await page.routeWebSocket(/\/ws$/, (socket) => {
        const upstream = socket.connectToServer();
        upstream.onMessage((data) => {
          const message = JSON.parse(data.toString());
          if (message.type === 'now_playing') track = message.track;
          socket.send(message.type === 'connection'
            ? JSON.stringify({ ...message, roon_connected: true, roon_enabled: true })
            : data);
        });
      });
      await page.route('**/api/artwork/test-disc-3', (route) => route.fulfill({
        contentType: 'image/svg+xml', body: DISC_COVER,
      }));
      await page.route('**/api/roon/library-details/*', (route) => route.fulfill({
        json: {
          track,
          details: {
            albumFavorite: true, albumRating: 4.5, ratingSource: 'profile', trackHeart: 'favorite',
            quality: { source: 'qobuz', format: 'Flac', sampleRate: 96000, bitDepth: 24 },
            ...(withDisc ? { disc: { number: 3, count: 4, title: 'Sessions, Demos and the Single', artworkKey: 'test-disc-3' } } : {}),
          },
        },
      }));

      await page.goto(fixtureUrl('boxset', 'black'));
      await expectFixture(page, 'boxset');
      const root = page.locator('.boxset-layout');
      const badge = root.locator('.zone-indicator [data-testid="quality-badge"]');
      await expect(badge).toHaveText('Qobuz · FLAC 24-bit / 96 kHz');
      await expect(root.locator('.album-rating-metadata')).toHaveCount(0);

      const box = root.locator('[data-testid="box-cover"]');
      if (withDisc) {
        await expect(root.locator('img.artwork')).toHaveAttribute('src', '/api/artwork/test-disc-3');
        await expect(root.locator('[data-testid="disc-title"]')).toHaveText('Disc 3 · Sessions, Demos and the Single');
        await expect(box).toBeVisible();
        await expect(box).toBeInViewport({ ratio: 1 });
        const zone = await root.locator('.zone-indicator').boundingBox();
        const cover = await box.boundingBox();
        expect(cover!.y).toBeGreaterThanOrEqual(zone!.y + zone!.height);
      } else {
        await expect(box).toHaveCount(0);
        await expect(root.locator('[data-testid="disc-title"]')).toHaveCount(0);
      }
      await expect(badge).toBeInViewport({ ratio: 1 });
      await expect(root.locator('.title')).toBeInViewport({ ratio: 1 });

      if (process.env.MATRIX_LAYOUTS) {
        const directory = path.join(SCREENSHOT_DIR, 'boxset', testInfo.project.name);
        fs.mkdirSync(directory, { recursive: true });
        await page.screenshot({ path: path.join(directory, `boxset-${withDisc ? 'disc' : 'single'}.jpg`), type: 'jpeg', animations: 'disabled' });
        if (withDisc) {
          await page.goto(fixtureUrl('detailed', 'black'));
          await expectFixture(page, 'detailed');
          await page.screenshot({ path: path.join(directory, 'detailed-before.jpg'), type: 'jpeg', animations: 'disabled' });
        }
      }
    });
  }
});

test.describe('All Layouts Smoke Test', () => {
  for (const layout of LAYOUTS) {
    test(`${layout} layout should render without critical errors`, async ({ page }) => {
      const errors: string[] = [];

      page.on('pageerror', (err) => {
        errors.push(err.message);
      });

      await page.goto(fixtureUrl(layout, 'black'));
      await expectFixture(page, layout);

      expect(errors).toHaveLength(0);
    });
  }
});

/**
 * Screenshot capture for visual validation in PRs
 * Run with: pnpm test:e2e --grep "Screenshot"
 */
test.describe('Screenshot Capture for PR Validation', () => {
  const backgrounds: BackgroundType[] = ['black', 'dominant', 'gradient-radial'];

  test.beforeAll(async () => {
    // Ensure screenshot directory exists
    if (!fs.existsSync(SCREENSHOT_DIR)) {
      fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
    }
  });

  for (const layout of LAYOUTS) {
    test(`Screenshot: ${layout} layout`, async ({ page, viewport }, testInfo) => {
      const projectName = testInfo.project.name;
      const viewportName = viewport ? `${viewport.width}x${viewport.height}` : 'default';

      await page.goto(fixtureUrl(layout, 'black'));
      await expectFixture(page, layout);

      // For facts layouts, wait for facts to load and layout to stabilize
      if (layout.startsWith('facts-')) {
        // Wait for layout recalculation (ResizeObserver, updateLayout)
        await page.waitForTimeout(500);
      }

      await page.waitForTimeout(500); // Allow animations to settle

      // Capture screenshot
      const screenshotPath = path.join(
        SCREENSHOT_DIR,
        projectName,
        `${layout}-${viewportName}.png`
      );

      // Ensure project subdirectory exists
      const projectDir = path.join(SCREENSHOT_DIR, projectName);
      if (!fs.existsSync(projectDir)) {
        fs.mkdirSync(projectDir, { recursive: true });
      }

      await page.screenshot({
        path: screenshotPath,
        fullPage: false,
      });

      // Attach to test report
      await testInfo.attach(`${layout}-${projectName}`, {
        path: screenshotPath,
        contentType: 'image/png',
      });

      // For facts-columns layout, verify the column constraint
      if (layout === 'facts-columns' && viewport && viewport.width >= 900) {
        const constraint = await page.evaluate(() => {
          const artwork = document.querySelector('.artwork-wrapper');
          const facts = document.querySelector('.facts-column');
          if (!artwork || !facts) return null;

          const artworkBottom = artwork.getBoundingClientRect().bottom;
          const factsBottom = facts.getBoundingClientRect().bottom;

          return {
            pass: factsBottom <= artworkBottom + 5, // 5px tolerance
            artworkBottom,
            factsBottom,
            difference: factsBottom - artworkBottom,
          };
        });

        expect(constraint, 'facts layout constraint elements should exist').not.toBeNull();
        expect(constraint?.pass, `facts column extends ${constraint?.difference}px beyond artwork`).toBe(true);
      }
    });
  }

  // Additional test: capture facts-columns with different backgrounds
  test('Screenshot: facts-columns with different backgrounds', async ({ page, viewport }, testInfo) => {
    const projectName = testInfo.project.name;
    const viewportName = viewport ? `${viewport.width}x${viewport.height}` : 'default';

    for (const bg of backgrounds) {
      await page.goto(fixtureUrl('facts-columns', bg));
      await expectFixture(page, 'facts-columns');
      await page.waitForTimeout(500);

      const screenshotPath = path.join(
        SCREENSHOT_DIR,
        projectName,
        `facts-columns-bg-${bg}-${viewportName}.png`
      );

      const projectDir = path.join(SCREENSHOT_DIR, projectName);
      if (!fs.existsSync(projectDir)) {
        fs.mkdirSync(projectDir, { recursive: true });
      }

      await page.screenshot({
        path: screenshotPath,
        fullPage: false,
      });

      await testInfo.attach(`facts-columns-${bg}-${projectName}`, {
        path: screenshotPath,
        contentType: 'image/png',
      });

      // Check column constraint
      if (viewport && viewport.width >= 900) {
        const constraint = await page.evaluate(() => {
          const artwork = document.querySelector('.artwork-wrapper');
          const facts = document.querySelector('.facts-column');
          if (!artwork || !facts) return null;

          const artworkBottom = artwork.getBoundingClientRect().bottom;
          const factsBottom = facts.getBoundingClientRect().bottom;

          return {
            pass: factsBottom <= artworkBottom + 5,
            difference: factsBottom - artworkBottom,
          };
        });

        expect(constraint, 'facts layout constraint elements should exist').not.toBeNull();
        expect(constraint?.pass, `[${bg}] facts column extends ${constraint?.difference}px beyond artwork`).toBe(true);
      }
    }
  });
});

/**
 * Approval Matrix — every cover style × every background type.
 *
 * This is the per-PR visual approval surface. It renders the full cross-product
 * of layouts and backgrounds and attaches each frame to the Playwright HTML
 * report. Run only at the approved review resolutions:
 *   - iPad-landscape (1194×834)
 *   - TV-1080p (1920×1080)
 *   - TV-4K (3840×2160)
 *
 * Run locally:   pnpm test:e2e:matrix   →   npx playwright show-report
 * Visual review is local; the automated screenshot CI workflow was removed.
 */
test.describe('Matrix', () => {
  // Selective runs: set MATRIX_LAYOUTS=detailed,basic to render only those layouts
  // An empty value renders the full matrix.
  const requested = (process.env.MATRIX_LAYOUTS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const layouts = requested.length
    ? LAYOUTS.filter((layout) => requested.includes(layout))
    : LAYOUTS;

  for (const layout of layouts) {
    for (const background of BACKGROUNDS) {
      test(`Matrix: ${layout} / ${background}`, async ({ page }, testInfo) => {
        const projectName = testInfo.project.name;

        await page.goto(fixtureUrl(layout, background));
        await expectFixture(page, layout);
        await page.waitForTimeout(600); // let gradients + animations settle

        const dir = path.join(SCREENSHOT_DIR, 'matrix', projectName);
        if (!fs.existsSync(dir)) {
          fs.mkdirSync(dir, { recursive: true });
        }
        // JPEG (not PNG) keeps the artifact ~10x smaller for photographic
        // artwork/gradients. Frames are not attached to the HTML report (the
        // contact-sheet montages / gallery are the review surface) to avoid
        // duplicating every image into a multi-hundred-MB report.
        const file = path.join(dir, `${layout}__${background}.jpg`);
        await page.screenshot({ path: file, type: 'jpeg', quality: 80, fullPage: false });
      });
    }
  }
});
