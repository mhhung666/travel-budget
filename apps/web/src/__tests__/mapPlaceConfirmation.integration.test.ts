// @vitest-environment node
import mongoose, { Types } from 'mongoose';
import { randomUUID } from 'node:crypto';
import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from 'vitest';
import { getTripRoute, setRouteIssueIgnored } from '@/actions/map.actions';
import { readMemberRoute, saveRouteIssuePreference } from '@/lib/places/memberRoute';
import { confirmMapPlaces } from '@/actions/mapPlace.actions';
import { readVisitedPlaces } from '@/lib/memberFootprints';
import { catalogueLocation } from '@/lib/places/dayCatalogue';
import { confirmTripPlaces } from '@/lib/places/confirm';
import { locationForViewer } from '@/lib/places/project';
import { resolveLocation } from '@/lib/places/resolve';
import type { ConfirmMapPlacesInput } from '@/lib/validation';

vi.mock('@/lib/mongodb', () => ({ dbConnect: vi.fn() }));
const user = new Types.ObjectId(),
  actor = String(user);
vi.mock('@/lib/auth', () => ({ getSession: async () => ({ userId: actor }) }));
const uri = process.env.MONGODB_MEMBER_TEST_URI;
const optIn = process.env.MONGODB_MEMBER_TEST_ALLOW_WRITES === '1';
if ((uri || optIn) && !(uri && optIn)) throw Error('Owned test URI and opt-in required');

const db = () => mongoose.connection.db!;
const unknown = {
  name: 'Old pier',
  country_code: 'TH',
  lat: 13.71,
  lon: 100.5,
  display_name: 'Old pier',
  placeReview: 'unresolved' as const,
  placeBackfill: '20270101011000',
};
const ambiguous = {
  name: '香港',
  country_code: 'CN',
  lat: 22.28,
  lon: 114.17,
  names: { zh: '灣仔', en: 'Hong Kong' },
  display_name: '灣仔, 香港',
  placeReview: 'ambiguous' as const,
};
const trip = new Types.ObjectId(),
  tripId = String(trip),
  day = new Types.ObjectId();

