// @vitest-environment node

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  readRoonLibraryDetails,
  roonLibraryTesting,
  type RoonLibraryTarget,
} from './roonLibrary.js';

const PROFILE_ID = Buffer.from('01020304', 'hex');
const OTHER_PROFILE_ID = Buffer.from('05060708', 'hex');
const ZONE_ID = 'aabbccdd';
const FAKE_STATE_KEY = '__roonLibraryFakeSdk';

interface FakeObject {
  oid: bigint;
  typeName: string;
  fields: Record<string, unknown>;
}

interface FakeState {
  graph: ReturnType<typeof makeGraph>;
  profileId: Buffer;
  instances: Array<{ options: { host: string; serverBrokerId: Buffer; settleMs?: number }; closeCount: number }>;
  albumCalls: string[];
  fullAlbum?: unknown;
}

let fixtureDirectory: string;
let fixturePath: string;

beforeAll(async () => {
  fixtureDirectory = await mkdtemp(path.join(tmpdir(), 'roon-library-'));
  fixturePath = path.join(fixtureDirectory, 'sdk.cjs');
  await writeFile(fixturePath, `
class RoonClient {
  constructor(options) {
    const state = globalThis.${FAKE_STATE_KEY};
    this.options = options;
    this.graph = state.graph;
    this.closeCount = 0;
    state.instances.push(this);
  }
  async connect() {}
  close() { this.closeCount += 1; }
  profile() { return globalThis.${FAKE_STATE_KEY}.profileId; }
  async call(service, method, _params, args) {
    const state = globalThis.${FAKE_STATE_KEY};
    state.albumCalls.push(service + '::' + method + ':' + args.toString());
    return state.fullAlbum === undefined ? { success: false, payload: Buffer.alloc(0) } : { success: true, payload: Buffer.from([1]) };
  }
}
const Arg = { ref: (oid) => 'ref:' + oid };
const buildArgs = (args) => Buffer.from(args.join(','));
module.exports = { RoonClient, Arg, buildArgs };
`);
});

afterAll(async () => {
  delete (globalThis as Record<string, unknown>)[FAKE_STATE_KEY];
  await rm(fixtureDirectory, { recursive: true, force: true });
});

beforeEach(() => {
  roonLibraryTesting.clearDiscCoverCache();
  setFakeState(makeObjects());
});

describe('ProfileData decoders', () => {
  it('decodes complete boolean profile maps and defaults a missing profile to false', () => {
    const body = boolProfileData([
      [OTHER_PROFILE_ID, true],
      [PROFILE_ID, false],
    ]);

    expect(roonLibraryTesting.decodeBoolProfileData(body, PROFILE_ID)).toBe(false);
    expect(roonLibraryTesting.decodeBoolProfileData(body, Buffer.from('ff', 'hex'))).toBe(false);
    expect(roonLibraryTesting.decodeBoolProfileData(Buffer.concat([body, Buffer.from([0])]), PROFILE_ID))
      .toBeUndefined();
  });

  it('decodes nullable integer profile maps without accepting truncated or unknown markers', () => {
    expect(roonLibraryTesting.decodeNullableIntProfileData(
      nullableIntProfileData([[PROFILE_ID, 7]]),
      PROFILE_ID,
    )).toBe(7);
    expect(roonLibraryTesting.decodeNullableIntProfileData(
      nullableIntProfileData([[PROFILE_ID, null]]),
      PROFILE_ID,
    )).toBeNull();
    expect(roonLibraryTesting.decodeNullableIntProfileData(
      Buffer.from([1, 4, ...PROFILE_ID, 2]),
      PROFILE_ID,
    )).toBeUndefined();
    expect(roonLibraryTesting.decodeNullableIntProfileData(
      Buffer.from([1, 4, ...PROFILE_ID, 1]),
      PROFILE_ID,
    )).toBeUndefined();
  });
});

