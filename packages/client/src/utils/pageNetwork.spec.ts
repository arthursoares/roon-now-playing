import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { reloadIfPageNetworkIsDead } from './pageNetwork';

describe('reloadIfPageNetworkIsDead', () => {
  const reload = vi.fn();
  const fetchMock = vi.fn();
  const frameFetch = vi.fn();

  beforeEach(() => {
    vi.useFakeTimers();
    sessionStorage.clear();
    reload.mockClear();
    fetchMock.mockReset().mockRejectedValue(new TypeError('Failed to fetch'));
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    frameFetch.mockReset().mockResolvedValue({ json: async () => ({ status: 'ok' }) });
    vi.spyOn(document.body, 'appendChild').mockImplementation((node) => {
      const frame = node as unknown as HTMLIFrameElement;
      Object.defineProperty(frame, 'contentWindow', { value: { fetch: frameFetch } });
      queueMicrotask(() => frame.onload?.(new Event('load')));
      return node;
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('reloads when only a new document can reach the server', async () => {
    await reloadIfPageNetworkIsDead(() => true, reload);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('does not reload while the page can still make requests', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 503 });
    await reloadIfPageNetworkIsDead(() => true, reload);
    expect(reload).not.toHaveBeenCalled();
  });

  it.each([
    ['an error page', () => { throw new DOMException('Blocked', 'SecurityError'); }],
    ['a login page', async () => ({ json: async () => { throw new SyntaxError('not JSON'); } })],
    ['a server or blocker that refuses new documents too', async () => { throw new TypeError('Failed to fetch'); }],
  ])('does not reload onto %s', async (_name, answer) => {
    frameFetch.mockImplementation(answer);
    await reloadIfPageNetworkIsDead(() => true, reload);
    expect(reload).not.toHaveBeenCalled();
  });

  it('does not reload when the server was only restarting', async () => {
    fetchMock.mockReset().mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValue({ ok: true });
    await reloadIfPageNetworkIsDead(() => true, reload);
    expect(frameFetch).toHaveBeenCalledTimes(1);
    expect(reload).not.toHaveBeenCalled();
  });

  it('does not reload once the cover that failed is no longer needed', async () => {
    await reloadIfPageNetworkIsDead(() => false, reload);
    expect(reload).not.toHaveBeenCalled();
    await reloadIfPageNetworkIsDead(() => true, reload);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('does not reload in a loop, but can recover again later', async () => {
    await reloadIfPageNetworkIsDead(() => true, reload);
    await reloadIfPageNetworkIsDead(() => true, reload);
    expect(reload).toHaveBeenCalledTimes(1);
    vi.setSystemTime(Date.now() + 11 * 60_000);
    await reloadIfPageNetworkIsDead(() => true, reload);
    expect(reload).toHaveBeenCalledTimes(2);
  });
});
