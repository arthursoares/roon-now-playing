import { effectScope, shallowRef } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LibraryDetails, NowPlaying, Track } from '@roon-screen-cover/shared';
import { useLibraryContext } from './useLibraryContext';

const first: Track = {
  title: 'First track', artist: 'Artist', album: 'Album', duration_seconds: 240, artwork_key: null,
};
const second = { ...first, title: 'Second track' };
const details: LibraryDetails = {
  albumFavorite: true, albumRating: 4.5, ratingSource: 'profile', trackHeart: 'none',
};
const playing = (track: Track): NowPlaying => ({
  zone_id: 'selected / zone', state: 'playing', track, seek_position: 0,
});
const reply = (track: Track, value = details) => ({
  ok: true, json: async () => ({ track, details: value }),
});

afterEach(() => vi.unstubAllGlobals());

describe('useLibraryContext', () => {
  it('skips unavailable screens and clears loaded details when disabled', async () => {
    const now = shallowRef<NowPlaying | null>(null);
    const mock = vi.fn().mockResolvedValue(reply(first));
    vi.stubGlobal('fetch', mock);
    const scope = effectScope();
    try {
      const library = scope.run(() => useLibraryContext(() => now.value))!;
      expect(mock).not.toHaveBeenCalled();

      now.value = playing(first);
      await vi.waitFor(() => expect(library.value).toEqual(details));
      expect(mock).toHaveBeenCalledWith(
        '/api/roon/library-details/selected%20%2F%20zone',
        expect.objectContaining({ cache: 'no-store' }),
      );
      now.value = { ...playing(first), state: 'paused', seek_position: 10 };
      expect(mock).toHaveBeenCalledTimes(1);
      now.value = null;
      expect(library.value).toBeNull();
    } finally {
      scope.stop();
    }
  });

  it('never applies an old response or one that names a different track', async () => {
    const now = shallowRef(playing(first));
    let finishFirst!: (result: ReturnType<typeof reply>) => void;
    const pending = new Promise<ReturnType<typeof reply>>((resolve) => { finishFirst = resolve; });
    const mock = vi.fn().mockReturnValueOnce(pending).mockResolvedValueOnce(reply(first))
      .mockResolvedValueOnce(reply(second, { ...details, trackHeart: 'favorite' }));
    vi.stubGlobal('fetch', mock);
    const scope = effectScope();
    try {
      const library = scope.run(() => useLibraryContext(() => now.value))!;
      now.value = playing(second);
      finishFirst(reply(first));
      await Promise.resolve();
      await Promise.resolve();
      expect(library.value).toBeNull();

      now.value = { ...playing(second), zone_id: 'other' };
      await vi.waitFor(() => expect(library.value?.trackHeart).toBe('favorite'));
    } finally {
      scope.stop();
    }
  });

  it('retries temporary unavailability and refreshes while the same track plays', async () => {
    vi.useFakeTimers();
    const now = shallowRef<NowPlaying | null>(playing(first));
    const mock = vi.fn().mockResolvedValueOnce({ ok: false, status: 503 })
      .mockResolvedValueOnce(reply(first))
      .mockResolvedValueOnce(reply(first, { ...details, albumRating: 3, trackHeart: 'favorite' }));
    vi.stubGlobal('fetch', mock);
    const scope = effectScope();
    try {
      const library = scope.run(() => useLibraryContext(() => now.value))!;
      await vi.advanceTimersByTimeAsync(300);
      expect(library.value).toEqual(details);
      await vi.advanceTimersByTimeAsync(30_000);
      expect(library.value).toMatchObject({ albumRating: 3, trackHeart: 'favorite' });

      now.value = null;
      await vi.advanceTimersByTimeAsync(30_000);
      expect(library.value).toBeNull();
      expect(mock).toHaveBeenCalledTimes(3);
    } finally {
      scope.stop();
      vi.useRealTimers();
    }
  });
});
