import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { AudioQuality, AudioSource, DiscInfo, LibraryDetails, Track } from '@roon-screen-cover/shared';

const SESSION_TIMEOUT_MS = 12_000;
// The Core pushes the graph as the session opens, so wait only until the zone
// has arrived rather than the SDK's fixed two-second settle time.
const GRAPH_WAIT_MS = 2_000;
const GRAPH_POLL_MS = 20;
const ALBUM_READ_TIMEOUT_MS = 3_000;
// GetAlbum can answer before the album object and its disc list arrive in the graph.
const ALBUM_GRAPH_WAIT_MS = 500;
// Disc covers rarely change, so one GetAlbum per album and disc is enough.
const DISC_COVER_CACHE_SIZE = 64;
const DISC_COVER_CACHE_MS = 60 * 60_000;
// Track::ContentSource (MediaSource) values. Library, Qobuz and streaming were seen on a
// live Core; TIDAL (128) comes from the MediaSource enum and has not been seen live.
const CONTENT_SOURCES: Record<number, AudioSource> = { 1: 'library', 128: 'tidal', 256: 'qobuz', 512: 'streaming' };
const UUID_PATTERN = /^(?:[0-9a-f]{32}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

export interface RoonLibraryTarget {
  host: string;
  coreId: string;
  connectionGeneration: number;
  zoneId: string;
  track: Track;
  queueItemId?: number;
  /** The Core's HTTP port, which also serves internal image keys. */
  port?: number;
}

interface ObjectReference {
  $ref: bigint | number;
}

interface RoonObject {
  oid?: bigint;
  typeName?: string;
  fields?: Record<string, unknown>;
}

interface ObjectGraph {
  findByType(typeName: string): RoonObject[];
  getObject(oid: bigint | number): RoonObject | undefined;
  decodeReturnValue?(payload: Uint8Array): unknown;
}

interface CallResult {
  success: boolean;
  payload: Buffer | Uint8Array;
}

interface InternalRoonClient {
  graph: ObjectGraph;
  connect(): Promise<void>;
  close(): void;
  profile(): Buffer;
  call?(
    service: string,
    method: string,
    params: Array<{ type: string; name: string }>,
    args: Buffer,
  ): Promise<CallResult>;
}

/** The parts of the SDK used here; argument builders are optional. */
interface InternalRoonSdk {
  RoonClient: InternalRoonClientConstructor;
  refArgs?: (oid: bigint) => Buffer;
}

/** Library details plus the disc's internal image key, which never leaves the server. */
export interface RoonLibraryRead extends LibraryDetails {
  discImageKey?: string | null;
}

interface InternalRoonClientConstructor {
  new(options: { host: string; serverBrokerId: Buffer; settleMs?: number }): InternalRoonClient;
}

interface IntegerRead {
  value: number;
  next: number;
}

function readInteger(body: Uint8Array, start: number): IntegerRead | undefined {
  let value = 0;
  let pos = start;
  for (let bytes = 0; bytes < 5; bytes += 1) {
    if (pos >= body.length) return undefined;
    const byte = body[pos++];
    if (bytes === 4 && (body[start] & 0x7f) > 0x0f) return undefined;
    value = (value << 7) | (byte & 0x7f);
    if ((byte & 0x80) === 0) {
      const used = pos - start;
      const unsigned = value >>> 0;
      const minimum = used === 1 ? 0 : 2 ** (7 * (used - 1));
      if (unsigned < minimum) return undefined;
      return { value: value | 0, next: pos };
    }
  }
  return undefined;
}

function decodeProfileData<T>(
  body: Buffer,
  profileId: Buffer,
  readValue: (body: Buffer, position: number) => { value: T; next: number } | undefined,
  missingValue: T,
): T | undefined {
  const countRead = readInteger(body, 0);
  if (!countRead || countRead.value < 0) return undefined;

  let pos = countRead.next;
  // Every entry needs at least a key length and one value byte.
  if (countRead.value > Math.floor((body.length - pos) / 2)) return undefined;
  let matched = false;
  let matchedValue = missingValue;

  for (let index = 0; index < countRead.value; index += 1) {
    const lengthRead = readInteger(body, pos);
    if (!lengthRead || lengthRead.value < 0) return undefined;
    pos = lengthRead.next;
    if (lengthRead.value > body.length - pos - 1) return undefined;

    const key = body.subarray(pos, pos + lengthRead.value);
    pos += lengthRead.value;
    const valueRead = readValue(body, pos);
    if (!valueRead) return undefined;
    pos = valueRead.next;
    if (!matched && key.equals(profileId)) {
      matched = true;
      matchedValue = valueRead.value;
    }
  }

  if (pos !== body.length) return undefined;
  return matched ? matchedValue : missingValue;
}

function decodeBoolProfileData(body: unknown, profileId: Buffer): boolean | undefined {
  if (typeof body === 'boolean') return body;
  if (!Buffer.isBuffer(body)) return undefined;
  return decodeProfileData(
    body,
    profileId,
    (value, position) => {
      const raw = value[position];
      return raw === 0 || raw === 1
        ? { value: raw === 1, next: position + 1 }
        : undefined;
    },
    false,
  );
}

function decodeNullableIntProfileData(
  body: Buffer,
  profileId: Buffer,
): number | null | undefined {
  return decodeProfileData(
    body,
    profileId,
    (value, position) => {
      const present = value[position];
      if (present === 0) return { value: null, next: position + 1 };
      if (present !== 1) return undefined;
      const integer = readInteger(value, position + 1);
      return integer ? { value: integer.value, next: integer.next } : undefined;
    },
    null,
  );
}

function brokerIdFromCoreId(coreId: string): Buffer | undefined {
  if (!UUID_PATTERN.test(coreId)) return undefined;
  const bytes = Buffer.from(coreId.replaceAll('-', ''), 'hex');
  if (bytes.length !== 16) return undefined;
  return Buffer.concat([
    Buffer.from(bytes.subarray(0, 4)).reverse(),
    Buffer.from(bytes.subarray(4, 6)).reverse(),
    Buffer.from(bytes.subarray(6, 8)).reverse(),
    bytes.subarray(8),
  ]);
}

function isReference(value: unknown): value is ObjectReference {
  if (typeof value !== 'object' || value === null || !('$ref' in value)) return false;
  const ref = (value as ObjectReference).$ref;
  return typeof ref === 'bigint' || (typeof ref === 'number' && Number.isSafeInteger(ref));
}

function dereference(graph: ObjectGraph, value: unknown): RoonObject | undefined {
  if (!isReference(value)) return undefined;
  return graph.getObject(value.$ref);
}

function field(object: RoonObject | undefined, suffix: string): unknown {
  if (!object?.fields) return undefined;
  const matches = Object.entries(object.fields).filter(([name]) => name.endsWith(`::${suffix}`));
  return matches.length === 1 ? matches[0][1] : undefined;
}

function hasType(object: RoonObject | undefined, shortName: string): boolean {
  return object?.typeName === shortName || object?.typeName?.endsWith(`.${shortName}`) === true;
}

function collectionItems(graph: ObjectGraph, value: unknown): unknown[] | undefined {
  const collection = dereference(graph, value);
  if (!collection?.fields) return undefined;
  const count = collection.fields.$count;
  const items = collection.fields.$items;
  if (!Number.isSafeInteger(count) || (count as number) < 0 || !Array.isArray(items)) return undefined;
  return count === items.length ? items : undefined;
}

function safeTransportItemId(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isSafeInteger(value) && value >= 0 ? value : undefined;
  if (typeof value !== 'bigint' || value < 0n || value > BigInt(Number.MAX_SAFE_INTEGER)) return undefined;
  return Number(value);
}

function normalizedRating(value: number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  if (!Number.isInteger(value) || value < 0 || value > 10) return null;
  return value / 2;
}

function readDetails(
  client: InternalRoonClient,
  target: RoonLibraryTarget,
): { details: LibraryDetails; album: RoonObject | undefined } | null {
  const { graph } = client;
  const matchingZones = graph.findByType('Zone').filter((zone) => zoneId(zone) === target.zoneId);
  if (matchingZones.length !== 1) return null;

  const nowPlaying = dereference(graph, field(matchingZones[0], 'NowPlaying'));
  if (!hasType(nowPlaying, 'TransportItem') || field(nowPlaying, 'IsCurrent') !== true) return null;

  const expectedQueueItemId = safeTransportItemId(target.queueItemId);
  const observedQueueItemId = safeTransportItemId(field(nowPlaying, 'TransportItemId'));
  if (
    expectedQueueItemId !== undefined &&
    observedQueueItemId !== undefined &&
    expectedQueueItemId !== observedQueueItemId
  ) return null;

  const transportTracks = collectionItems(graph, field(nowPlaying, 'Tracks'));
  if (!transportTracks) return null;
  const currentTracks = transportTracks
    .map((item) => dereference(graph, item))
    .filter((item): item is RoonObject => hasType(item, 'TransportTrack') && field(item, 'IsCurrent') === true);
  if (currentTracks.length !== 1) return null;

  const transportTrack = currentTracks[0];
  const profileId = client.profile();
  const transportProfileId = field(transportTrack, 'ProfileId');
  if (!Buffer.isBuffer(profileId) || !Buffer.isBuffer(transportProfileId) || !transportProfileId.equals(profileId)) {
    return null;
  }

  const track = dereference(graph, field(transportTrack, 'Track'));
  if ((!hasType(track, 'TrackLite') && !hasType(track, 'Track')) || field(track, 'Title') !== target.track.title) return null;
  const album = dereference(graph, field(track, 'Album'));
  if ((!hasType(album, 'AlbumLite') && !hasType(album, 'Album')) || field(album, 'Title') !== target.track.album) return null;

  const albumFavorite = decodeBoolProfileData(field(album, 'IsFavorite'), profileId) ?? null;
  const favorite = decodeBoolProfileData(field(track, 'IsFavorite'), profileId);
  const banned = decodeBoolProfileData(field(track, 'IsBanned'), profileId);
  const trackHeart = favorite === undefined || banned === undefined
    ? null
    : banned
      ? 'banned'
      : favorite
        ? 'favorite'
        : 'none';

  const profileRatingData = field(album, 'ProfileRating');
  const profileRating = Buffer.isBuffer(profileRatingData)
    ? decodeNullableIntProfileData(profileRatingData, profileId)
    : undefined;
  let albumRating: number | null = null;
  let ratingSource: LibraryDetails['ratingSource'] = null;
  if (profileRating !== undefined && profileRating !== null) {
    albumRating = normalizedRating(profileRating);
    if (albumRating !== null) ratingSource = 'profile';
  } else if (profileRating === null) {
    const rawAlbumRating = field(album, 'Rating');
    albumRating = normalizedRating(typeof rawAlbumRating === 'number' ? rawAlbumRating : undefined);
    if (albumRating !== null) ratingSource = 'album';
  }

  return {
    details: {
      albumFavorite,
      albumRating,
      ratingSource,
      trackHeart,
      quality: readQuality(track),
      disc: readDisc(track, album),
    },
    album,
  };
}

function positiveInteger(value: unknown): number | null {
  if (typeof value === 'bigint') value = Number(value);
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : null;
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function readQuality(track: RoonObject | undefined): AudioQuality | null {
  const rawSource = positiveInteger(field(track, 'ContentSource'));
  const quality: AudioQuality = {
    source: rawSource === null ? null : CONTENT_SOURCES[rawSource] ?? null,
    format: text(field(track, 'FileFormat')),
    sampleRate: positiveInteger(field(track, 'SampleRate')),
    bitDepth: positiveInteger(field(track, 'BitDepth')),
  };
  return Object.values(quality).some((value) => value !== null) ? quality : null;
}

function readDisc(track: RoonObject | undefined, album: RoonObject | undefined): DiscInfo | null {
  const number = positiveInteger(field(track, 'MediaNumber'));
  const count = positiveInteger(field(album, 'MediaCount')) ?? positiveInteger(field(album, 'MaxMediaNumber'));
  const title = text(field(track, 'MediaTitle'));
  // Single-disc albums get no disc line, even when the track carries a media title.
  if (number === null || count === 1 || !((count !== null && count > 1) || number > 1 || title)) return null;
  return { number, count, title, artworkKey: null };
}

interface DiscCover {
  imageKey: string | null;
  title: string | null;
}

const discCoverCache = new Map<string, { cover: DiscCover; expires: number }>();

function cachedDiscCover(key: string): DiscCover | undefined {
  const entry = discCoverCache.get(key);
  if (!entry) return undefined;
  if (entry.expires <= Date.now()) {
    discCoverCache.delete(key);
    return undefined;
  }
  return entry.cover;
}

function cacheDiscCover(key: string, cover: DiscCover): void {
  discCoverCache.delete(key);
  discCoverCache.set(key, { cover, expires: Date.now() + DISC_COVER_CACHE_MS });
  while (discCoverCache.size > DISC_COVER_CACHE_SIZE) {
    discCoverCache.delete(discCoverCache.keys().next().value as string);
  }
}

/** The album's discs, polling briefly when GetAlbum answers before the graph has them. */
async function readAlbumDiscs(graph: ObjectGraph, returned: unknown): Promise<unknown[] | undefined> {
  const deadline = Date.now() + ALBUM_GRAPH_WAIT_MS;
  for (;;) {
    const discs = collectionItems(graph, field(dereference(graph, returned), 'Discs'));
    if (discs || Date.now() >= deadline) return discs;
    await new Promise((resolve) => setTimeout(resolve, GRAPH_POLL_MS));
  }
}

/** Roon's per-disc covers come only with the full album (Library::GetAlbum). */
async function readDiscCover(
  sdk: InternalRoonSdk,
  client: InternalRoonClient,
  target: RoonLibraryTarget,
  album: RoonObject | undefined,
  disc: DiscInfo,
): Promise<DiscCover> {
  const none: DiscCover = { imageKey: null, title: null };
  if (!sdk.refArgs || !client.call || !client.graph.decodeReturnValue || album?.oid === undefined) return none;
  const albumId = field(album, 'AlbumId');
  const cacheKey = typeof albumId === 'bigint' || typeof albumId === 'number'
    ? JSON.stringify([target.coreId, String(albumId), disc.number])
    : undefined;
  const cached = cacheKey ? cachedDiscCover(cacheKey) : undefined;
  if (cached) return cached;

  let timer: NodeJS.Timeout | undefined;
  try {
    const result = await Promise.race([
      client.call(
        'Library',
        'GetAlbum',
        [{ type: 'AlbumBase', name: 'album' }, { type: 'ResultCallback<Album>', name: 'cb_result' }],
        sdk.refArgs(album.oid),
      ),
      new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), ALBUM_READ_TIMEOUT_MS); }),
    ]);
    if (!result?.success || !result.payload.length) return none;
    const returned = client.graph.decodeReturnValue(Uint8Array.from(result.payload));
    const discs = await readAlbumDiscs(client.graph, returned);
    // Without the disc list nothing is known yet: don't cache, so the next read tries again.
    if (!discs) return none;
    let cover = none;
    for (const item of discs) {
      const entry = inlineOrReference(client.graph, item);
      if (positiveInteger(field(entry, 'MediaNumber')) !== disc.number) continue;
      const url = field(inlineOrReference(client.graph, field(entry, 'Image')), 'Url');
      const match = typeof url === 'string' ? /^broker:\/\/\/image\/([A-Za-z0-9_-]+)\./.exec(url) : null;
      cover = { imageKey: match?.[1] ?? null, title: text(field(entry, 'Title')) };
      break;
    }
    if (cacheKey) cacheDiscCover(cacheKey, cover);
    return cover;
  } catch {
    return none;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Disc entries are inline structs; images may be either. */
function inlineOrReference(graph: ObjectGraph, value: unknown): RoonObject | undefined {
  if (isReference(value)) return graph.getObject(value.$ref);
  if (typeof value !== 'object' || value === null || Buffer.isBuffer(value)) return undefined;
  return { fields: value as Record<string, unknown> };
}

function zoneId(zone: RoonObject): string | undefined {
  const id = field(zone, 'ZoneId');
  return Buffer.isBuffer(id) ? id.toString('hex') : undefined;
}

/** True once the target zone's now-playing item can be read, or cannot match at all. */
function graphHasZone(graph: ObjectGraph, targetZoneId: string): boolean {
  const zones = graph.findByType('Zone');
  if (zones.length === 0) return false;
  const zone = zones.find((candidate) => zoneId(candidate) === targetZoneId);
  // A zone pushed as a stub has no ZoneId yet and may still turn out to be the target.
  if (!zone) return zones.every((candidate) => zoneId(candidate) !== undefined);
  const nowPlaying = field(zone, 'NowPlaying');
  if (!isReference(nowPlaying)) return true;
  const item = dereference(graph, nowPlaying);
  return item !== undefined && collectionItems(graph, field(item, 'Tracks')) !== undefined;
}

async function waitForZone(graph: ObjectGraph, targetZoneId: string): Promise<void> {
  const deadline = Date.now() + GRAPH_WAIT_MS;
  while (!graphHasZone(graph, targetZoneId) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, GRAPH_POLL_MS));
  }
}