describe('readRoonLibraryDetails quality and disc', () => {
  it('reads the format and source from the playing track', async () => {
    setFakeState(makeObjects({ track: { ContentSource: 256, FileFormat: 'Flac', SampleRate: 96000, BitDepth: 24 } }));

    await expect(readRoonLibraryDetails(fixturePath, target())).resolves.toMatchObject({
      quality: { source: 'qobuz', format: 'Flac', sampleRate: 96000, bitDepth: 24 },
      disc: null,
    });
  });

  it('keeps an unknown source as null and has no quality without any fields', async () => {
    setFakeState(makeObjects({ track: { ContentSource: 4096, FileFormat: 'Dsf', SampleRate: 2822400, BitDepth: 1 } }));
    await expect(readRoonLibraryDetails(fixturePath, target())).resolves.toMatchObject({
      quality: { source: null, format: 'Dsf', sampleRate: 2822400, bitDepth: 1 },
    });

    setFakeState(makeObjects());
    await expect(readRoonLibraryDetails(fixturePath, target())).resolves.toMatchObject({ quality: null });
  });

  it('adds the disc and its own cover for an album of several discs', async () => {
    const state = setFakeState(makeObjects({
      track: { MediaNumber: 3, MediaTitle: 'Sessions and Demos' },
      album: { MediaCount: 4 },
    }));
    state.fullAlbum = fullAlbumWithDiscs([
      { MediaNumber: 1, Title: 'First Mix', Image: { 'Image::Url': 'broker:///image/aaaa.__ROON_IMAGE_SIZE__.jpg' } },
      { MediaNumber: 3, Title: 'Sessions and Demos', Image: { 'Image::Url': 'broker:///image/cccc.__ROON_IMAGE_SIZE__.jpg' } },
    ]);

    await expect(readRoonLibraryDetails(fixturePath, target())).resolves.toMatchObject({
      disc: { number: 3, count: 4, title: 'Sessions and Demos', artworkKey: null },
      discImageKey: 'cccc',
    });
    expect(state.albumCalls).toEqual(['Library::GetAlbum:ref:6']);
  });

  it('takes the disc title from the album when the track has none, and tolerates a disc without a cover', async () => {
    const state = setFakeState(makeObjects({ track: { MediaNumber: 2 }, album: { MaxMediaNumber: 2 } }));
    state.fullAlbum = fullAlbumWithDiscs([{ MediaNumber: 2, Title: 'Mono' }]);

    await expect(readRoonLibraryDetails(fixturePath, target())).resolves.toMatchObject({
      disc: { number: 2, count: 2, title: 'Mono' },
      discImageKey: null,
    });
  });

  it('keeps the disc number when the full album cannot be read', async () => {
    setFakeState(makeObjects({ track: { MediaNumber: 2 }, album: { MediaCount: 2 } }));

    await expect(readRoonLibraryDetails(fixturePath, target())).resolves.toMatchObject({
      disc: { number: 2, count: 2, title: null },
      discImageKey: null,
    });
  });

  it('has no disc line for a single-disc album, even when the track has a media title', async () => {
    const state = setFakeState(makeObjects({ track: { MediaNumber: 1, MediaTitle: 'Original Album' }, album: { MediaCount: 1 } }));

    await expect(readRoonLibraryDetails(fixturePath, target())).resolves.toMatchObject({ disc: null });
    expect(state.albumCalls).toEqual([]);
  });

  it('reads each album and disc cover once, then answers from the cache', async () => {
    const state = setFakeState(makeObjects({ track: { MediaNumber: 2 }, album: { MediaCount: 2, AlbumId: 77n } }));
    state.fullAlbum = fullAlbumWithDiscs([
      { MediaNumber: 2, Title: 'Mono', Image: { 'Image::Url': 'broker:///image/bbbb.__ROON_IMAGE_SIZE__.jpg' } },
    ]);

    for (let read = 0; read < 3; read += 1) {
      await expect(readRoonLibraryDetails(fixturePath, target())).resolves.toMatchObject({
        disc: { number: 2, title: 'Mono' },
        discImageKey: 'bbbb',
      });
    }
    expect(state.albumCalls).toHaveLength(1);
  });

  it('waits briefly for an album that arrives after GetAlbum answers', async () => {
    const state = setFakeState(makeObjects({ track: { MediaNumber: 2 }, album: { MediaCount: 2 } }));
    state.fullAlbum = fullAlbumWithDiscs([
      { MediaNumber: 2, Image: { 'Image::Url': 'broker:///image/late.__ROON_IMAGE_SIZE__.jpg' } },
    ]);
    const graph = state.graph;
    state.graph = {
      ...graph,
      decodeReturnValue: () => {
        setTimeout(() => graph.decodeReturnValue(), 30);
        return ref(100n);
      },
    };

    await expect(readRoonLibraryDetails(fixturePath, target())).resolves.toMatchObject({ discImageKey: 'late' });
  });

  it('does not cache an album whose disc list never arrived', async () => {
    const state = setFakeState(makeObjects({ track: { MediaNumber: 2 }, album: { MediaCount: 2, AlbumId: 78n } }));
    state.fullAlbum = fullAlbumWithDiscs([{ MediaNumber: 2, Title: 'Mono' }]);
    const graph = state.graph;
    state.graph = { ...graph, decodeReturnValue: () => ref(999n) };

    await expect(readRoonLibraryDetails(fixturePath, target())).resolves.toMatchObject({ discImageKey: null });
    state.graph = graph;
    await expect(readRoonLibraryDetails(fixturePath, target())).resolves.toMatchObject({ disc: { title: 'Mono' } });
    expect(state.albumCalls).toHaveLength(2);
  });

  it('asks nothing more for a single-disc album', async () => {
    const state = setFakeState(makeObjects({ track: { MediaNumber: 1 }, album: { MediaCount: 1 } }));

    await expect(readRoonLibraryDetails(fixturePath, target())).resolves.toMatchObject({ disc: null });
    expect(state.albumCalls).toEqual([]);
  });
});

