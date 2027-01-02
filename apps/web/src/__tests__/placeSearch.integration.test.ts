// @vitest-environment node
import { createHash, randomUUID } from 'node:crypto';
import { mongo } from 'mongoose';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { searchPlaces } from '@/lib/places/searchService';
import { prepareSearch } from '@/lib/places/placeSearch';
import { searchLocations } from '@/actions/placeSearch.actions';

const state = vi.hoisted(() => ({ db: null as unknown as mongo.Db, user: 'user', provider: '' }));
vi.mock('@/lib/auth', () => ({
  getSession: async () => (state.user ? { userId: state.user } : null),
}));
vi.mock('@/lib/mongodb', () => ({ dbConnect: async () => ({ connection: { db: state.db } }) }));
vi.mock('@/lib/env', () => ({ getEnv: () => ({ NOMINATIM_SEARCH_URL: state.provider }) }));
const uri = process.env.MONGODB_MEMBER_TEST_URI;
const allowed = process.env.MONGODB_MEMBER_TEST_ALLOW_WRITES === '1';
const query = { query: '四川飯店', locale: 'zh' } as const;
const poi = {
  osm_type: 'way',
  osm_id: 3,
  name: '四川飯店',
  type: 'restaurant',
  category: 'amenity',
  display_name: '四川飯店, 成都市, 四川省',
  lat: '30.56',
  lon: '104.02',
  address: { city: '成都市', country_code: 'cn' },
};

