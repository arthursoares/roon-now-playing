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
}
module.exports = { RoonClient };
`);
});

afterAll(async () => {
  delete (globalThis as Record<string, unknown>)[FAKE_STATE_KEY];
  await rm(fixtureDirectory, { recursive: true, force: true });
});

beforeEach(() => {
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
      findByType: (typeName) => (arrived ? filled.findByType(typeName) : []),
      getObject: (oid) => (arrived ? filled.getObject(oid) : undefined),
    };
    setTimeout(() => { arrived = true; }, 60);

    const started = Date.now();
    await expect(readRoonLibraryDetails(fixturePath, target())).resolves.toMatchObject({ albumRating: 4 });
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(state.instances[0].options.settleMs).toBe(0);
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
    await expect(readRoonLibraryDetails(fixturePath, sameTrack)).resolves.toEqual({
      albumFavorite: true, albumRating: 4.5, ratingSource: 'profile', trackHeart: 'favorite',
    });

    const second = setFakeState(makeObjects({ ...profileFields, transportProfileId: OTHER_PROFILE_ID }));
    second.profileId = OTHER_PROFILE_ID;
    await expect(readRoonLibraryDetails(fixturePath, sameTrack)).resolves.toEqual({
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

    await expect(readRoonLibraryDetails(fixturePath, target())).resolves.toEqual({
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

      await expect(readRoonLibraryDetails(fixturePath, target())).resolves.toEqual({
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
  };
  (globalThis as Record<string, unknown>)[FAKE_STATE_KEY] = state;
  return state;
}

function makeGraph(objects: FakeObject[]) {
  const byId = new Map(objects.map((object) => [object.oid.toString(), object]));
  return {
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
    }),
    object(6n, options.fullObjects ? 'Sooloos.Broker.Api.Album' : 'Sooloos.Broker.Api.AlbumLite', {
      Title: options.albumTitle ?? 'Current Album',
      IsFavorite: options.albumFavorite,
      ProfileRating: options.profileRating ?? nullableIntProfileData([]),
      Rating: Object.hasOwn(options, 'albumRating') ? options.albumRating : 8,
    }),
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
