// @vitest-environment node
import mongoose, { Types } from 'mongoose';
import { randomUUID } from 'node:crypto';
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { up, down } from '../../migrations/20261218173000-footprint-link.js';
import {
  up as reconcile,
  down as undoReconciliation,
} from '../../migrations/20270101112000-reconcile-map-places.js';
import { footprints } from '@/lib/places/footprints';
import { locationForViewer } from '@/lib/places/project';
import type { TripWithMembers } from '@/types';
import { resolveLocation } from '@/lib/places/resolve';
import { getVisitedPlaces } from '@/actions/map.actions';
import { GET } from '@/app/api/public/map/[code]/route';
import {
  previewFootprints,
  publishFootprints,
  unpublishFootprints,
} from '@/actions/footprintShare.actions';
import { enableMapShare, disableMapShare } from '@/actions/mapShare.actions';

vi.mock('@/lib/mongodb', () => ({ dbConnect: vi.fn() }));
const actor = new Types.ObjectId(),
  other = new Types.ObjectId();
vi.mock('@/lib/auth', () => ({ getSession: async () => ({ userId: String(actor) }) }));
const uri = process.env.MONGODB_MEMBER_TEST_URI;
const optIn = process.env.MONGODB_MEMBER_TEST_ALLOW_WRITES === '1';
if ((uri || optIn) && !(uri && optIn)) throw Error('Owned test URI and opt-in required');
const fetchMap = (code: string) =>
  GET(new Request('http://localhost/?year=2007'), { params: Promise.resolve({ code }) });
