import { expect, it } from 'vitest';
import { footprints, type FootprintOptions } from '@/lib/places/footprints';
import { resolveLocation } from '@/lib/places/resolve';
import type { VisitedPlace } from '@/lib/memberFootprints';
import type { Location, TripWithMembers } from '@/types';

const opts: FootprintOptions = {
  locale: 'zh',
  today: '2026-08-20',
  countries: new Intl.DisplayNames('zh-TW', { type: 'region', style: 'short' }),
  search: '',
  sort: 'recent',
  filter: 'all',
  tripId: '',
};
function spot(name: string, lat: number, lon: number, country_code: string) {
  return resolveLocation({ name, lat, lon, country_code, display_name: name })!;
}
function trip(
  id: string,
  destination_location: Location | null,
  start_date: string | null = '2025-07-01'
) {
  return {
    id,
    name: 'Trip ' + id,
    start_date,
    end_date: null,
    destination_location,
  } as TripWithMembers;
}
function visits(
  p: Location,
  dayNumbers: number[],
  tripId = 'a',
  source: 'activity' | 'day' = 'day'
): VisitedPlace {
  return {
    tripIds: [tripId],
    name: p.name,
    lat: p.lat,
    lon: p.lon,
    planned: false,
    place: p.place,
    placeReview: p.placeReview,
    weight: dayNumbers.length,
    records: dayNumbers.map((dayNumber) => ({ tripId, source, dayNumber, lat: p.lat, lon: p.lon })),
  };
}
const bangkok = spot('曼谷', 13.71, 100.5, 'TH');
const airport = spot('素万那普国际机场', 13.69, 100.75, 'TH');
it('uses canonical identity for merge and actual trip evidence for every total and filter', () => {
  const trips = [
    trip('a', bangkok),
    trip('b', bangkok, '2024-01-01'),
    trip('c', bangkok, null),
    trip('d', null),
  ];
  const data = [
    visits(spot('Bangkok', 13.78, 100.55, 'TH'), [2, 3, 1]),
    visits(airport, [4]),
    visits(bangkok, [5]),
    visits(bangkok, [6], 'b'),
    visits(bangkok, [1], 'c'),
    visits(bangkok, [3], 'a', 'activity'),
  ];
  const model = footprints(trips, data, opts);
  expect(model.past).toMatchObject({ cities: 1, days: 6, stays: 4, missing: [{ id: 'd' }] });
  expect(model.plans).toMatchObject({ cities: 1, days: 1, stays: 1 });
  expect(model.countries).toMatchObject([{ code: 'TH', visits: 6, planned: false }]);
  const city = model.past.places.find((p) => p.name === '曼谷')!;
  expect(city.weight).toBe(5);
  expect(city.stays).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ tripId: 'a', start: 1, end: 3, primary: false }),
      expect.objectContaining({ tripId: 'a', start: 5, end: 5, primary: true }),
      expect.objectContaining({ tripId: 'b', start: 6, end: 6 }),
    ])
  );
  expect(footprints(trips, data, { ...opts, tripId: 'a' }).past).toMatchObject({
    days: 5,
    stays: 3,
    cities: 1,
  });
  expect(footprints(trips, data, { ...opts, search: 'Trip b' }).past).toMatchObject({
    days: 1,
    stays: 1,
    cities: 1,
  });
  expect(footprints(trips, data, { ...opts, filter: 'airports' }).past).toMatchObject({
    days: 1,
    stays: 1,
    cities: 0,
    places: [{ name: '素萬那普國際機場' }],
  });
});
it('does not combine same labels or colocated OSM objects, and discards stale groups after a trip removal', () => {
  const point = (id: string) =>
    resolveLocation({
      name: 'San José',
      lat: 37.33,
      lon: -121.89,
      country_code: 'US',
      picker: { osm: 'node:' + id, kind: 'city' },
    })!;
  const old = { ...visits(bangkok, [1]), tripIds: ['a', 'removed'] };
  const model = footprints(
    [trip('a', point('1')), trip('b', point('2'))],
    [old, visits(spot('unknown', 37.33, -121.89, 'US'), [2])],
    opts
  );
  expect(model.past.cities).toBe(2);
  expect(model.past.places).toHaveLength(2);
  expect(model.past.days).toBe(0);
  expect(model.past.review).toMatchObject([{ name: 'unknown', tripId: 'a', dayNumber: 2 }]);
  expect(model.records.every((r) => r.place.name === 'San José')).toBe(true);
});
it('sorts by most recent trip, most days, and name, and supports region and city aliases', () => {
  const trips = [trip('a', null), trip('b', null, '2024-01-01')];
  const data = [visits(spot('成都市', 30.67, 104.06, 'CN'), [1]), visits(bangkok, [1, 2, 3], 'b')];
  expect(footprints(trips, data, opts).past.places[0].name).toBe('成都市');
  expect(footprints(trips, data, { ...opts, sort: 'days' }).past.places[0].name).toBe('曼谷');
  expect(footprints(trips, data, { ...opts, locale: 'en', sort: 'name' }).past.places[0].name).toBe(
    'Bangkok'
  );
  for (const query of ['四川', 'Sichuan', 'Chengdu', '成都市'])
    expect(
      footprints(trips, data, { ...opts, search: query }).past.places.map((p) => p.name)
    ).toEqual(['成都市']);
});
