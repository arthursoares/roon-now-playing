import { computed, onMounted, onUnmounted, shallowRef, watch, type Ref } from 'vue';
import { reloadIfPageNetworkIsDead } from '../utils/pageNetwork';

const RETRY_DELAYS_MS = [1000, 2000, 5000, 10_000, 30_000];
/** One failed retry may be a blip; from the second, check whether the page itself is broken. */
const PAGE_CHECK_ATTEMPT = 2;
/** Longer than the server waits for Roon, so only a hung request reaches it. */
const PROBE_TIMEOUT_MS = 30_000;

/**
 * Browsers never reload a failed <img> whose URL stays the same, and the server
 * replays the same artwork key after a reconnect. A cover that fails while the
 * device sleeps would stay broken until the album changes. After a failure this
 * probes the cover in the background and publishes a new URL only once it loads.
 */
export function useArtworkRetry(source: Readonly<Ref<string | null>>) {
  const recovered = shallowRef<{ source: string; url: string } | null>(null);
  const url = computed(() =>
    recovered.value && recovered.value.source === source.value ? recovered.value.url : source.value
  );

  let failing = false;
  let attempt = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let probe: HTMLImageElement | null = null;

  function cancelPending(): void {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    if (probe) probe.onload = probe.onerror = null;
    probe = null;
  }

  function scheduleRetry(): void {
    cancelPending();
    timer = setTimeout(retry, RETRY_DELAYS_MS[Math.min(attempt, RETRY_DELAYS_MS.length - 1)]);
  }

  function retry(): void {
    cancelPending();
    const current = source.value;
    if (!current) return;
    const candidate = `${current}?retry=${++attempt}`;
    probe = new Image();
    probe.onload = () => {
      cancelPending();
      failing = false;
      recovered.value = { source: current, url: candidate };
    };
    const onFailure = () => {
      scheduleRetry();
      if (attempt >= PAGE_CHECK_ATTEMPT) void reloadIfPageNetworkIsDead(() => failing && source.value === current);
    };
    probe.onerror = onFailure;
    timer = setTimeout(onFailure, PROBE_TIMEOUT_MS);
    probe.src = candidate;
  }

  function markArtworkFailed(): void {
    if (failing || !source.value) return;
    failing = true;
    scheduleRetry();
  }

  /** Attach with `.capture`: image error events do not bubble. */
  function onImageError(event: Event): void {
    const target = event.target;
    if (target instanceof HTMLImageElement && target.getAttribute('src') === url.value) markArtworkFailed();
  }

  // Don't wait out the backoff, or a probe the sleep left hanging.
  function onWake(): void {
    if (failing && document.visibilityState !== 'hidden') retry();
  }

  watch(source, () => {
    cancelPending();
    failing = false;
    attempt = 0;
    recovered.value = null;
  }, { flush: 'sync' });

  onMounted(() => {
    window.addEventListener('online', onWake);
    document.addEventListener('visibilitychange', onWake);
  });
  onUnmounted(() => {
    cancelPending();
    failing = false;
    window.removeEventListener('online', onWake);
    document.removeEventListener('visibilitychange', onWake);
  });

  return { url, markArtworkFailed, onImageError };
}