describe('readRoonLibraryDetails', () => {
  it.each([false, true])('reads the exact current track and normalizes a personal half-star rating (full objects: %s)', async (fullObjects) => {
    const state = setFakeState(makeObjects({
      fullObjects,
      favorite: boolProfileData([[PROFILE_ID, true]]),
      albumFavorite: boolProfileData([[OTHER_PROFILE_ID, true], [PROFILE_ID, false]]),
      profileRating: nullableIntProfileData([[PROFILE_ID, 7]]),
      albumRating: 8,
    }));

    await expect(readRoonLibraryDetails(fixturePath, target())).resolves.toEqual({
      albumRating: 3.5,
      albumFavorite: false,
      ratingSource: 'profile',
      trackHeart: 'favorite',
      quality: null,
      disc: null,
    });
    expect(state.instances).toHaveLength(1);
    expect(state.instances[0].options.host).toBe('192.0.2.1');
    expect(state.instances[0].options.serverBrokerId.toString('hex'))
      .toBe('67452301ab89efcd0123456789abcdef');
    expect(state.instances[0].closeCount).toBe(1);
  });

  it('reads as soon as the zone arrives instead of waiting a fixed settle time', async () => {
    const state = setFakeState([]);
    const filled = makeGraph(makeObjects());
    let arrived = false;
    state.graph = {
      decodeReturnValue: () => filled.decodeReturnValue(),
      findByType: (typeName) => (arrived ? filled.findByType(typeName) : []),
      getObject: (oid) => (arrived ? filled.getObject(oid) : undefined),
    };
    setTimeout(() => { arrived = true; }, 60);

    const started = Date.now();
    await expect(readRoonLibraryDetails(fixturePath, target())).resolves.toMatchObject({ albumRating: 4 });
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(state.instances[0].options.settleMs).toBe(0);
  });

  it('keeps waiting while a pushed zone stub has no ZoneId yet', async () => {
    const state = setFakeState([]);
    const filled = makeGraph(makeObjects());
    const stub = { oid: 1n, typeName: 'Sooloos.Broker.Api.Zone', fields: {} };
    let arrived = false;
    state.graph = {
      decodeReturnValue: () => filled.decodeReturnValue(),
      findByType: (typeName) => (arrived ? filled.findByType(typeName) : typeName === 'Zone' ? [stub] : []),
      getObject: (oid) => (arrived ? filled.getObject(oid) : undefined),
    };
    setTimeout(() => { arrived = true; }, 60);

    await expect(readRoonLibraryDetails(fixturePath, target())).resolves.toMatchObject({ albumRating: 4 });
  });

  it('falls back to the album rating only when the profile has no rating', async () => {
    setFakeState(makeObjects({
      albumFavorite: boolProfileData([[OTHER_PROFILE_ID, false], [PROFILE_ID, true]]),
      profileRating: nullableIntProfileData([[PROFILE_ID, null]]),
      albumRating: 8,
    }));

    await expect(readRoonLibraryDetails(fixturePath, target())).resolves.toEqual({
      albumRating: 4,
      albumFavorite: true,
      ratingSource: 'album',
      trackHeart: 'none',
      quality: null,
      disc: null,
    });
  });

  it('reads the current profile on each call even when the playback target is unchanged', async () => {
    const sameTrack = target();
    const profileFields = {
      albumFavorite: boolProfileData([[PROFILE_ID, true], [OTHER_PROFILE_ID, false]]),
      favorite: boolProfileData([[PROFILE_ID, true], [OTHER_PROFILE_ID, false]]),
      banned: boolProfileData([[OTHER_PROFILE_ID, true]]),
      profileRating: nullableIntProfileData([[PROFILE_ID, 9], [OTHER_PROFILE_ID, 5]]),
    };
    setFakeState(makeObjects(profileFields));
    await expect(readRoonLibraryDetails(fixturePath, sameTrack)).resolves.toMatchObject({
      albumFavorite: true, albumRating: 4.5, ratingSource: 'profile', trackHeart: 'favorite',
    });

    const second = setFakeState(makeObjects({ ...profileFields, transportProfileId: OTHER_PROFILE_ID }));
    second.profileId = OTHER_PROFILE_ID;
    await expect(readRoonLibraryDetails(fixturePath, sameTrack)).resolves.toMatchObject({
      albumFavorite: false, albumRating: 2.5, ratingSource: 'profile', trackHeart: 'banned',
    });
  });

  it('preserves a zero rating as unrated and does not replace it with metadata', async () => {
    setFakeState(makeObjects({
      profileRating: nullableIntProfileData([[PROFILE_ID, 0]]),
      albumRating: 10,
    }));

    await expect(readRoonLibraryDetails(fixturePath, target())).resolves.toMatchObject({
      albumRating: 0,
      ratingSource: 'profile',
    });
  });

  it('fails closed when current-track identity or profile identity does not match', async () => {
    const cases: Array<[string, Parameters<typeof makeObjects>[0], Partial<RoonLibraryTarget>]> = [
      ['zone', { zoneId: 'deadbeef' }, {}],
      ['now-playing marker', { nowPlayingCurrent: false }, {}],
      ['current transport track', { transportTrackCurrent: false }, {}],
      ['profile', { transportProfileId: OTHER_PROFILE_ID }, {}],
      ['title', { trackTitle: 'A different track' }, {}],
      ['album', { albumTitle: 'A different album' }, {}],
      ['queue item', { transportItemId: 99n }, {}],
    ];

    for (const [, objectOptions, targetOptions] of cases) {
      setFakeState(makeObjects(objectOptions));
      await expect(readRoonLibraryDetails(fixturePath, target(targetOptions))).resolves.toBeNull();
    }
  });

  it('returns unknown fields independently when private data is incomplete or malformed', async () => {
    setFakeState(makeObjects({
      albumFavorite: true,
      favorite: Buffer.from([1, 4, ...PROFILE_ID, 2]),
      profileRating: Buffer.from([1, 4, ...PROFILE_ID, 2]),
      albumRating: 8,
    }));

    await expect(readRoonLibraryDetails(fixturePath, target())).resolves.toMatchObject({
      albumRating: null,
      albumFavorite: true,
      ratingSource: null,
      trackHeart: null,
    });
  });

  it.each([undefined, Buffer.from([1, 4, ...PROFILE_ID, 2])])(
    'keeps known track status and rating when album favorite data is %s',
    async (albumFavorite) => {
      setFakeState(makeObjects({ albumFavorite, favorite: true, banned: false }));

      await expect(readRoonLibraryDetails(fixturePath, target())).resolves.toMatchObject({
        albumFavorite: null,
        albumRating: 4,
        ratingSource: 'album',
        trackHeart: 'favorite',
      });
    },
  );

  it('preserves a scalar false album favorite alongside a banned track', async () => {
    setFakeState(makeObjects({ albumFavorite: false, banned: true }));

    await expect(readRoonLibraryDetails(fixturePath, target())).resolves.toMatchObject({
      albumFavorite: false,
      trackHeart: 'banned',
    });
  });

  it('ignores an optional queue identity when the internal item does not expose a meaningful id', async () => {
    setFakeState(makeObjects({ transportItemId: undefined }));

    await expect(readRoonLibraryDetails(fixturePath, target())).resolves.toMatchObject({
      albumRating: 4,
      ratingSource: 'album',
    });
  });
});

