import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, nextTick, ref, type App } from 'vue';
import AdminView from './AdminView.vue';

vi.mock('../composables/useWebSocket', () => ({
  useWebSocket: () => ({ state: ref({ connected: true, roonEnabled: true, zones: [], clients: [] }) }),
}));

type HelperMode = 'running' | 'paused' | 'disabled';
interface Helper {
  id: string;
  name: string;
  mode: HelperMode;
  outputId: string | null;
}

describe('Admin audio signal helpers', () => {
  let app: App;
  let host: HTMLDivElement;
  let helpers: Helper[];
  let outputs: Array<{ output_id: string; display_name: string; zone_id: string; zone_name: string }>;
  const fetchMock = vi.fn();
  const clipboardWrite = vi.fn();

  function state() {
    const legacy = helpers.find((helper) => helper.id === 'legacy');
    return {
      configured: true,
      enabled: legacy?.mode === 'running',
      mode: legacy?.mode ?? 'paused',
      outputId: legacy?.outputId ?? null,
      helpers,
      outputs,
    };
  }

  function response(data: unknown, ok = true) {
    return { ok, json: async () => data };
  }

  function button(label: string, root: ParentNode = host) {
    const element = [...root.querySelectorAll('button')]
      .find((item) => item.textContent?.trim() === label);
    expect(element, label).toBeDefined();
    return element!;
  }

  function helperRow(name: string) {
    const row = [...host.querySelectorAll<HTMLElement>('.audio-helper-row')]
      .find((item) => item.querySelector('h3')?.textContent === name);
    expect(row, name).toBeDefined();
    return row!;
  }

  async function showSources() {
    button('Sources').click();
    await vi.waitFor(() => expect(host.textContent).not.toContain('Loading sources...'));
    await nextTick();
  }

  beforeEach(() => {
    helpers = [
      { id: 'legacy', name: 'Existing helper', mode: 'running', outputId: 'output-hifi' },
      { id: 'bedroom', name: 'Bedroom Pi', mode: 'paused', outputId: 'output-bedroom' },
    ];
    outputs = [
      {
        output_id: 'output-hifi',
        display_name: 'Topping D10s',
        zone_id: 'zone-hifi',
        zone_name: 'HiFi',
      },
      {
        output_id: 'output-bedroom',
        display_name: 'Bedroom DAC',
        zone_id: 'zone-bedroom',
        zone_name: 'Bedroom',
      },
      {
        output_id: 'output-office',
        display_name: 'Office DAC',
        zone_id: 'zone-office',
        zone_name: 'Office',
      },
    ];
    fetchMock.mockReset();
    clipboardWrite.mockReset();
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url === '/api/admin/audio-signal' && !init?.method) return response(state());

      if (url === '/api/admin/audio-signal/helpers' && init?.method === 'POST') {
        const body = JSON.parse(init.body as string) as { name: string; outputId: string };
        helpers = [...helpers, {
          id: 'created-helper',
          name: body.name,
          mode: 'running',
          outputId: body.outputId,
        }];
        return response({
          helper: helpers[helpers.length - 1],
          token: 'created-token-once',
        });
      }

      const match = /^\/api\/admin\/audio-signal\/helpers\/([^/]+)$/.exec(url);
      if (match && init?.method === 'PATCH') {
        const helperId = decodeURIComponent(match[1]);
        const update = JSON.parse(init.body as string) as Partial<Helper>;
        helpers = helpers.map((helper) => helper.id === helperId ? { ...helper, ...update } : helper);
        return response(state());
      }
      if (match && init?.method === 'DELETE') {
        helpers = helpers.filter((helper) => helper.id !== decodeURIComponent(match[1]));
        return response(state());
      }

      if (url === '/api/sources/config') return response({ requireApiKey: false, hasApiKey: false, apiKey: null });
      if (url === '/api/sources') return response({ zones: [] });
      if (url === '/api/admin/display-settings') return response({ fontScale: 1, artworkScale: 100 });
      return response({ provider: 'anthropic', model: 'claude-haiku-4-5' });
    });
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('navigator', { clipboard: { writeText: clipboardWrite } });
    host = document.createElement('div');
    document.body.append(host);
    app = createApp(AdminView);
    app.mount(host);
  });

  afterEach(() => {
    app.unmount();
    host.remove();
    vi.unstubAllGlobals();
  });

  it('shows each helper paired to its Roon area and output', async () => {
    await showSources();

    expect(host.textContent).toContain('Audio meter helpers');
    expect(helperRow('Existing helper').textContent).toContain('Enabled');
    expect(helperRow('Bedroom Pi').textContent).toContain('Paused');
    const hifi = helperRow('Existing helper').querySelector<HTMLSelectElement>('select')!;
    expect(hifi.value).toBe('output-hifi');
    expect(hifi.options[hifi.selectedIndex].textContent).toBe('HiFi · Topping D10s');
    expect(button('Remove', helperRow('Bedroom Pi'))).toBeDefined();
    expect([...helperRow('Existing helper').querySelectorAll('button')]
      .some((item) => item.textContent?.trim() === 'Remove')).toBe(false);
  });

  it('controls helpers independently and changes only the selected helper area', async () => {
    await showSources();
    const bedroom = helperRow('Bedroom Pi');
    button('Resume', bedroom).click();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      '/api/admin/audio-signal/helpers/bedroom',
      expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({ mode: 'running' }),
      }),
    ));
    expect(helpers.find((helper) => helper.id === 'legacy')?.mode).toBe('running');

    const select = helperRow('Bedroom Pi').querySelector<HTMLSelectElement>('select')!;
    select.value = 'output-office';
    select.dispatchEvent(new Event('change'));
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      '/api/admin/audio-signal/helpers/bedroom',
      expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({ outputId: 'output-office' }),
      }),
    ));
    expect(helpers.find((helper) => helper.id === 'legacy')?.outputId).toBe('output-hifi');
  });

  it('registers a named helper and reveals its reusable token once', async () => {
    await showSources();
    const name = host.querySelector<HTMLInputElement>('#new-audio-helper-name')!;
    const area = host.querySelector<HTMLSelectElement>('#new-audio-helper-area')!;
    name.value = 'Office Raspberry Pi';
    name.dispatchEvent(new Event('input'));
    area.value = 'output-office';
    area.dispatchEvent(new Event('change'));
    await nextTick();

    button('Add helper').click();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      '/api/admin/audio-signal/helpers',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ name: 'Office Raspberry Pi', outputId: 'output-office' }),
      }),
    ));
    await vi.waitFor(() => expect(host.textContent).toContain('created-token-once'));
    expect(host.textContent).toContain('Office Raspberry Pi');

    button('Copy token').click();
    await vi.waitFor(() => expect(clipboardWrite).toHaveBeenCalledWith('created-token-once'));
  });

  it('disables and removes one nonlegacy helper without changing another', async () => {
    await showSources();
    button('Disable', helperRow('Bedroom Pi')).click();
    await vi.waitFor(() => expect(helperRow('Bedroom Pi').textContent).toContain('Disabled'));
    expect(helperRow('Existing helper').textContent).toContain('Enabled');

    button('Remove', helperRow('Bedroom Pi')).click();
    await vi.waitFor(() => expect(host.textContent).not.toContain('Bedroom Pi'));
    expect(host.textContent).toContain('Existing helper');
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/admin/audio-signal/helpers/bedroom',
      expect.objectContaining({ method: 'DELETE' }),
    );
  });

  it('does not show helper controls when the feature is not configured', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url === '/api/admin/audio-signal') {
        return response({
          configured: false,
          enabled: false,
          mode: 'paused',
          outputId: null,
          helpers: [],
          outputs: [],
        });
      }
      if (url === '/api/sources/config') return response({ requireApiKey: false, hasApiKey: false, apiKey: null });
      if (url === '/api/sources') return response({ zones: [] });
      if (url === '/api/admin/display-settings') return response({ fontScale: 1, artworkScale: 100 });
      return response({});
    });
    app.unmount();
    app = createApp(AdminView);
    app.mount(host);
    await showSources();
    expect(host.textContent).not.toContain('Audio meter helpers');
  });
});
