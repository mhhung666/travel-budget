// @vitest-environment node
import mongoose, { Types } from 'mongoose';
import { randomUUID } from 'node:crypto';
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { up, down } from '../../migrations/20261218173000-footprint-link.js';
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