function setFakeState(objects: FakeObject[]): FakeState {
  const state: FakeState = {
    graph: makeGraph(objects),
    profileId: PROFILE_ID,
    instances: [],
    albumCalls: [],
  };
  (globalThis as Record<string, unknown>)[FAKE_STATE_KEY] = state;
  return state;
}

function makeGraph(objects: FakeObject[]) {
  const byId = new Map(objects.map((object) => [object.oid.toString(), object]));
  return {
    decodeReturnValue(): unknown {
      const full = (globalThis as unknown as Record<string, FakeState | undefined>)[FAKE_STATE_KEY]?.fullAlbum as FakeObject[] | undefined;
      if (!full) return undefined;
      for (const object of full) byId.set(object.oid.toString(), object);
      return ref(full[0].oid);
    },
    findByType(typeName: string): FakeObject[] {
      return objects.filter((object) => object.typeName === typeName || object.typeName.endsWith(`.${typeName}`));
    },
    getObject(oid: bigint | number): FakeObject | undefined {
      return byId.get(oid.toString());
    },
  };
}

function makeObjects(options: {
  zoneId?: string;
  nowPlayingCurrent?: boolean;
  transportTrackCurrent?: boolean;
  transportProfileId?: Buffer;
  transportItemId?: bigint;
  trackTitle?: string;
  albumTitle?: string;
  favorite?: Buffer | boolean;
  banned?: Buffer | boolean;
  albumFavorite?: Buffer | boolean;
  profileRating?: Buffer;
  albumRating?: number | null;
  fullObjects?: boolean;
  track?: Record<string, unknown>;
  album?: Record<string, unknown>;
} = {}): FakeObject[] {
  const zoneId = options.zoneId ?? ZONE_ID;
  const transportItemId = Object.hasOwn(options, 'transportItemId') ? options.transportItemId : 42n;
  return [
    object(1n, 'Sooloos.Broker.Api.Zone', {
      ZoneId: Buffer.from(zoneId, 'hex'),
      NowPlaying: ref(2n),
    }),
    object(2n, 'Sooloos.Broker.Api.TransportItem', {
      IsCurrent: options.nowPlayingCurrent ?? true,
      Tracks: ref(3n),
      TransportItemId: transportItemId,
    }),
    {
      oid: 3n,
      typeName: 'Sooloos.Broker.Api.DataList<Sooloos.Broker.Api.TransportTrack>',
      fields: { $count: 1, $items: [ref(4n)] },
    },
    object(4n, 'Sooloos.Broker.Api.TransportTrack', {
      IsCurrent: options.transportTrackCurrent ?? true,
      ProfileId: options.transportProfileId ?? PROFILE_ID,
      Track: ref(5n),
    }),
    object(5n, options.fullObjects ? 'Sooloos.Broker.Api.Track' : 'Sooloos.Broker.Api.TrackLite', {
      Title: options.trackTitle ?? 'Current Track',
      Album: ref(6n),
      IsFavorite: options.favorite ?? boolProfileData([]),
      IsBanned: options.banned ?? boolProfileData([]),
      ...options.track,
    }),
    object(6n, options.fullObjects ? 'Sooloos.Broker.Api.Album' : 'Sooloos.Broker.Api.AlbumLite', {
      Title: options.albumTitle ?? 'Current Album',
      IsFavorite: options.albumFavorite,
      ProfileRating: options.profileRating ?? nullableIntProfileData([]),
      Rating: Object.hasOwn(options, 'albumRating') ? options.albumRating : 8,
      ...options.album,
    }),
  ];
}

