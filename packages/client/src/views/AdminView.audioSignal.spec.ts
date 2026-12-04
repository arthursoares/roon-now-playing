import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, nextTick, ref, type App } from 'vue';
import AdminView from './AdminView.vue';

vi.mock('../composables/useWebSocket', () => ({
  useWebSocket: () => ({ state: ref({ connected: true, roonEnabled: false, zones: [], clients: [] }) }),
}));

describe('Admin audio signal helper control', () => {
  let app: App;
  let host: HTMLDivElement;
  let control: {
    configured: boolean;
    enabled: boolean;
    mode: 'running' | 'paused' | 'disabled';
    outputId: string | null;
    outputs: Array<{ output_id: string; display_name: string; zone_id: string }>;
  } = {
    configured: true,
    enabled: true,
    mode: 'running',
    outputId: 'output-one',
    outputs: [
      { output_id: 'output-one', display_name: 'Topping D10s', zone_id: 'zone-one' },
      { output_id: 'output-two', display_name: 'Office DAC', zone_id: 'zone-two' },
    ],
  };
  let failOutputSave = false;
  const fetchMock = vi.fn();

  function response(data: unknown, ok = true) {
    return { ok, json: async () => data };
  }

  function button(label: string) {
    const element = [...host.querySelectorAll('button')].find((item) => item.textContent?.trim() === label);
    expect(element, label).toBeDefined();
    return element!;
  }

  async function showSources() {
    button('Sources').click();
    await vi.waitFor(() => expect(host.textContent).not.toContain('Loading sources...'));
    await nextTick();
  }

  beforeEach(() => {
    fetchMock.mockReset();
    failOutputSave = false;
    control = {
      configured: true,
      enabled: true,
      mode: 'running',
      outputId: 'output-one',
      outputs: [
        { output_id: 'output-one', display_name: 'Topping D10s', zone_id: 'zone-one' },
        { output_id: 'output-two', display_name: 'Office DAC', zone_id: 'zone-two' },
      ],
    };
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url === '/api/admin/audio-signal') {
        if (init?.method === 'PATCH') {
          const update = JSON.parse(init.body as string);
          if (failOutputSave && update.outputId) {
            return response({ error: 'Roon output is no longer available; refresh the output list' }, false);
          }
          control = {
            ...control,
            ...update,
            enabled: update.mode === undefined ? control.enabled : update.mode === 'running',
          };
        }
        return response(control);
      }
      if (url === '/api/sources/config') return response({ requireApiKey: false, hasApiKey: false, apiKey: null });
      if (url === '/api/sources') return response({ zones: [] });
      if (url === '/api/admin/display-settings') return response({ fontScale: 1, artworkScale: 100 });
      return response({ provider: 'anthropic', model: 'claude-haiku-4-5' });
    });
    vi.stubGlobal('fetch', fetchMock);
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

  it('pauses, resumes, and disables the configured helper', async () => {
    await showSources();
    expect(host.textContent).toContain('Experimental audio signal');
    button('Pause helper').click();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/admin/audio-signal', expect.objectContaining({
      method: 'PATCH',
      body: JSON.stringify({ mode: 'paused' }),
    })));
    await vi.waitFor(() => expect(host.textContent).toContain('Resume helper'));
    button('Resume helper').click();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/admin/audio-signal', expect.objectContaining({
      method: 'PATCH',
      body: JSON.stringify({ mode: 'running' }),
    })));
    await vi.waitFor(() => expect(host.textContent).toContain('Pause helper'));
    button('Disable helper').click();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/admin/audio-signal', expect.objectContaining({
      method: 'PATCH',
      body: JSON.stringify({ mode: 'disabled' }),
    })));
    await vi.waitFor(() => expect(host.textContent).toContain('Allow helper'));
    expect(host.textContent).toContain('then start the service on the playback device');
    button('Allow helper').click();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/admin/audio-signal', expect.objectContaining({
      method: 'PATCH',
      body: JSON.stringify({ mode: 'running' }),
    })));
    await vi.waitFor(() => expect(host.textContent).toContain('Pause helper'));
  });

  it('changes the paired Roon output without changing helper mode', async () => {
    await showSources();
    const select = host.querySelector<HTMLSelectElement>('#audio-signal-output');
    expect(select).not.toBeNull();
    expect(select!.value).toBe('output-one');

    select!.value = 'output-two';
    select!.dispatchEvent(new Event('change'));
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      '/api/admin/audio-signal',
      expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({ outputId: 'output-two' }),
      }),
    ));
    await vi.waitFor(() => expect(select!.value).toBe('output-two'));
    expect(control.mode).toBe('running');
  });

  it('keeps a disconnected selection visible', async () => {
    control = {
      ...control,
      outputId: 'disconnected-output',
      outputs: [],
    };
    app.unmount();
    app = createApp(AdminView);
    app.mount(host);
    await showSources();

    await vi.waitFor(() => expect(host.querySelector('#audio-signal-output')).not.toBeNull());
    const select = host.querySelector<HTMLSelectElement>('#audio-signal-output');
    expect(select?.value).toBe('disconnected-output');
    expect(select?.disabled).toBe(true);
    expect(host.textContent).toContain('saved output is unavailable');
  });

  it('restores the saved output after a failed change and can refresh choices', async () => {
    await showSources();
    const select = host.querySelector<HTMLSelectElement>('#audio-signal-output')!;
    failOutputSave = true;
    select.value = 'output-two';
    select.dispatchEvent(new Event('change'));

    await vi.waitFor(() => expect(host.textContent).toContain('Roon output is no longer available'));
    expect(select.value).toBe('output-one');

    const getCallsBefore = fetchMock.mock.calls.filter(([url, init]) =>
      url === '/api/admin/audio-signal' && !(init as RequestInit | undefined)?.method
    ).length;
    button('Refresh outputs').click();
    await vi.waitFor(() => {
      const getCalls = fetchMock.mock.calls.filter(([url, init]) =>
        url === '/api/admin/audio-signal' && !(init as RequestInit | undefined)?.method
      ).length;
      expect(getCalls).toBeGreaterThan(getCallsBefore);
    });
    await vi.waitFor(() => expect(host.textContent).not.toContain('Roon output is no longer available'));
  });

  it('does not show a control when no helper is configured', async () => {
    control = { configured: false, enabled: false, mode: 'disabled', outputId: null, outputs: [] };
    app.unmount();
    app = createApp(AdminView);
    app.mount(host);
    await showSources();
    expect(host.textContent).not.toContain('Experimental audio signal');
  });
});
