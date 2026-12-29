const HEALTH_URL = '/api/health';
const CHECK_TIMEOUT_MS = 5000;
const RELOAD_INTERVAL_MS = 10 * 60_000;
const RELOADED_AT_KEY = 'roon-screen-cover:network-reload-at';

let checking = false;

/** True only when the browser refuses the request; any HTTP status or a slow answer is not this fault. */
function pageRequestsFail(): Promise<boolean> {
  return new Promise((resolve) => {
    setTimeout(() => resolve(false), CHECK_TIMEOUT_MS);
    fetch(HEALTH_URL, { cache: 'no-store' }).then(() => resolve(false), () => resolve(true));
  });
}

/** The new document must fetch too: a content blocker would stop both, a dead page only its own. */
function newDocumentCanFetch(): Promise<boolean> {
  return new Promise((resolve) => {
    const frame = document.createElement('iframe');
    const finish = (reachable: boolean) => {
      clearTimeout(timer);
      frame.onload = null;
      frame.remove();
      resolve(reachable);
    };
    const timer = setTimeout(() => finish(false), CHECK_TIMEOUT_MS);
    frame.onload = () => {
      // An error or login page must not count, or the reload would land on it.
      try {
        frame.contentWindow!.fetch(HEALTH_URL, { cache: 'no-store' })
          .then((response) => response.json())
          .then((health) => finish(health?.status === 'ok'))
          .catch(() => finish(false));
      } catch {
        finish(false); // Cross-origin: not our server's answer.
      }
    };
    frame.style.display = 'none';
    frame.src = `${HEALTH_URL}?page-check=${Date.now()}`;
    document.body.appendChild(frame);
  });
}

function claimReload(): boolean {
  try {
    const last = Number(sessionStorage.getItem(RELOADED_AT_KEY));
    if (last && Math.abs(Date.now() - last) < RELOAD_INTERVAL_MS) return false;
    sessionStorage.setItem(RELOADED_AT_KEY, String(Date.now()));
    return true;
  } catch {
    return false; // Without a record of the last reload, a loop could not be ruled out.
  }
}

/**
 * After days on screen, Chromium can cancel every request a page makes
 * (net::ERR_ABORTED) while its WebSocket and any new document still work, so
 * titles update but covers never load again. Only a reload repairs the page.
 * Reloads when a new document reaches the server and this one cannot, before or
 * after: the second look rules out a server that came back between the checks.
 */
export async function reloadIfPageNetworkIsDead(
  stillNeeded: () => boolean,
  reload = () => window.location.reload(),
): Promise<void> {
  if (checking || typeof fetch === 'undefined') return;
  checking = true;
  try {
    if (await pageRequestsFail() && await newDocumentCanFetch() && await pageRequestsFail()
      && stillNeeded() && claimReload()) {
      console.warn('[Network] This page can no longer make requests; reloading');
      reload();
    }
  } finally {
    checking = false;
  }
}