/** A decoded Library::GetAlbum result: the album with its inline disc entries. */
function fullAlbumWithDiscs(discs: Array<{ MediaNumber: number; Title?: string; Image?: Record<string, unknown> }>): FakeObject[] {
  return [
    object(100n, 'Sooloos.Broker.Api.Album', { Discs: ref(101n) }),
    {
      oid: 101n,
      typeName: 'Sooloos.Broker.Api.DataList<Sooloos.Broker.Api.Disc>',
      fields: {
        $count: discs.length,
        $items: discs.map((disc) => ({
          $type: 'Sooloos.Broker.Api.Disc',
          'int Sooloos.Broker.Api.Disc::MediaNumber': disc.MediaNumber,
          ...(disc.Title ? { 'string Sooloos.Broker.Api.Disc::Title': disc.Title } : {}),
          ...(disc.Image ? { 'Sooloos.Broker.Api.Image Sooloos.Broker.Api.Disc::Image': { $type: 'Sooloos.Broker.Api.Image', ...disc.Image } } : {}),
        })),
      },
    },
  ];
}

function object(oid: bigint, typeName: string, fields: Record<string, unknown>): FakeObject {
  return {
    oid,
    typeName,
    fields: Object.fromEntries(
      Object.entries(fields).map(([name, value]) => [`${typeName}::${name}`, value]),
    ),
  };
}