async function loadSdk(sdkPath: string): Promise<InternalRoonSdk | undefined> {
  if (!path.isAbsolute(sdkPath) || !/\.(?:c?js)$/i.test(sdkPath)) return undefined;
  const imported = await import(pathToFileURL(sdkPath).href);
  const defaultExport = imported.default as Record<string, unknown> | undefined;
  const pick = (name: string): unknown => imported[name] ?? defaultExport?.[name];
  const constructor = pick('RoonClient');
  if (typeof constructor !== 'function') return undefined;
  const Arg = pick('Arg') as { ref?: (oid: bigint) => unknown } | undefined;
  const buildArgs = pick('buildArgs');
  return {
    RoonClient: constructor as InternalRoonClientConstructor,
    refArgs: typeof Arg?.ref === 'function' && typeof buildArgs === 'function'
      ? (oid) => (buildArgs as (args: unknown[]) => Buffer)([Arg.ref!(oid)])
      : undefined,
  };
}

export async function readRoonLibraryDetails(
  sdkPath: string,
  target: RoonLibraryTarget,
): Promise<RoonLibraryRead | null> {
  let client: InternalRoonClient | undefined;
  let timeout: NodeJS.Timeout | undefined;
  try {
    const serverBrokerId = brokerIdFromCoreId(target.coreId);
    if (!serverBrokerId || !target.host || !target.zoneId) return null;
    const sdk = await loadSdk(sdkPath);
    if (!sdk) return null;

    client = new sdk.RoonClient({ host: target.host, serverBrokerId, settleMs: 0 });
    const session = client;
    const timedOut = Symbol('timed-out');
    const result = await Promise.race([
      session.connect().then(() => waitForZone(session.graph, target.zoneId)).then(() => null),
      new Promise<typeof timedOut>((resolve) => {
        timeout = setTimeout(() => {
          try { client?.close(); } catch { /* fail closed */ }
          resolve(timedOut);
        }, SESSION_TIMEOUT_MS);
      }),
    ]);
    if (result === timedOut) return null;
    const read = readDetails(client, target);
    if (!read) return null;
    const { details, album } = read;
    if (!details.disc) return details;
    const cover = await readDiscCover(sdk, client, target, album, details.disc);
    return {
      ...details,
      disc: { ...details.disc, title: details.disc.title ?? cover.title },
      discImageKey: cover.imageKey,
    };
  } catch {
    return null;
  } finally {
    if (timeout) clearTimeout(timeout);
    try { client?.close(); } catch { /* fail closed */ }
  }
}

/** Internal protocol parsers exposed only for focused regression tests. */
export const roonLibraryTesting = {
  brokerIdFromCoreId,
  decodeBoolProfileData,
  decodeNullableIntProfileData,
  clearDiscCoverCache: () => discCoverCache.clear(),
};
