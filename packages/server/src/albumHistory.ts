import fs from 'node:fs';
import path from 'node:path';
import { ALBUM_HISTORY_LIMIT, getAlbumId, type NowPlaying, type RecentAlbum } from '@roon-screen-cover/shared';
import { logger } from './logger.js';

export class AlbumHistoryStore {
  private readonly albums = new Map<string, RecentAlbum[]>();

  constructor(private readonly filePath = path.join(process.env.DATA_DIR || './config', 'album-history.json')) {
    this.load();
  }

  get(zoneId: string): RecentAlbum[] {
    return (this.albums.get(zoneId) ?? []).map((album) => ({ ...album }));
  }

  record(nowPlaying: NowPlaying, now = Date.now()): boolean {
    const track = nowPlaying.track;
    if (nowPlaying.state !== 'playing' || !track || typeof nowPlaying.zone_id !== 'string' || !nowPlaying.zone_id ||
      typeof track.artist !== 'string' || typeof track.album !== 'string') return false;

    const artist = track.artist.trim();
    const album = track.album.trim();
    if (!artist || !album || album.toLowerCase() === 'unknown album') return false;

    const id = getAlbumId(artist, album);
    const incomingKey = typeof track.artwork_key === 'string' && track.artwork_key.trim() ? track.artwork_key : null;
    const history = this.albums.get(nowPlaying.zone_id) ?? [];

    // One entry per album: the same artist+album, or the same cover with the same title (compilations vary the
    // artist per track). A cover alone is not enough: generic placeholders are shared by unrelated albums.
    const matches = history.filter((entry) => entry.id === id || sharesCover(entry, album, incomingKey));
    const primary = matches.find((entry) => entry.id === id) ?? matches[0];
    const artworkKey = incomingKey ?? matches.find((entry) => entry.artwork_key)?.artwork_key ?? null;

    // Repeated tracks/seek updates from the same album must not churn disk or reorder the wall.
    if (matches.length === 1 && history[0] === primary && primary.artwork_key === artworkKey) return false;

    // A cover-only match keeps the album's established identity so varying track artists don't rename it.
    const entry: RecentAlbum = !primary || primary.id === id
      ? { id, artist, album, artwork_key: artworkKey, last_played_at: now }
      : { ...primary, artwork_key: artworkKey, last_played_at: now };
    this.albums.set(nowPlaying.zone_id, [
      entry,
      ...history.filter((candidate) => !matches.includes(candidate)),
    ].slice(0, ALBUM_HISTORY_LIMIT));
    this.save();
    return true;
  }

  private load(): void {
    try {
      if (!fs.existsSync(this.filePath)) return;
      const stored: unknown = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
      if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return;

      for (const [zoneId, entries] of Object.entries(stored)) {
        if (!Array.isArray(entries)) continue;
        const history: RecentAlbum[] = [];
        for (const stored of entries) {
          if (!isRecentAlbum(stored)) continue;
          // Normalize legacy fields the same way record() does.
          const artist = stored.artist.trim();
          const album = stored.album.trim();
          if (album.toLowerCase() === 'unknown album') continue;
          const id = getAlbumId(artist, album);
          const entry = { ...stored, id, artist, album, artwork_key: stored.artwork_key?.trim() ? stored.artwork_key : null };
          // Older files may hold one album several times (e.g. a compilation per track artist).
          // Entries are newest first, so the first one seen wins for each title and cover.
          const sameId = history.find((kept) => kept.id === id);
          const sameKey = history.find((kept) => sharesCover(kept, album, entry.artwork_key));
          if (!sameId && !sameKey) {
            history.push(entry);
            if (history.length === ALBUM_HISTORY_LIMIT) break;
          } else if (sameId && !sameId.artwork_key && entry.artwork_key) {
            if (!sameKey) {
              sameId.artwork_key = entry.artwork_key;
            } else if (history.indexOf(sameKey) > history.indexOf(sameId)) {
              // The older entry sharing this cover is the same album: fold it into the newer one.
              history.splice(history.indexOf(sameKey), 1);
              sameId.artwork_key = entry.artwork_key;
            } else {
              history.splice(history.indexOf(sameId), 1);
            }
          }
        }
        this.albums.set(zoneId, history);
      }
    } catch (error) {
      logger.warn(`Failed to load album history: ${error}`);
    }
  }

  private save(): void {
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      const temporary = `${this.filePath}.tmp`;
      fs.writeFileSync(temporary, JSON.stringify(Object.fromEntries(this.albums), null, 2));
      fs.renameSync(temporary, this.filePath);
    } catch (error) {
      logger.warn(`Failed to save album history: ${error}`);
    }
  }
}

function sharesCover(entry: RecentAlbum, album: string, artworkKey: string | null): boolean {
  return artworkKey !== null && entry.artwork_key === artworkKey &&
    entry.album.trim().toLowerCase() === album.trim().toLowerCase();
}

function isRecentAlbum(value: unknown): value is RecentAlbum {
  if (!value || typeof value !== 'object') return false;
  const entry = value as Partial<RecentAlbum>;
  return typeof entry.artist === 'string' && entry.artist.trim().length > 0 &&
    typeof entry.album === 'string' && entry.album.trim().length > 0 &&
    (entry.artwork_key === null || typeof entry.artwork_key === 'string') &&
    typeof entry.last_played_at === 'number' && Number.isFinite(entry.last_played_at);
}