function ref(oid: bigint): { $ref: bigint } {
  return { $ref: oid };
}

function target(overrides: Partial<RoonLibraryTarget> = {}): RoonLibraryTarget {
  return {
    host: '192.0.2.1',
    coreId: '01234567-89ab-cdef-0123-456789abcdef',
    connectionGeneration: 1,
    zoneId: ZONE_ID,
    queueItemId: 42,
    track: {
      title: 'Current Track',
      artist: 'Current Artist',
      album: 'Current Album',
      duration_seconds: 180,
      artwork_key: null,
    },
    ...overrides,
  };
}

function integer(value: number): Buffer {
  if (!Number.isInteger(value) || value < 0) throw new Error('test values must be non-negative integers');
  const bytes = [value & 0x7f];
  for (let remaining = value >>> 7; remaining > 0; remaining >>>= 7) {
    bytes.unshift((remaining & 0x7f) | 0x80);
  }
  return Buffer.from(bytes);
}

function profileData<T>(
  entries: Array<[Buffer, T]>,
  encode: (value: T) => Buffer,
): Buffer {
  return Buffer.concat([
    integer(entries.length),
    ...entries.flatMap(([profileId, value]) => [integer(profileId.length), profileId, encode(value)]),
  ]);
}

function boolProfileData(entries: Array<[Buffer, boolean]>): Buffer {
  return profileData(entries, (value) => Buffer.from([value ? 1 : 0]));
}

function nullableIntProfileData(entries: Array<[Buffer, number | null]>): Buffer {
  return profileData(entries, (value) => value === null
    ? Buffer.from([0])
    : Buffer.concat([Buffer.from([1]), integer(value)]));
}