const scope = { year: 2021, through: new Date().toISOString().slice(0, 10) };
const db = () => mongoose.connection.db!;
describe.skipIf(!uri || !optIn)('independent footprint links', () => {
  let owned = false;
  beforeAll(async () => {
    await mongoose.connect(uri!, {
      dbName: 'tb_share_' + randomUUID().replaceAll('-', ''),
      autoIndex: false,
      autoCreate: false,
    });
    expect(await db().listCollections().toArray()).toHaveLength(0);
    owned = true;
    await up(db());
    await up(db());
    await down(db());
    await down(db());
    await up(db());
    await db().collection('users').insertOne({ _id: actor, mapShareCode: 'legacy88' });
    const location = {
      lat: 35.684153,
      lon: 139.721916,
      country_code: 'JP',
      name: 'private-place',
      names: { zh: 'private-address' },
    };
    const data = [
      [actor, '2020-12-28', '2021-01-05'],
      [actor, '2020-01-01'],
      [other, '2021-01-01'],
      [actor, '2999-01-01'],
      [actor, null],
    ] as const;
    for (const [owner, start, end] of data) {
      const trip = new Types.ObjectId();
      await db()
        .collection('trips')
        .insertOne({
          _id: trip,
          name: 'private-trip',
          members: [{ user: owner }],
          startDate: start ? new Date(start) : null,
          endDate: end ? new Date(end) : null,
          destinationLocation: location,
        });
      await db().collection('itinerarydays').insertOne({ trip, location });
    }
  });
  afterAll(async () => {
    try {
      if (owned) await db().dropDatabase();
    } finally {
      await mongoose.disconnect();
    }
  });
  it('keeps legacy access until the owner replaces it and bounds the new link on the server', async () => {
    const legacy = await (await fetchMap('legacy88')).json();
    expect(legacy.destinations).toHaveLength(4);
    expect(legacy.totals[0].weight).toEqual(4);
    const preview = await previewFootprints(scope);
    expect(preview).toMatchObject({
      success: true,
      data: { link: { code: 'legacy88', scope: null } },
    });
    const next = await publishFootprints({ ...scope, previous: 'legacy88' });
    if (!next.success || !preview.success) throw Error('Could not share');
    const code = next.data.code;
    expect((await fetchMap('legacy88')).status).toBe(404);
    expect(await db().collection('users').findOne({ _id: actor })).toMatchObject({
      mapShareCode: 'legacy88',
    });
    const response = await fetchMap(code);
    expect(response.headers.get('cache-control')).toContain('no-store');
    const data = await response.json();
    expect(data).toEqual(preview.data.preview);
    expect(data).toMatchObject({
      years: [2021],
      tripCounts: { total: 1, byYear: { 2021: 1 } },
      destinations: [{ point: { lat: 35.5, lon: 139.5, countryCode: 'JP' }, years: [2021] }],
      totals: [{ weight: 1 }],
    });
    expect(JSON.stringify(data)).not.toMatch(/private|2020|2021-|2999|35\.684|139\.721/);
    expect(JSON.stringify(data)).not.toContain(String(actor));
    expect((await unpublishFootprints('legacy88')).success).toBe(false);
    const recap = await enableMapShare();
    if (!recap.success) throw Error(recap.error);
    expect((await fetchMap(recap.data.code!)).status).toBe(404);
    await disableMapShare();
    expect((await fetchMap(code)).status).toBe(200);
    const parallel = await Promise.all(
      [1, 2].map(() => publishFootprints({ ...scope, year: null, previous: code }))
    );
    expect(parallel.filter((r) => r.success)).toHaveLength(1);
    const replacement = parallel.find((r) => r.success);
    if (!replacement?.success) throw Error('Missing new link');
    expect((await fetchMap(code)).status).toBe(404);
    const allCode = replacement.data.code;
    const all = await (await fetchMap(allCode)).json();
    expect(all.destinations).toHaveLength(2);
    expect(all.totals[0].weight).toBe(2);
    await db()
      .collection('trips')
      .updateMany({ 'members.user': actor }, { $set: { members: [] } });
    expect((await (await fetchMap(allCode)).json()).destinations).toEqual([]);
    expect(await unpublishFootprints(allCode)).toMatchObject({ success: true });
    expect((await fetchMap(allCode)).status).toBe(404);
  });
  it('joins itinerary-only places to distinct member trips and separates future repeats', async () => {
    const tripIds = Array.from({ length: 4 }, () => new Types.ObjectId());
    for (const [i, id] of tripIds.entries()) {
      await db()
        .collection('trips')
        .insertOne({
          _id: id,
          members: [{ user: i === 3 ? other : actor }],
          startDate: new Date(i === 2 ? '2040-03-02' : '2016-02-01'),
        });
      await db()
        .collection('itinerarydays')
        .insertMany(
          [1, 2, 3, 4].map((day) => ({
            dayNumber: day,
            trip: id,
            location: resolveLocation({
              name: 'Kyoto',
              display_name: 'Kyoto',
              lat: 35.0116 + day * 0.001,
              lon: 135.7681,
              country_code: 'JP',
            }),
          }))
        );
    }
    const data = await getVisitedPlaces({ year: null, today: '2026-01-01' });
    if (!data.success) throw Error(data.error);
    const places = data.data.filter((p) => p.name === 'Kyoto');
    expect(places).toHaveLength(2);
    const past = places.find((p) => !p.planned);
    expect(past?.tripIds.sort()).toEqual(tripIds.slice(0, 2).map(String).sort());
    expect(past?.weight).toBe(8);
    expect(past?.records).toHaveLength(8);
    expect(
      past?.records
        .filter((r) => r.tripId === String(tripIds[0]))
        .map((r) => r.dayNumber)
        .sort()
    ).toEqual([1, 2, 3, 4]);
    expect(JSON.stringify(data)).not.toContain('display_name');
    expect(await previewFootprints({ ...scope, year: 2016 })).toMatchObject({
      success: true,
      data: {
        preview: {
          destinations: [],
          tripCounts: { total: 2, byYear: { 2016: 2 } },
          totals: [{ weight: 8 }],
        },
      },
    });

    expect(places.find((p) => p.planned)?.tripIds).toEqual([String(tripIds[2])]);
    expect(await getVisitedPlaces({ year: 2016, today: '2026-01-01' })).toMatchObject({
      success: true,
      data: [{ weight: 8, planned: false }],
    });
  });

  it('keeps 108 legacy selections visible before, during and after an idempotent backfill', async () => {
    const trip = new Types.ObjectId();
    const bangkok = {
      name: '曼谷',
      display_name: '曼谷, 泰國',
      country_code: 'TH',
      lat: 13.71,
      lon: 100.5,
    };
    const destinationLocation = {
      ...bangkok,
      placeReview: 'unresolved',
      placeBackfill: '20270101011000',
    };
    const airport = {
      name: 'Sisa Chorakhe Yai',
      display_name: '素万那普国际机场, Sisa Chorakhe Yai, Thailand',
      lat: 13.681,
      lon: 100.747,
      country_code: 'TH',
      placeReview: 'unresolved',
    };
    const trips = db().collection('trips');
    const days = db().collection('itinerarydays');
    await trips.insertOne({
      _id: trip,
      members: [{ user: actor }],
      startDate: new Date('2012-07-01'),
      destinationLocation,
    });
    // One destination, five days, 102 activity pins. Mixed migrated and raw evidence.
    const original = Array.from({ length: 5 }, (_, i) => ({
      trip,
      _id: new Types.ObjectId(),
      dayNumber: i + 1,
      revision: 3,
      location: i === 3 ? airport : i === 4 ? bangkok : { ...bangkok, name: 'Bangkok', lat: 13.78 },
      activities: Array.from({ length: i < 2 ? 21 : 20 }, (_, j) => ({
        _id: new Types.ObjectId(),
        title: 'Private stop',
        note: 'Private note',
        location: j === 0 ? resolveLocation(bangkok) : { ...bangkok, names: { en: 'Bangkok' } },
      })),
    }));
    await days.insertMany(original);
    async function snapshot() {
      const points = await getVisitedPlaces({ year: 2012, today: '2026-01-01' });
      if (!points.success) throw Error(points.error);
      expect(JSON.stringify(points.data)).not.toMatch(
        /Private|display_name|placeBackfill|placeReconciliation/
      );
      const destination = (await trips.findOne({ _id: trip }))!.destinationLocation;
      const result = footprints(
        [
          {
            id: String(trip),
            name: 'Travel',
            start_date: '2012-07-01',
            end_date: '2012-07-05',
            destination_location: locationForViewer(destination, true),
          } as TripWithMembers,
        ],
        points.data,
        {
          locale: 'zh',
          countries: null,
          today: '2026-01-01',
          sort: 'recent',
          search: '',
          filter: 'all',
          tripId: '',
        }
      );
      expect(points.data).toHaveLength(2);
      expect(result.records).toHaveLength(108);
      expect(result.past).toMatchObject({ cities: 1, days: 5, stays: 3, review: [] });
      expect([...result.visitedCountries]).toEqual(['TH']);
      expect(result.past.places).toHaveLength(2);
      expect(result.past.places[0]).toMatchObject({
        name: '曼谷',
        weight: 4,
        stays: [
          { start: 1, end: 3, primary: false },
          { start: 5, end: 5, primary: true },
        ],
      });
      expect(result.past.places[1].records[0].place.name).toBe('素萬那普國際機場');
    }
    const saved = () => days.find({ trip }).sort({ dayNumber: 1 }).toArray();
    await snapshot();
    expect(await saved()).toEqual(original);
    expect((await reconcile(db())).resolved).toBe(103);
    await snapshot();
    expect(await reconcile(db())).toEqual({ resolved: 0, review: 0, reverted: 0 });
    await undoReconciliation(db());
    expect((await undoReconciliation(db())).reverted).toBe(0);
    expect(await saved()).toEqual(original);
    expect((await trips.findOne({ _id: trip }))!.destinationLocation).toEqual(destinationLocation);
    await snapshot();
    await reconcile(db());
    const replacement = resolveLocation({ ...bangkok, lat: 13.75 });
    await days.updateOne({ trip, dayNumber: 1 }, { $set: { location: replacement } });
    await undoReconciliation(db());
    expect((await saved())[0].location).toEqual(replacement);
  });

  it('rechecks districts even when the original backfill put them under the same Hong Kong id', async () => {
    const trip = new Types.ObjectId();
    const locations = [
      ['沙田區', 22.385, 114.19],
      ['灣仔', 22.278, 114.175],
      ['元朗區', 22.44, 114.02],
      ['沙田區', 22.385, 114.19],
    ].map(([name, lat, lon]) => ({
      ...resolveLocation({ name: '香港', display_name: '香港', lat, lon, country_code: 'CN' }),
      display_name: name + ', 香港, 中國',
      placeBackfill: '20270101011000',
    }));
    expect(locations.every((p) => p.place?.id === 'ne:1159151629')).toBe(true);
    await db()
      .collection('trips')
      .insertOne({
        _id: trip,
        members: [{ user: actor }],
        startDate: new Date('2013-09-01'),
      });
    const days = db().collection('itinerarydays');
    await days.insertMany(locations.map((location, i) => ({ trip, dayNumber: i + 1, location })));
    async function check() {
      const response = await getVisitedPlaces({ year: 2013, today: '2026-01-01' });
      if (!response.success) throw Error(response.error);
      expect(response.data).toHaveLength(3);
      expect(Object.fromEntries(response.data.map((p) => [p.place?.name, p.weight]))).toEqual({
        沙田: 2,
        灣仔: 1,
        元朗: 1,
      });
      expect(response.data.every((p) => p.place?.countryCode === 'HK')).toBe(true);
      expect(
        response.data
          .find((p) => p.place?.name === '沙田')!
          .records.map((r) => r.dayNumber)
          .sort()
      ).toEqual([1, 4]);
    }
    const stored = async () =>
      (await days.find({ trip }).sort({ dayNumber: 1 }).toArray()).map((d) => d.location);
    await check();
    expect(await stored()).toEqual(locations);
    await reconcile(db());
    expect((await stored()).map((l) => l.place.name)).toEqual(['沙田', '灣仔', '元朗', '沙田']);
    await check();
    await undoReconciliation(db());
    expect(await stored()).toEqual(locations);
    await check();
  });

  it('rejects scope tampering and invalid codes', async () => {
    expect(
      await publishFootprints({ ...scope, previous: null, through: '2999-01-01' })
    ).toMatchObject({ success: false, code: 'VALIDATION_ERROR' });
    expect(await publishFootprints({ ...scope, previous: null, year: 2021.5 })).toMatchObject({
      success: false,
      code: 'VALIDATION_ERROR',
    });
    expect((await fetchMap(String(actor))).status).toBe(404);
  });
});
