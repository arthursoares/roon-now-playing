import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, nextTick, ref, type App } from 'vue';
import AdminView from './AdminView.vue';

vi.mock('../composables/useWebSocket', () => ({
  useWebSocket: () => ({ state: ref({ connected: true, roonEnabled: false, zones: [], clients: [] }) }),
}));

describe('Admin audio signal helper control', () => {
  let app: App;
  let host: HTMLDivElement;
  let control: { configured: boolean; enabled: boolean; mode: 'running' | 'paused' | 'disabled' } = {
    configured: true,
    enabled: true,
    mode: 'running',
  };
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
    control = { configured: true, enabled: true, mode: 'running' };
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url === '/api/admin/audio-signal') {
        if (init?.method === 'PATCH') {
          const { mode } = JSON.parse(init.body as string);
          control = {
            configured: true,
            enabled: mode === 'running',
            mode,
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

  it('does not show a control when no helper is configured', async () => {
    control = { configured: false, enabled: false, mode: 'disabled' };
    app.unmount();
    app = createApp(AdminView);
    app.mount(host);
    await showSources();
    expect(host.textContent).not.toContain('Experimental audio signal');
  });
});