describe.skipIf(!uri || !allowed)('shared place search on isolated Mongo', () => {
  let client: mongo.MongoClient;
  let owned = false;
  const collection = () => state.db.collection<{ _id: string; expiresAt: Date }>('placesearches');
  const migration = async () => import('../../migrations/20270101195000-place-search-expiry.js');
  beforeAll(async () => {
    client = await mongo.MongoClient.connect(uri!);
    state.db = client.db('tb_search_' + randomUUID().replaceAll('-', ''));
    expect((await state.db.admin().command({ hello: 1 })).setName).toBeTruthy();
    expect(await state.db.listCollections().toArray()).toHaveLength(0);
    await state.db.createCollection('verification_owner');
    owned = true;
  });
  afterAll(async () => {
    try {
      if (owned) await state.db.dropDatabase();
    } finally {
      await client?.close();
    }
  });
  beforeEach(async () => {
    state.user = 'actor1';
    state.provider = '';
    await (await migration()).up(state.db);
    await collection().deleteMany({});
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json([poi]))
    );
  });
  afterEach(() => vi.unstubAllGlobals());
  it('finds exact airport names and codes without a provider or an invented OSM ID', async () => {
    for (const [query, city, code, countryCode] of [
      ['HKG', undefined, 'HKG', 'HK'],
      ['香港機場', '香港', 'HKG', 'HK'],
      ['香港国际机场', 'Hong Kong', 'HKG', 'HK'],
      ['Hong Kong International Airport (HKG)', undefined, 'HKG', 'HK'],
      ['HKG 香港', undefined, 'HKG', 'HK'],
      ['機場', '香港', 'HKG', 'HK'],
      ['Airport', 'Hong Kong', 'HKG', 'HK'],
      ['香港国際空港', '香港', 'HKG', 'HK'],
      ['關西機場', '大阪', 'KIX', 'JP'],
      ['ITM', 'Osaka', 'ITM', 'JP'],
      ['桃園國際機場', '桃園', 'TPE', 'TW'],
      ['BKK', undefined, 'BKK', 'TH'],
      ['NGO', undefined, 'NGO', 'JP'],
      ['CTU', undefined, 'CTU', 'CN'],
    ]) {
      const result = await searchLocations({ query, city, locale: 'zh' });
      expect(result, query).toMatchObject({
        success: true,
        data: {
          source: 'airports',
          places: [
            {
              display_name: expect.stringContaining(code!),
              place: { id: 'iata:' + code, type: 'airport', countryCode },
            },
          ],
        },
      });
      if (result.success) expect(result.data.places[0]).not.toHaveProperty('picker');
    }
    expect(await searchLocations({ query: 'HKG', city: '深圳' })).toMatchObject({
      success: true,
      data: { places: [], city: '深圳' },
    });
    expect(await searchLocations({ query: '香港機場', catalogue: true })).toMatchObject({
      success: true,
      data: { places: [] },
    });
    expect(fetch).not.toHaveBeenCalled();
    expect(await collection().findOne({ _id: 'provider' })).toBeNull();
  });

  it('keeps the per-user search limit for airport directory requests', async () => {
    const search = () => searchLocations({ query: 'HKG' });
    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now());
    try {
      for (let i = 0; i < 15; i++) expect(await search()).toMatchObject({ success: true });
      expect(await search()).toMatchObject({ success: false, code: 'RATE_LIMITED' });
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      now.mockRestore();
    }
  });

  it('enforces one global lease for concurrent workers and shares successful cached results', async () => {
    const results = await Promise.all(
      [1, 2, 3].map((n) =>
        searchPlaces(state.db, 'actor' + n, { ...query, query: query.query + n })
      )
    );
    expect(results.filter((r) => 'error' in r && r.error === 'RATE_LIMITED')).toHaveLength(2);
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, options] = vi.mocked(fetch).mock.calls[0];
    expect(options).toMatchObject({
      cache: 'no-store',
      redirect: 'error',
      headers: { 'User-Agent': expect.stringContaining('TravelBudget') },
    });
    const sent = new URL(String(url));
    expect(sent.origin).toBe('https://nominatim.openstreetmap.org');
    expect(sent.searchParams.has('tripId')).toBe(false);
    const cached = await searchLocations({ query: sent.searchParams.get('q') });
    expect(cached).toMatchObject({
      success: true,
      data: { places: [{ picker: { osm: 'way:3' } }] },
    });
    expect(fetch).toHaveBeenCalledTimes(1);
    const lock = await collection().findOne({ _id: 'provider' });
    expect(lock!.expiresAt.getTime()).toBeGreaterThan(Date.now());
  });
  it('keeps explicit daily directory searches local, including misses and invalid requests', async () => {
    const request = { catalogue: true, query: '東港' };
    state.user = '';
    expect(await searchLocations(request)).toMatchObject({ code: 'UNAUTHORIZED' });
    state.user = 'actor1';
    for (const extra of [{ lat: 22 }, { city: '台北' }, { catalogue: false }, { query: '東' }])
      expect(await searchLocations({ ...request, ...extra })).toMatchObject({
        code: 'VALIDATION_ERROR',
      });
    expect(await searchLocations(request)).toMatchObject({
      success: true,
      data: {
        places: [
          { lat: 22.465, lon: 120.4383, place: { id: 'tw:10013030', admin1: { name: '屏東縣' } } },
        ],
      },
    });
    expect(await searchLocations({ ...request, query: '裏磐梯', locale: 'jp' })).toMatchObject({
      success: true,
      data: { places: [{ place: { id: 'jp:urabandai', admin1: { id: 'admin:JP-07' } } }] },
    });
    expect(await searchLocations({ ...request, query: '旅遊地圖測試無結果' })).toEqual({
      success: true,
      data: { places: [] },
    });
    expect(fetch).not.toHaveBeenCalled();
    expect(await collection().countDocuments()).toBe(0);
  });
  it('requires a Web session, validates user keywords and never falls back from a hosted endpoint', async () => {
    state.user = '';
    expect(await searchLocations(query)).toMatchObject({ code: 'UNAUTHORIZED' });
    state.user = 'actor1';
    expect(await searchLocations({ ...query, lat: 42 })).toMatchObject({
      code: 'VALIDATION_ERROR',
    });
    expect(await searchLocations({ query: 'PNR: XX9885' })).toMatchObject({
      code: 'VALIDATION_ERROR',
    });
    expect(fetch).not.toHaveBeenCalled();
    state.provider = 'https://geo.example/search';
    vi.mocked(fetch).mockResolvedValueOnce(
      new Response(null, { status: 429, headers: { 'Retry-After': '120' } })
    );
    expect(await searchLocations(query)).toMatchObject({ code: 'RATE_LIMITED' });
    expect(await searchLocations(query)).toMatchObject({ code: 'RATE_LIMITED' });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(String(vi.mocked(fetch).mock.calls[0][0])).toContain('https://geo.example/search?');
    expect((await collection().findOne({ _id: 'provider' }))!.expiresAt.getTime()).toBeGreaterThan(
      Date.now() + 110000
    );
  });
  it('expires results on read, also caches no matches and keeps the city filter in its key', async () => {
    const outside = { ...query, city: '北京' };
    expect(await searchPlaces(state.db, 'actor1', outside)).toEqual({ places: [], city: '北京' });
    expect(await searchPlaces(state.db, 'actor2', outside)).toEqual({ places: [], city: '北京' });
    expect(await searchPlaces(state.db, 'actor2', query)).toEqual({ error: 'RATE_LIMITED' });
    expect(fetch).toHaveBeenCalledTimes(1);
    await collection().updateMany({}, { $set: { expiresAt: new Date(0) } });
    vi.mocked(fetch).mockRejectedValueOnce(new Error('offline'));
    expect(await searchLocations(outside)).toMatchObject({ code: 'INTERNAL_ERROR' });
    expect(fetch).toHaveBeenCalledTimes(2);
  });
  it('ignores a cached district false negative and shares the corrected city for the next caller', async () => {
    const input = { ...query, city: '成都' };
    const url = 'https://nominatim.openstreetmap.org/search?' + prepareSearch(input).params;
    const oldKey = createHash('sha256')
      .update(JSON.stringify([url, input.city]))
      .digest('hex');
    const legacy = {
      _id: 'results:' + oldKey,
      expiresAt: new Date(Date.now() + 86400000),
      results: { places: [], city: input.city },
    };
    await collection().insertOne(legacy);
    vi.mocked(fetch).mockResolvedValueOnce(
      Response.json([
        {
          ...poi,
          address: { ...poi.address, city: '青羊區', state: '四川省' },
          display_name: '四川飯店, 青羊區, 成都市, 四川省, 中國',
        },
      ])
    );
    const web = await searchLocations(input);
    expect(web).toMatchObject({
      success: true,
      data: { places: [{ picker: { city: '成都市', osm: 'way:3' } }] },
    });
    const shared = await searchPlaces(state.db, 'anotherActor', {
      ...query,
      query: '四川飯店 成都',
    });
    expect(web).toMatchObject({ data: shared });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it('applies and reverts TTL idempotently while leaving other collections alone', async () => {
    const m = await migration();
    await m.up(state.db);
    expect(await collection().indexes()).toContainEqual(
      expect.objectContaining({ expireAfterSeconds: 0 })
    );
    await m.down(state.db);
    await m.down(state.db);
    expect((await state.db.listCollections().toArray()).map((x) => x.name)).toEqual([
      'verification_owner',
    ]);
  });
});
