import { shallowRef, watch } from 'vue';
import type { LibraryDetails, LibraryDetailsResponse, NowPlaying, Track } from '@roon-screen-cover/shared';

const REFRESH_INTERVAL_MS = 30_000;
const RETRY_DELAYS_MS = [300, 900, 2_000];

function trackKey(track: Track): string {
  return JSON.stringify([track.title, track.artist, track.album, track.duration_seconds]);
}

/** Read library context only for the current zone and playback identity. */
export function useLibraryContext(getNowPlaying: () => NowPlaying | null) {
  const library = shallowRef<LibraryDetails | null>(null);

  watch(() => {
    const now = getNowPlaying();
    return now?.track && now.state !== 'stopped' ? JSON.stringify([now.zone_id, trackKey(now.track)]) : null;
  }, (key, _old, onCleanup) => {
    library.value = null;
    const now = getNowPlaying();
    if (!key || !now?.track) return;

    const expectedTrack = trackKey(now.track);
    const url = `/api/roon/library-details/${encodeURIComponent(now.zone_id)}`;
    // Ignore superseded results even on browsers without AbortController.
    const controller = typeof AbortController === 'undefined' ? undefined : new AbortController();
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    onCleanup(() => {
      active = false;
      if (timer !== undefined) clearTimeout(timer);
      controller?.abort();
    });

    const schedule = (attempt: number, delay: number): void => {
      if (active) timer = setTimeout(() => { void read(attempt); }, delay);
    };

    async function read(attempt = 0): Promise<void> {
      try {
        const response = await fetch(url, { cache: 'no-store', signal: controller?.signal });
        if (!active) return;
        if (response.ok) {
          const result = await response.json() as LibraryDetailsResponse;
          if (!active) return;
          if (result.track && trackKey(result.track) === expectedTrack) {
            library.value = result.details ?? null;
            schedule(0, REFRESH_INTERVAL_MS);
            return;
          }
        } else if (response.status < 500 && response.status !== 409) {
          // A stopped zone or an older server may not provide this endpoint.
          library.value = null;
          return;
        }
      } catch {
        // Library data is optional; never block or interrupt playback.
      }

      if (active) {
        library.value = null;
        const delay = RETRY_DELAYS_MS[attempt];
        schedule(delay === undefined ? 0 : attempt + 1, delay ?? REFRESH_INTERVAL_MS);
      }
    }

    void read();
  }, { immediate: true, flush: 'sync' });

  return library;
}