describe.skipIf(!uri || !optIn)('member map confirmation', () => {
  let owned = false;
  beforeAll(async () => {
    await mongoose.connect(uri!, {
      dbName: 'tb_map_review_' + randomUUID().replaceAll('-', ''),
      autoIndex: false,
      autoCreate: false,
    });
    expect(await db().listCollections().toArray()).toHaveLength(0);
    owned = true;
  });
  beforeEach(async () => {
    await db()
      .collection('itinerarydays')
      .deleteMany({ _id: { $ne: day } });
    await db()
      .collection('trips')
      .replaceOne(
        { _id: trip },
        {
          name: 'Taiwan',
          hashCode: 'maptests',
          members: [{ user, role: 'admin' }],
          startDate: new Date('2023-01-01'),
          destinationLocation: unknown,
        },
        { upsert: true }
      );
    await db()
      .collection('itinerarydays')
      .replaceOne(
        { _id: day },
        {
          trip,
          dayNumber: 1,
          revision: 4,
          location: unknown,
          updatedAt: new Date('2023-01-01'),
          activities: [
            { _id: new Types.ObjectId(), revision: 7, title: 'preserve', location: ambiguous },
            { _id: new Types.ObjectId(), revision: 0, location: unknown },
            { _id: new Types.ObjectId(), revision: 1, locationName: 'only text' },
          ],
        },
        { upsert: true }
      );
  });
  afterAll(async () => {
    if (owned) await db().dropDatabase();
    await mongoose.disconnect();
  });

  const readDay = () => db().collection('itinerarydays').findOne({ _id: day });
  const readTrip = () => db().collection('trips').findOne({ _id: trip });
  async function request(): Promise<ConfirmMapPlacesInput> {
    const picks = await readVisitedPlaces(actor);
    expect(picks).toHaveLength(3);
    const dest = locationForViewer(unknown, true)!.reviewInfo!;
    return {
      tripId,
      selections: [
        { target: 'destination', fingerprint: dest.fingerprint, placeId: dest.choices[0].id },
        ...picks.map((p) => {
          const { fingerprint, choices } = p.reviewInfo!;
          const placeId = p.placeReview === 'ambiguous' ? 'hk:wan-chai' : choices[0].id;
          return { target: p.reviewTarget!, fingerprint, placeId };
        }),
      ],
    };
  }

  it('reads a single member route even without pins, and never sends bookings or unrelated titles', async () => {
    await db()
      .collection('itinerarydays')
      .updateOne(
        { _id: day },
        {
          $set: {
            location: null,
            activities: [
              {
                type: 'flight',
                title: 'Return',
                ticketDetails: {
                  kind: 'flight',
                  fields: { flightNumber: 'BR123', from: 'NGO', to: 'TPE', gate: 'PRIVATE' },
                },
                note: 'PRIVATE',
                confirmationCode: 'PRIVATE',
              },
              { type: 'food', title: 'PRIVATE' },
            ],
          },
        }
      );
    const route = await getTripRoute(tripId);
    expect(route).toMatchObject({
      success: true,
      data: {
        legs: [
          { title: 'Return', service: 'BR123', from: { id: 'iata:NGO' }, to: { id: 'iata:TPE' } },
        ],
      },
    });
    expect(JSON.stringify(route)).not.toContain('PRIVATE');
    expect(await getTripRoute('maptests')).toEqual(route);
    await db()
      .collection('trips')
      .updateOne({ _id: trip }, { $set: { members: [] } });
    expect(await getTripRoute(tripId)).toMatchObject({ success: false, code: 'NOT_FOUND' });
  });

  it('checks the arrival city against a private stop without disclosing it or drawing a transfer', async () => {
    const days = db().collection('itinerarydays');
    await days.updateOne(
      { _id: day },
      {
        $set: {
          location: null,
          activities: [
            {
              type: 'flight',
              title: 'Night flight',
              locationName: 'TPE → NGO',
              time: '23:30',
              endTime: '02:30',
              endDayOffset: 1,
            },
          ],
        },
      }
    );
    const { insertedId } = await days.insertOne({
      trip,
      dayNumber: 2,
      location: catalogueLocation('jp:20212'),
      activities: [
        {
          type: 'food',
          title: 'PRIVATE',
          time: '08:00',
          location: catalogueLocation('jp:23216'),
        },
      ],
    });
    const route = await getTripRoute(tripId);
    expect(route).toMatchObject({
      success: true,
      data: { issues: [], legs: [{ title: 'Night flight' }], stays: [{ day: 2 }] },
    });
    expect(JSON.stringify(route)).not.toMatch(/PRIVATE|08:00|jp:23216|常滑市/);
    await days.updateOne({ _id: insertedId }, { $unset: { 'activities.0.location': '' } });
    expect(await getTripRoute(tripId)).toMatchObject({
      success: true,
      data: { issues: [{ day: 2, kind: 'arrival' }] },
    });
  });

  it('dismisses just one warning for the current member, rechecks it on changes and restores it', async () => {
    const other = new Types.ObjectId();
    await db()
      .collection('trips')
      .updateOne(
        { _id: trip },
        {
          $set: {
            members: [
              { user: other, role: 'admin' },
              { user, role: 'member' },
            ],
          },
        }
      );
    const activities = [1, 2].map(() => ({
      _id: new Types.ObjectId(),
      revision: 1,
      type: 'ground_transport',
      title: '還車',
      note: 'PRIVATE',
    }));
    await db()
      .collection('itinerarydays')
      .updateOne({ _id: day }, { $set: { location: null, activities } });
    const original = await readDay();
    const issues = async () => {
      const result = await getTripRoute('maptests');
      if (!result.success) throw new Error(result.code);
      return result.data.issues;
    };
    const [first, second] = await issues();
    expect(first.fingerprint).toMatch(/^[a-f0-9]{64}$/);
    expect(first.fingerprint).not.toBe(second.fingerprint);
    const preference = { tripId, fingerprint: first.fingerprint!, ignored: true };
    expect(await setRouteIssueIgnored({ ...preference, fingerprint: 'anything' })).toMatchObject({
      success: false,
      code: 'VALIDATION_ERROR',
    });
    expect(await setRouteIssueIgnored({ ...preference, tripId: 'maptests' })).toMatchObject({
      success: true,
    });
    expect(await setRouteIssueIgnored(preference)).toMatchObject({ success: true });
    expect(await issues()).toEqual([{ ...first, ignored: true }, second]);
    expect((await readTrip())?.members[1].ignoredRouteIssues).toEqual([first.fingerprint]);
    expect(await readDay()).toEqual(original);
    const otherRoute = await readMemberRoute(db(), String(other), tripId);
    expect(otherRoute.issues.every((i) => i.ignored === false)).toBe(true);
    expect(JSON.stringify(otherRoute)).not.toContain(first.fingerprint);
    expect(JSON.stringify(await issues())).not.toContain('PRIVATE');
    await db()
      .collection('itinerarydays')
      .updateOne({ _id: day }, { $inc: { 'activities.1.revision': 1 } });
    expect((await issues())[0]).toEqual({ ...first, ignored: true });
    expect(await setRouteIssueIgnored({ ...preference, ignored: false })).toMatchObject({
      success: true,
    });
    expect((await issues())[0]).toEqual(first);
    expect((await readTrip())?.members[1]).not.toHaveProperty('ignoredRouteIssues');
    await setRouteIssueIgnored(preference);
    await db()
      .collection('itinerarydays')
      .updateOne({ _id: day }, { $inc: { 'activities.0.revision': 1 } });
    const updated = await issues();
    expect(updated[0].ignored).toBe(false);
    expect(updated[0].fingerprint).not.toBe(first.fingerprint);
    expect(await setRouteIssueIgnored(preference)).toMatchObject({
      success: false,
      code: 'CONFLICT',
    });
    const current = { ...preference, fingerprint: updated[0].fingerprint! };
    await setRouteIssueIgnored(current);
    expect((await readTrip())?.members[1].ignoredRouteIssues).toEqual([current.fingerprint]);
    await db()
      .collection('trips')
      .updateOne({ _id: trip }, { $set: { members: [] } });
    expect(await setRouteIssueIgnored(current)).toMatchObject({
      success: false,
      code: 'NOT_FOUND',
    });
    await expect(saveRouteIssuePreference(db(), actor, current)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
  });

  it('keeps concurrent dismissals independent and revives a gap when either adjacent leg changes', async () => {
    const activities = ['TPE → HKG', 'NGO → TPE', 'HKG → NGO'].map((locationName, index) => ({
      _id: new Types.ObjectId(),
      revision: 1,
      title: 'Flight',
      type: 'flight',
      locationName,
      time: 10 + index + ':00',
    }));
    await db()
      .collection('itinerarydays')
      .updateOne({ _id: day }, { $set: { location: null, activities } });
    const route = () => readMemberRoute(db(), actor, tripId);
    const { issues } = await route();
    expect(issues.map((i) => i.kind)).toEqual(['missing', 'missing']);
    const results = await Promise.all(
      issues.map(({ fingerprint }) =>
        setRouteIssueIgnored({ tripId, fingerprint: fingerprint!, ignored: true })
      )
    );
    expect(results.every((r) => r.success)).toBe(true);
    expect((await route()).issues.map((i) => i.ignored)).toEqual([true, true]);
    await db()
      .collection('itinerarydays')
      .updateOne({ _id: day }, { $inc: { 'activities.0.revision': 1 } });
    expect((await route()).issues.map((i) => i.ignored)).toEqual([false, true]);
    await db()
      .collection('itinerarydays')
      .updateOne({ _id: day }, { $inc: { 'activities.1.revision': 1 } });
    expect((await route()).issues.map((i) => i.ignored)).toEqual([false, false]);
  });

  it('uses same-day flight evidence at the hub and returns only a passage label per pick', async () => {
    const hk = resolveLocation({
      name: '香港',
      country_code: 'HK',
      lat: 22.28,
      lon: 114.17,
      display_name: '香港, PRIVATE-ADDRESS',
    });
    const activity = {
      type: 'flight',
      location: hk,
      note: 'PRIVATE-NOTE',
      confirmationCode: 'PRIVATE-CODE',
    };
    const ticket = { kind: 'flight', fields: { from: 'HKG', to: 'CTU', flightNumber: 'CX916' } };
    await db()
      .collection('itinerarydays')
      .updateOne(
        { _id: day },
        {
          $set: {
            location: hk,
            activities: [
              { ...activity, title: 'CX443 TPE → HKG', time: '09:00' },
              { type: 'flight', title: 'PRIVATE-TICKET', ticketDetails: ticket, time: '13:00' },
              { title: '轉機', location: hk },
              { title: '轉機飯店', type: 'accommodation', location: hk },
              { title: 'PRIVATE-REVIEW', location: unknown },
            ],
          },
        }
      );
    await db()
      .collection('itinerarydays')
      .insertMany([
        {
          trip,
          dayNumber: 2,
          activities: [
            { title: 'CX654 BKK-HKG(MH)', location: hk },
            { title: 'CX408 HKG-TPE(MH)' },
          ],
        },
        {
          trip,
          dayNumber: 3,
          activities: [
            { ...activity, title: 'CX443 TPE → HKG' },
            { ...activity, title: 'CX408 HKG-TPE(MH)' },
          ],
        },
        {
          trip,
          dayNumber: 4,
          activities: [
            { title: 'CX443 TPE → HKG', location: hk },
            {
              type: 'flight',
              ticketDetails: { ...ticket, fields: { ...ticket.fields, status: 'cancelled' } },
            },
          ],
        },
        { trip, dayNumber: 5, activities: [{ ...activity, title: 'CX443 TPE → HKG' }] },
        { trip, dayNumber: 6, activities: [{ ...activity, title: 'CX916 HKG → CTU' }] },
        {
          trip,
          dayNumber: 7,
          activities: [
            {
              ...activity,
              title: 'CX443 TPE → HKG（轉機）',
              location: {
                name: '桃園國際機場',
                lat: 25.078,
                lon: 121.233,
                country_code: 'TW',
                display_name: '桃園國際機場',
              },
            },
            { title: 'CX916 HKG → CTU', location: hk },
          ],
        },
      ]);
    const places = await readVisitedPlaces(actor);
    const hongKong = places.find((p) => p.countryCode === 'HK');
    expect(hongKong?.weight).toBe(1);
    expect(
      hongKong?.records
        .sort((a, b) => a.dayNumber - b.dayNumber)
        .map((r) => [r.dayNumber, r.passage ?? 'visit'])
    ).toEqual([
      [1, 'visit'],
      [1, 'transfer'],
      [1, 'transfer'],
      [1, 'visit'],
      [2, 'transfer'],
      [3, 'flight'],
      [3, 'flight'],
      [4, 'flight'],
      [5, 'flight'],
      [6, 'flight'],
      [7, 'transfer'],
    ]);
    expect(places.find((p) => p.countryCode === 'TW')?.records).toMatchObject([
      { passage: 'flight' },
    ]);
    expect(places.find((p) => p.placeReview)?.reviewTarget).toBe(day + ':4:5');
    expect(JSON.stringify(places)).not.toMatch(
      /PRIVATE-|CX443|CX916|CX654|CX408|ticketDetails|confirmationCode|display_name/
    );
  });

  it('distinguishes airport departures from visits and checks arrival times before linking flights', async () => {
    const city = {
      name: '香港',
      country_code: 'HK',
      lat: 22.28,
      lon: 114.17,
      display_name: '香港',
    };
    const airport = {
      ...city,
      name: '香港國際機場',
      display_name: '香港國際機場',
      lat: 22.312,
      lon: 113.915,
    };
    const inbound = { title: 'CX443 TPE → HKG', time: '09:00', endTime: '11:00' };
    const onward = { title: 'CX916 HKG → CTU', time: '13:00' };
    await db()
      .collection('itinerarydays')
      .insertMany([
        { trip, dayNumber: 2, location: airport, activities: [inbound, onward] },
        {
          trip,
          dayNumber: 3,
          location: airport,
          activities: [{ ...inbound, endDayOffset: 1 }, onward],
        },
        {
          trip,
          dayNumber: 4,
          activities: [
            { ...inbound, location: city },
            { ...onward, time: '10:00' },
          ],
        },
        {
          trip,
          dayNumber: 5,
          activities: [
            {
              ...inbound,
              location: city,
              ticketDetails: { kind: 'flight', fields: { arrival: '13:30' } },
            },
            onward,
          ],
        },
        {
          trip,
          dayNumber: 6,
          activities: [
            { title: '香港機場出發', type: 'transport', location: city },
            { title: '機場出發層餐廳', type: 'food', location: city },
          ],
        },
      ]);
    const rows = await readVisitedPlaces(actor);
    const passages = rows
      .flatMap((p) => p.records)
      .filter((r) => r.dayNumber > 1)
      .sort((a, b) => a.dayNumber - b.dayNumber);
    expect(passages.map((r) => [r.dayNumber, r.passage])).toEqual([
      [2, 'transfer'],
      [3, 'flight'],
      [4, 'flight'],
      [5, 'flight'],
      [6, 'flight'],
      [6, undefined],
    ]);
  });

  it('separates a flight home from a final-day city visit without changing the itinerary', async () => {
    const taichung = {
      name: '台中市',
      display_name: '台中市',
      lat: 24.15,
      lon: 120.67,
      country_code: 'TW',
    };
    const macau = {
      name: '澳門',
      display_name: '澳門',
      lat: 22.19,
      lon: 113.54,
      country_code: 'MO',
    };
    const home = {
      title: 'JX332 MFM → RMQ',
      type: 'flight',
      time: '19:30',
      endTime: '21:10',
      location: macau,
    };
    const last = new Types.ObjectId();
    const days = db().collection('itinerarydays');
    await db()
      .collection('trips')
      .updateOne({ _id: trip }, { $set: { endDate: new Date('2023-01-05') } });
    await days.insertMany([
      { trip, dayNumber: 2, location: taichung, activities: [home] },
      {
        _id: last,
        trip,
        dayNumber: 5,
        location: taichung,
        activities: [
          { type: 'accommodation', title: '退房', time: '14:00', location: macau },
          { type: 'ground_transport', title: '接駁車', time: '17:00' },
          home,
        ],
      },
    ]);
    const finalCity = async () =>
      (await readVisitedPlaces(actor)).find((p) =>
        p.records.some((r) => r.source === 'day' && r.dayNumber === 5)
      );
    const before = await days.findOne({ _id: last });
    const result = await finalCity();
    expect(result?.weight).toBe(1);
    expect(result?.records.map((r) => [r.dayNumber, r.passage]).sort()).toEqual([
      [2, undefined],
      [5, 'flight'],
    ]);
    expect(await days.findOne({ _id: last })).toEqual(before);
    expect(JSON.stringify(result)).not.toMatch(/JX332|MFM|RMQ|19:30|退房|接駁車/);

    const ticket = { kind: 'flight', fields: { from: 'MFM', to: 'RMQ' } };
    const arrival = { title: '返程', ticketDetails: ticket, time: '19:30', endTime: '21:10' };
    const classify = async (activities: object[]) => {
      await days.updateOne({ _id: last }, { $set: { activities } });
      const record = (await finalCity())?.records.find(
        (r) => r.source === 'day' && r.dayNumber === 5
      );
      expect(record).toBeDefined();
      return record?.passage;
    };
    expect(
      await classify([{ ...home, title: 'Home', location: null, locationName: 'MFM → RMQ' }])
    ).toBe('flight');
    expect(
      await classify([
        {
          ...home,
          title: 'Home',
          fromLocation: { place: { id: 'iata:MFM' } },
          location: {
            name: '臺中國際機場',
            lat: 24.2647,
            lon: 120.6206,
            place: { id: 'iata:RMQ' },
          },
        },
      ])
    ).toBe('flight');
    expect(await classify([arrival])).toBe('flight');
    expect(await classify([{ title: 'BKK → HKG' }, { title: 'HKG → RMQ' }])).toBe('flight');
    expect(await classify([home, { type: 'food', title: '晚餐', time: '22:00' }])).toBeUndefined();
    expect(await classify([home, { type: 'food', title: '晚餐' }])).toBeUndefined();
    expect(
      await classify([home, { type: 'accommodation', location: taichung, title: '住宿' }])
    ).toBeUndefined();
    expect(await classify([{ ...home, endDayOffset: 1 }])).toBeUndefined();
    expect(await classify([{ ...home, endTime: '01:00' }])).toBeUndefined();
    expect(await classify([{ ...home, title: 'MFM → TPE' }])).toBeUndefined();
    expect(await classify([{ ...home, title: 'RMQ → MFM' }])).toBeUndefined();
    expect(await classify([{ ...home, title: '返程' }])).toBeUndefined();
    expect(
      await classify([
        { ticketDetails: { ...ticket, fields: { ...ticket.fields, status: 'cancelled' } } },
      ])
    ).toBeUndefined();

    // Both airports are close to Taipei, but only TSA is in the selected city.
    const taipei = { ...taichung, name: '臺北市', display_name: '臺北市', lat: 25.06, lon: 121.55 };
    await days.updateOne({ _id: last }, { $set: { location: taipei } });
    expect(await classify([{ title: 'MFM → TPE' }])).toBeUndefined();
    expect(await classify([{ title: 'HND → TSA' }])).toBe('flight');
  });

  it('keeps district search terms on individual picks when one city ID is shared', async () => {
    const hk = resolveLocation({
      name: '香港',
      country_code: 'HK',
      lat: 22.278,
      lon: 114.175,
      display_name: '香港',
    })!;
    await db()
      .collection('itinerarydays')
      .updateOne(
        { _id: day },
        {
          $set: {
            location: hk,
            activities: [
              {
                title: 'Hotel',
                location: { ...hk, display_name: 'PRIVATE-PLACE, Wan Chai District, Hong Kong' },
              },
              { title: 'Other', location: { ...hk, display_name: 'PRIVATE-PLACE, 元朗區, 香港' } },
              { title: 'Transfer', location: hk },
            ],
          },
        }
      );
    const places = await readVisitedPlaces(actor);
    expect(places).toHaveLength(1);
    expect(places[0].records.map((r) => r.areaId)).toEqual([
      undefined,
      'hk:wan-chai',
      undefined,
      undefined,
    ]);
    expect(places[0].place?.id).toBe(hk.place?.id);
    expect(JSON.stringify(places)).not.toMatch(/PRIVATE-PLACE|Wan Chai District|display_name/);
  });

  it('confirms exactly the reviewed choices in one transaction and keeps coordinates and siblings', async () => {
    const input = await request();
    const result = await confirmMapPlaces({ ...input, tripId: 'maptests' });
    expect(result).toEqual({ success: true, data: { confirmed: 4 } });
    const stored = (await readDay())!;
    expect(stored).toMatchObject({
      revision: 5,
      location: { name: 'Old pier', place: { type: 'poi', lat: 13.71, lon: 100.5 } },
      activities: [
        {
          revision: 8,
          title: 'preserve',
          location: { name: '香港', place: { id: 'hk:wan-chai', countryCode: 'HK' } },
        },
        { revision: 1, location: { place: { id: stored.location.place.id } } },
        { revision: 1, locationName: 'only text' },
      ],
    });
    expect(JSON.stringify(stored)).not.toMatch(/placeReview|placeBackfill|reviewInfo/);
    expect((await readTrip())!.destinationLocation).toEqual(stored.location);
    expect(
      resolveLocation({ ...ambiguous, place: { id: 'forged' } }, stored.activities[0].location)
        ?.place?.id
    ).toBe('hk:wan-chai');
    expect(
      resolveLocation({ ...ambiguous, lon: 114.02 }, stored.activities[0].location)?.place?.id
    ).not.toBe('hk:wan-chai');
    expect((await readVisitedPlaces(actor)).every((p) => p.place && !p.placeReview)).toBe(true);
    expect(await confirmMapPlaces(input)).toMatchObject({ success: false, code: 'CONFLICT' });
    expect(await readDay()).toEqual(stored);
  });

  it('confirms 108 matching observations across days and activities without changing other picks', async () => {
    const days = db().collection('itinerarydays');
    const data = Array.from({ length: 36 }, (_, i) => ({
      trip,
      dayNumber: i + 2,
      location: unknown,
      activities: [
        { location: unknown },
        { location: unknown },
        { title: 'not reviewed', location: ambiguous },
      ],
    }));
    await days.insertMany(data);
    const pending = (await readVisitedPlaces(actor)).filter(
      (p) => p.records[0].dayNumber > 1 && p.placeReview === 'unresolved'
    );
    const selections = pending.map(({ reviewTarget, reviewInfo }) => ({
      target: reviewTarget!,
      fingerprint: reviewInfo!.fingerprint,
      placeId: reviewInfo!.choices[0].id,
    }));
    expect(new Set(selections.map((s) => s.fingerprint)).size).toBe(1);
    expect(await confirmMapPlaces({ tripId, selections })).toEqual({
      success: true,
      data: { confirmed: 108 },
    });
    const result = await readVisitedPlaces(actor);
    expect(result.filter((p) => p.place)).toMatchObject([
      { weight: 36, place: { id: selections[0].placeId } },
    ]);
    expect(result.find((p) => p.place)?.records).toHaveLength(108);
    expect(result.filter((p) => p.placeReview)).toHaveLength(39);
    expect(
      await days.countDocuments({ trip, revision: 1, 'activities.2.location': ambiguous })
    ).toBe(36);
    expect((await readTrip())!.destinationLocation).toEqual(unknown);
  });

  it('rejects duplicate targets, injected coordinates, forged suggestions and changed dates atomically', async () => {
    const input = await request();
    const selected = input.selections[1];
    for (const selections of [
      [selected, selected],
      [{ ...selected, lat: 22 }],
      [{ ...selected, target: day + ':04:0' }],
      [input.selections[0], { ...selected, placeId: 'iata:BKK' }],
    ])
      expect(await confirmMapPlaces({ ...input, selections })).toMatchObject({
        success: false,
        code: 'VALIDATION_ERROR',
      });
    expect((await readTrip())!.destinationLocation).toEqual(unknown);
    await db()
      .collection('itinerarydays')
      .updateOne({ _id: day }, { $inc: { revision: 1 } });
    expect(await confirmMapPlaces(input)).toMatchObject({ success: false, code: 'CONFLICT' });
    expect((await readTrip())!.destinationLocation).toEqual(unknown);
    expect((await readDay())!.location).toEqual(unknown);
  });

  it('checks the original pick and trip binding even when revision has not changed', async () => {
    const input = await request();
    await db()
      .collection('itinerarydays')
      .updateOne({ _id: day }, { $set: { 'activities.0.location.lat': 22.279 } });
    expect(await confirmMapPlaces(input)).toMatchObject({ success: false, code: 'CONFLICT' });
    await db()
      .collection('itinerarydays')
      .updateOne({ _id: day }, { $set: { trip: new Types.ObjectId() } });
    expect(await confirmMapPlaces(input)).toMatchObject({ success: false, code: 'CONFLICT' });
    expect((await readTrip())!.destinationLocation).toEqual(unknown);
  });

  it('checks admin access both at the action and at the transaction fence', async () => {
    const input = await request();
    await db()
      .collection('trips')
      .updateOne({ _id: trip }, { $set: { 'members.0.role': 'member' } });
    expect(await confirmMapPlaces(input)).toMatchObject({ success: false, code: 'FORBIDDEN' });
    await expect(confirmTripPlaces(db(), actor, tripId, input.selections)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    await db()
      .collection('trips')
      .updateOne({ _id: trip }, { $set: { members: [] } });
    expect(await confirmMapPlaces(input)).toMatchObject({ success: false, code: 'NOT_FOUND' });
    expect((await readTrip())!.destinationLocation).toEqual(unknown);
  });
});
