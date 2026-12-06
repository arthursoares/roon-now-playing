import { expect, test, type WebSocketRoute } from '@playwright/test';
import type { ClientMetadata } from '../packages/shared/src/index.ts';

for (const url of ['/admin', '/admin/screen/kiosk-screen']) {
  test(`${url} offers supported backgrounds and retains the preference when layouts change`, async ({ page }) => {
    let socket: WebSocketRoute;
    const pushes: Partial<ClientMetadata>[] = [];
    const client = {
      clientId: 'fixture:display', friendlyName: 'kiosk-screen', layout: 'basic', font: 'system', background: 'blur-heavy',
      zoneId: 'fixture', zoneName: 'Listening room', connectedAt: Date.now(), userAgent: 'Fixture display', isAdmin: false,
    } satisfies ClientMetadata;

    await page.routeWebSocket('**/ws**', (connection) => {
      socket = connection;
      connection.onMessage(() => {
        connection.send(JSON.stringify({ type: 'connection', status: 'connected', roon_connected: false, roon_enabled: false }));
        connection.send(JSON.stringify({ type: 'clients_list', clients: [client] }));
      });
    });
    await page.route('**/api/**', async (route) => {
      if (new URL(route.request().url()).pathname === '/api/admin/clients/fixture:display/push') {
        const change: Partial<ClientMetadata> = route.request().postDataJSON();
        pushes.push(change);
        Object.assign(client, change);
        await route.fulfill({ json: { success: true } });
        socket.send(JSON.stringify({ type: 'client_updated', client }));
      } else {
        await route.fulfill({ json: {} });
      }
    });

    await page.goto(url);
    const admin = url === '/admin';
    const layout = page.getByRole('combobox', { name: 'Layout', exact: true });
    const background = page.getByRole('combobox', { name: 'Background', exact: true });
    const backgroundButton = (name: string) => page.getByRole('button', { name, exact: true });
    const selectLayout = async (value: string, label: string) => {
      if (admin) await layout.selectOption(value);
      else await page.getByRole('button', { name: label, exact: true }).first().click();
    };

    await expect(page.getByText('Showing Black. Your Heavy Blur setting is kept for layouts that support it.')).toBeVisible();
    if (admin) {
      await expect(background).toHaveValue('blur-heavy');
      await expect(background.locator('option:checked')).toBeDisabled();
      await expect(background.locator('option:not(:disabled)')).toHaveText(['Black', 'White', 'Dominant Color']);
    } else {
      await expect(backgroundButton('Black')).toHaveAttribute('aria-pressed', 'true');
      await expect(backgroundButton('White')).toBeVisible();
      await expect(backgroundButton('Heavy Blur')).toHaveCount(0);
    }

    await selectLayout('facts-overlay', 'Facts overlay');
    await expect(page.getByText('Facts Overlay uses full-screen artwork.')).toBeVisible();
    await expect(admin ? background : backgroundButton('White')).toHaveCount(0);
    await expect(page.getByText('Shows facts over full-screen artwork.', { exact: true })).toBeVisible();

    await selectLayout('minimal', 'Minimal');
    if (admin) {
      await expect(background).toHaveValue('blur-heavy');
      await expect(background.locator('option[value="black"]')).toHaveText('Full artwork');
      await expect(background.locator('option[value="white"]')).toHaveCount(0);
    } else {
      await expect(backgroundButton('Heavy Blur')).toHaveAttribute('aria-pressed', 'true');
      await expect(backgroundButton('White')).toHaveCount(0);
      await expect(backgroundButton('Full artwork')).toBeVisible();
    }

    await selectLayout('basic', 'Basic');
    await expect(page.getByText('Showing Black. Your Heavy Blur setting is kept for layouts that support it.')).toBeVisible();
    if (admin) await background.selectOption('black');
    else await backgroundButton('Black').click();
    await expect.poll(() => pushes).toEqual([
      { layout: 'facts-overlay' },
      { layout: 'minimal' },
      { layout: 'basic' },
      { background: 'black' },
    ]);
    await expect(page.getByText('Basic supports only solid colors for older browsers.')).toBeVisible();

    if (admin) {
      const scene = page.getByRole('combobox', { name: 'Scene', exact: true });
      const quality = page.getByRole('combobox', { name: 'Render quality', exact: true });
      await expect(scene).toHaveCount(0);
      await expect(quality).toHaveCount(0);
      await selectLayout('visualizer', 'Visualizer');
      await expect(scene).toHaveValue('echo-bloom');
      await expect(quality).toHaveValue('');
      await scene.selectOption({ label: 'Analog VU' });
      await expect(scene).toHaveValue('analog-vu');
      await quality.selectOption({ label: 'Balanced' });
      await expect.poll(() => pushes.slice(-3)).toEqual([
        { layout: 'visualizer' },
        { scene: 'analog-vu' },
        { visualizerRenderScale: 0.75 },
      ]);
    }
  });
}
