import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { reloadIfPageNetworkIsDead } from './pageNetwork';

describe('reloadIfPageNetworkIsDead', () => {
  const reload = vi.fn();
  const fetchMock = vi.fn();
  let frameBody: string | null;

  beforeEach(() => {
    vi.useFakeTimers();
    sessionStorage.clear();
    reload.mockClear();
    fetchMock.mockReset().mockRejectedValue(new TypeError('Failed to fetch'));
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    frameBody = '{"status":"ok"}';
    vi.spyOn(document.body, 'appendChild').mockImplementation((node) => {
      const frame = node as unknown as HTMLIFrameElement;
      Object.defineProperty(frame, 'contentDocument', {
        value: frameBody === null ? null : { body: { textContent: frameBody } },
      });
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
    await reloadIfPageNetworkIsDead(reload);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('does not reload while the page can still make requests', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 503 });
    await reloadIfPageNetworkIsDead(reload);
    expect(reload).not.toHaveBeenCalled();
  });

  it.each([['an error page', null], ['a login page', 'Sign in']])('does not reload onto %s', async (_name, body) => {
    frameBody = body;
    await reloadIfPageNetworkIsDead(reload);
    expect(reload).not.toHaveBeenCalled();
  });

  it('does not reload in a loop, but can recover again later', async () => {
    await reloadIfPageNetworkIsDead(reload);
    await reloadIfPageNetworkIsDead(reload);
    expect(reload).toHaveBeenCalledTimes(1);
    vi.setSystemTime(Date.now() + 11 * 60_000);
    await reloadIfPageNetworkIsDead(reload);
    expect(reload).toHaveBeenCalledTimes(2);
  });
});
