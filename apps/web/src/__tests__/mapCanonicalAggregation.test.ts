import { expect, it } from 'vitest';
import { footprintRows } from '@/components/map/footprintRows';
import { footprints, tripCounts, type FootprintOptions } from '@/lib/places/footprints';
import { resolveLocation } from '@/lib/places/resolve';
import { locationName } from '@/lib/places/labels';
import { locationForViewer } from '@/lib/places/project';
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
it('groups the airport hotel under Hong Kong on a planned trip, independently of an HKG flight', () => {
  const raw: Location = {
    name: '富豪機場酒店',
    display_name: '富豪機場酒店, 暢達路, 赤鱲角, 離島區, 香港, 中國',
    lat: 22.3193,
    lon: 113.934,
    country_code: 'CN',
    picker: { kind: 'hotel', category: 'tourism', city: '赤鱲角', osm: 'way:720' },
  };
  const old = {
    ...raw,
    place: {
      ...spot('香港', 22.32, 114.17, 'HK').place!,
      id: 'osm:way:720',
      type: 'poi' as const,
      level: 'poi' as const,
      name: raw.name,
      names: {},
      lat: raw.lat,
      lon: raw.lon,
      countryCode: 'CN',
      parentId: 'country:CN',
    },
  };
  const hotel = locationForViewer(old, true)!;
  const legacy = locationForViewer(
    { ...raw, picker: undefined, name: '赤鱲角', names: { en: 'Regal Airport Hotel' } },
    true
  )!;
  expect(hotel.place).toMatchObject({
    id: 'hk:regal-airport-hotel',
    countryCode: 'HK',
    type: 'poi',
    city: { name: '香港' },
    lat: raw.lat,
    lon: raw.lon,
  });
  expect(legacy.place?.id).toBe(hotel.place?.id);
  expect(
    locationForViewer(
      {
        ...old,
        picker: undefined,
        name: '赤鱲角',
        display_name: '富豪機場酒店 Regal Airport Hotel, 赤鱲角, 香港, 中國',
        place: { ...old.place, id: 'saved:manual' },
      },
      true
    )?.place
  ).toMatchObject({
    id: 'saved:manual',
    type: 'poi',
    countryCode: 'HK',
    city: { name: '香港' },
  });
  expect(
    locationForViewer({ ...old, place: { ...old.place, id: 'geo:old' } }, true)?.place
  ).toEqual(hotel.place);
  expect(locationForViewer(old)).toMatchObject({ country_code: 'CN', name: raw.name });
  expect(old.place.countryCode).toBe('CN');
  const trips = [trip('a', legacy, '2030-02-01')];
  const data = [
    visits(hotel, [1], 'a', 'activity'),
    visits(spot('HKG', 22.312, 113.915, 'HK'), [1], 'a', 'activity'),
  ];
  const model = footprints(trips, data, opts);
  expect(model.plans).toMatchObject({
    cities: 0,
    days: 0,
    stays: 0,
    places: [{ countryCode: 'HK', name: '香港', tripIds: ['a'] }],
  });
  expect(model.countries).toMatchObject([{ code: 'HK', planned: true }]);
  for (const search of ['HKG', '香港机场', '香港機場', 'Hong Kong Airport']) {
    expect(
      footprints(trips, data, { ...opts, search, filter: 'airports' }).plans.places
    ).toMatchObject([{ countryCode: 'HK', name: '香港國際機場' }]);
  }
  expect(footprints(trips, data, { ...opts, region: 'CN' }).plans.trips).toEqual([]);
  expect(
    footprints(trips, data, { ...opts, search: '富豪机场酒店', filter: 'sights' }).plans.places
  ).toMatchObject([{ name: '富豪機場酒店', countryCode: 'HK', records: [{}, {}] }]);
});

it('uses a verified Hong Kong parent on the reclaimed island without treating nearby venues as the airport', () => {
  const raw: Location = {
    name: 'Harbour café',
    lat: 22.312,
    lon: 113.932,
    country_code: 'CN',
    display_name: 'Harbour café, Chek Lap Kok, Hong Kong, China',
    picker: { kind: 'cafe', osm: 'node:209', region: '香港特別行政區' },
  };
  expect(resolveLocation(raw)?.place).toMatchObject({
    countryCode: 'HK',
    id: 'osm:node:209',
    type: 'poi',
    city: { name: '香港' },
  });
  const pending = locationForViewer({ ...raw, picker: undefined, name: '另存' }, true)!;
  expect(pending.reviewInfo?.countryCode).toBe('HK');
  expect(pending.reviewInfo?.choices[0].countryCode).toBe('HK');
  expect(
    resolveLocation({
      ...raw,
      name: '香港機場咖啡',
      display_name: '香港機場咖啡',
      picker: { kind: 'cafe', osm: 'node:9' },
    })?.place?.countryCode
  ).toBe('CN');
  expect(
    resolveLocation({ ...raw, lat: 22.55, lon: 114.06, name: '富豪機場酒店' })?.place?.countryCode
  ).not.toBe('HK');
  expect(resolveLocation({ ...raw, country_code: 'JP' })?.place?.countryCode).not.toBe('HK');
  expect(
    resolveLocation({ ...raw, picker: { ...raw.picker!, regionCode: 'CN-GD' } })?.placeReview
  ).toBe('conflict');
});

it('combines verified Shuangliu airport aliases without losing separate returns or inventing city stays', () => {
  const arrival = spot('成都双流国际机场', 30.58, 103.9483, 'CN');
  const old = locationForViewer(
    {
      ...arrival,
      place: { ...arrival.place!, id: 'geo:legacy-entry', name: '成都双流国际机场' },
    },
    true
  )!;
  const departure = spot('成都雙流機場', 30.57, 103.96, 'CN');
  const en = spot('Chengdu Shuangliu International Airport', 30.56, 103.948, 'CN');
  expect(old.place).toMatchObject({ id: 'iata:CTU', type: 'airport', lat: arrival.lat });
  expect(departure.place).toMatchObject({ id: 'iata:CTU', lon: departure.lon });
  const trips = [trip('a', null)];
  const data = [visits(old, [1]), visits(departure, [5]), visits(en, [1], 'a', 'activity')];
  const model = footprints(trips, data, { ...opts, filter: 'airports' });
  expect(model.past).toMatchObject({
    days: 2,
    cities: 0,
    stays: 2,
    places: [{ name: '成都雙流國際機場', weight: 2, stays: [{ start: 1 }, { start: 5 }] }],
  });
  expect(model.past.places[0].records).toHaveLength(3);
  expect(spot('成都双流国际机场', 30.315, 104.44, 'CN').place).toBeUndefined();
  expect(spot('雙流', 30.58, 103.9483, 'CN').place?.id).not.toBe('iata:CTU');
  expect(
    locationForViewer({ ...arrival, place: { ...arrival.place!, id: 'saved:manual' } }, true)?.place
      ?.id
  ).toBe('saved:manual');
});

it.each([
  ['宽窄巷子', '寬窄巷子', 'CN', 30.665, 104.055],
  ['陕西省历史博物馆', '陝西省歷史博物館', 'CN', 34.22, 108.95],
  ['明寳石餐廳', '明寶石餐廳', 'HK', 22.278, 114.175],
  ['明宝石餐厅', '明寶石餐廳', 'HK', 22.278, 114.175],
  ['占卜館', '占卜館', 'HK', 22.278, 114.175],
  ['拉查达慕农拳击馆', '拉查達慕農拳擊館', 'TH', 13.76, 100.51],
  ['成都春熙路中心希尔顿花园酒店', '成都春熙路中心希爾頓花園酒店', 'CN', 30.65, 104.08],
] as const)(
  'displays and finds %s in Traditional Chinese while retaining raw evidence',
  (raw, zh, code, lat, lon) => {
    const point = resolveLocation({
      name: raw,
      names: { zh: raw, 'zh-CN': raw, en: 'Hotel', jp: 'ホテル' },
      display_name: raw,
      lat,
      lon,
      country_code: code,
      picker: { kind: 'hotel', osm: 'way:1234' },
    })!;
    expect(locationName(point, 'zh')).toBe(zh);
    expect(locationName(point, 'zh-CN')).toBe(raw);
    expect(locationName(point, 'jp')).toBe('ホテル');
    expect(point.place).toMatchObject({ id: 'osm:way:1234', originalName: raw });
    for (const search of [raw, zh]) {
      expect(
        footprints([trip('a', point)], [], { ...opts, search, filter: 'sights' }).past.places
      ).toMatchObject([{ name: zh }]);
    }
  }
);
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
it('rolls verified Bangkok area pins into an existing city without inventing a visit', () => {
  const pier = resolveLocation({
    name: 'Old pier',
    display_name: 'Old pier',
    country_code: 'TH',
    lat: 13.71,
    lon: 100.52,
    picker: { osm: 'node:9001', kind: 'pier' },
  })!;
  expect(pier.place).toMatchObject({ parentId: 'admin:TH-10', type: 'poi' });
  const trips = [trip('a', null), trip('b', bangkok), trip('c', null, null)];
  const rows = [
    visits(pier, [1, 2]),
    visits(bangkok, [1, 2, 3, 5], 'b'),
    visits(airport, [4], 'b'),
    visits(pier, [1], 'c'),
  ];
  const { past, plans } = footprints(trips, rows, opts);
  expect(past).toMatchObject({ cities: 1, days: 7, stays: 4 });
  expect(past.places.map((p) => p.name)).toEqual(['曼谷', '沙沒巴干府']);
  expect(past.places[0]).toMatchObject({ weight: 6, lat: bangkok.lat, lon: bangkok.lon });
  expect(past.places[0].stays.map((s) => s.place.id)).toContain(pier.place!.id);
  expect(plans).toMatchObject({ cities: 0, days: 1 });
  expect(footprints(trips, rows, { ...opts, filter: 'sights' }).past).toMatchObject({
    cities: 0,
    places: [{ name: 'Old pier', weight: 2 }],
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
it('keeps malformed legacy names in the review queue without breaking search', () => {
  const bad = resolveLocation({ ...bangkok, name: 7 })!;
  const data = [visits(bad, [2]), visits(bad, [1])];
  const trips = [trip('a', bad)];
  expect(footprints(trips, data, opts).past.review).toMatchObject([
    { source: 'destination', reason: 'invalid', name: '' },
    { source: 'day', dayNumber: 1, reason: 'invalid', name: '' },
    { source: 'day', dayNumber: 2, reason: 'invalid', name: '' },
  ]);
  expect(footprints(trips, data, { ...opts, search: '曼谷' }).past.review).toHaveLength(0);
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

it('keeps regional stops and their anchor stable when the database returns groups out of order', () => {
  const first = spot('灣仔', 22.28, 114.17, 'CN');
  const last = spot('元朗', 22.44, 114.02, 'CN');
  const trips = [trip('a', null)];
  for (const rows of [
    [visits(last, [3]), visits(first, [2, 1])],
    [visits(first, [1, 2]), visits(last, [3])],
  ]) {
    const { past } = footprints(trips, rows, opts);
    expect(past.places).toHaveLength(1);
    expect(past.places[0]).toMatchObject({ lat: first.lat, lon: first.lon });
    expect(past.places[0].records.map((r) => r.dayNumber)).toEqual([1, 2, 3]);
  }
});

it('orders visible countries, provinces and places by their own totals and displayed labels', () => {
  const trips = [trip('a', null), trip('b', null, '2024-01-01')];
  const data = [
    visits(bangkok, [1, 2, 3, 4, 5]),
    visits(spot('大阪市', 34.68, 135.5, 'JP'), [1, 2, 3], 'b'),
    visits(spot('堺市', 34.57, 135.48, 'JP'), [4, 5, 6], 'b'),
    visits(spot('京都市', 35.01, 135.76, 'JP'), [7, 8, 9, 10], 'b'),
    visits(spot('東京灣', 35.51, 139.87, 'JP'), [11], 'b'),
  ];
  function rows(sort: FootprintOptions['sort'], locale = 'en', search = '') {
    const countries = new Intl.DisplayNames(locale === 'zh' ? 'zh-TW' : locale, { type: 'region' });
    const options = { ...opts, sort, locale, countries, search };
    const { past } = footprints(trips, data, options);
    return footprintRows(past.places, options, 'Other');
  }
  expect(rows('recent').map((c) => c.key)).toEqual(['TH', 'JP']);
  expect(rows('days')).toMatchObject([
    {
      key: 'JP',
      weight: 11,
      children: [
        { key: 'admin:JP-27', weight: 6, children: [{ name: 'Osaka' }, { name: 'Sakai' }] },
        { name: 'Kyoto', weight: 4 },
        {
          name: 'Tokyo Bay',
          weight: 1,
          pins: [{ level: 'poi', records: [{ place: { type: 'water' } }] }],
        },
      ],
    },
    { key: 'TH', weight: 5 },
  ]);
  expect(rows('days', 'en', 'Kyoto')).toMatchObject([{ key: 'JP', weight: 4 }]);
  const names = rows('name');
  expect(names.map((c) => c.name)).toEqual(['Japan', 'Thailand']);
  expect(names[0].children!.map((r) => r.name)).toEqual(['Kyoto', 'Ōsaka Prefecture', 'Tokyo Bay']);
  const zh = rows('name', 'zh');
  expect(zh.map((c) => c.name)).toEqual(['日本', '泰國']);
  expect(zh[0].children!.map((r) => r.name)).toEqual(
    ['大阪府', '東京灣', '京都市'].sort(new Intl.Collator('zh-TW').compare)
  );
});

it('keeps daily observations scoped to the selected trip and region', () => {
  const kyoto = spot('京都市', 35.01, 135.76, 'JP');
  const trips = [trip('a', bangkok), trip('b', airport), trip('missing', null)];
  const rows = [
    visits(airport, [4, 7]),
    visits(bangkok, [1, 2, 3, 5, 8]),
    visits(kyoto, [6]),
    visits(airport, [2], 'a', 'activity'),
    visits(kyoto, [5], 'b'),
  ];
  const single = footprints(trips, rows, { ...opts, tripId: 'a', sort: 'name' });
  expect(single.past.places.flatMap((p) => p.records).every((r) => r.tripId === 'a')).toBe(true);
  const th = footprints(trips, rows, { ...opts, region: 'TH', tripId: 'a' });
  expect(th.past.trips).toHaveLength(1);
  expect(th.past.days).toBe(7);
  expect(th.past.review).toEqual([]);
  expect([...th.visitedCountries]).toEqual(['TH']);
  expect(footprints(trips, rows, { ...opts, region: 'MO' }).past.trips).toEqual([]);
});

it('retains a flight home on the route without adding a city, stay, heat or revisit', () => {
  const city = spot('臺中市', 24.15, 120.67, 'TW');
  const macau = spot('澳門', 22.19, 113.54, 'MO');
  const home = visits(city, [5]);
  home.records[0].passage = 'flight';
  const trips = [trip('a', null), trip('b', city, '2024-01-01')];
  const rows = [visits(macau, [4]), home];
  const single = footprints(trips, rows, { ...opts, tripId: 'a' });
  expect(single.past).toMatchObject({ days: 1, cities: 1, stays: 1 });
  expect([...single.visitedCountries]).toEqual(['MO']);
  expect(single.past.places.find((p) => p.countryCode === 'TW')).toMatchObject({
    tripIds: [],
    weight: 0,
    stays: [],
  });
  expect(single.past.places.find((p) => p.countryCode === 'TW')?.records).toMatchObject([
    { dayNumber: 5, passage: 'flight' },
  ]);
  const all = footprints(trips, rows, opts);
  const pin = all.past.places.find((p) => p.countryCode === 'TW')!;
  expect(pin).toMatchObject({ tripIds: ['b'], recent: '2024-01-01', weight: 0 });
  expect(tripCounts([pin])).toEqual({ visit: 1, transfer: 0, flight: 1 });
  const alsoStayed = footprints(trips, [...rows, visits(city, [1])], opts);
  expect(tripCounts(alsoStayed.past.places.filter((p) => p.countryCode === 'TW'))).toEqual({
    visit: 2,
    transfer: 0,
    flight: 0,
  });
  expect(alsoStayed.past).toMatchObject({ days: 2, stays: 2 });
});

it('compares airports within the same trip, country, status and query before the type filter', () => {
  const tpe = spot('桃園國際機場', 25.078, 121.233, 'TW');
  const city = spot('臺中市', 24.15, 120.67, 'TW');
  const flight = (id: string, passage: 'flight' | 'transfer' = 'flight') => {
    const row = visits(city, [1, 5], id);
    for (const record of row.records) record.passage = passage;
    return row;
  };
  const trips = [
    trip('a', null),
    trip('b', null),
    trip('c', city),
    trip('d', null),
    trip('e', null, null),
  ];
  const data = [
    flight('a'),
    visits(tpe, [1, 5], 'a', 'activity'),
    flight('b'),
    visits(airport, [1], 'b', 'activity'),
    flight('c'),
    flight('d'),
    flight('d', 'transfer'),
    flight('e'),
  ];
  const filter = { ...opts, filter: 'airports' as const };
  const result = footprints(trips, data, filter);
  expect(result.past.airportGaps).toEqual([{ code: 'TW', total: 2, matched: 1, missing: 1 }]);
  expect(result.plans.airportGaps).toEqual([{ code: 'TW', total: 1, matched: 0, missing: 1 }]);
  expect(result.past.places.map((p) => p.countryCode).sort()).toEqual(['TH', 'TW']);
  expect(result.plans.places).toHaveLength(0);
  for (const extra of [
    { region: 'TH' },
    { tripId: 'a' },
    { search: '桃園' },
    { filter: 'all' as const },
  ]) {
    expect(footprints(trips, data, { ...filter, ...extra }).past.airportGaps).toEqual([]);
  }
});

it('uses the last actual visit for the pin, region and revisit multiplier even after a connection', () => {
  const hk = spot('香港', 22.28, 114.17, 'HK');
  const tr = visits(hk, [1, 5], 'a', 'activity');
  for (const record of tr.records) record.passage = 'transfer';
  const air = visits(hk, [5], 'a', 'activity');
  air.records[0].passage = 'flight';
  const visit = spot('灣仔', 22.278, 114.175, 'HK');
  const trips = [trip('a', null), trip('b', null, '2023-01-01'), trip('c', null, '2024-01-01')];
  const model = footprints(
    trips,
    [air, tr, visits(visit, [1, 2], 'b'), visits(bangkok, [1], 'c')],
    opts
  );
  expect(model.past.places.map((p) => p.name)).toEqual(['曼谷', '香港']);
  const pin = model.past.places[1];
  expect(pin).toMatchObject({
    lat: visit.lat,
    lon: visit.lon,
    recent: '2023-01-01',
    tripIds: ['b'],
    weight: 2,
  });
  expect(tripCounts([pin])).toEqual({ visit: 1, transfer: 1, flight: 0 });
  const only = footprints(trips, [air, tr], { ...opts, tripId: 'a' });
  expect(only.past).toMatchObject({
    cities: 0,
    stays: 0,
    days: 0,
    missing: [],
    places: [{ tripIds: [], name: '香港' }],
  });
  expect(only.countryPins).toHaveLength(0);
  expect(only.countries).toHaveLength(0);
  expect(only.regions).toEqual(['HK']);
  const stop = visits(visit, [2], 'a', 'activity');
  expect(tripCounts(footprints(trips, [air, tr, stop], opts).past.places)).toEqual({
    visit: 1,
    transfer: 0,
    flight: 0,
  });
});

it('counts departures separately across regions without masking a visit or a future plan', () => {
  const tpe = spot('桃園國際機場', 25.078, 121.233, 'TW');
  const tainan = spot('臺南市', 22.99, 120.21, 'TW');
  const trips = [trip('a', null), trip('b', null, '2023-01-01'), trip('c', tainan, null)];
  const departures = [visits(tpe, [1, 4], 'a', 'activity'), visits(tpe, [1], 'b', 'activity')];
  const only = footprints(trips, departures, opts);
  expect(only.past.places[0].tripIds).toEqual([]);
  expect(only.past.trips).toHaveLength(2);
  expect(only.visitedCountries.size).toBe(0);
  expect([...only.plannedCountries]).toEqual(['TW']);
  expect(only.countryPins.map((p) => p.key)).toEqual([only.plans.places[0].key]);
  const model = footprints(trips, [...departures, visits(tainan, [2], 'b')], opts);
  expect(model.past).toMatchObject({ cities: 1, days: 1, stays: 1 });
  expect(tripCounts(model.past.places)).toEqual({ visit: 1, transfer: 0, flight: 1 });
  expect(footprintRows(model.past.places, opts, '其他')[0].recent).toBe('2023-01-01');
  expect(model.countries).toEqual([
    {
      code: 'TW',
      planned: false,
      visits: 1,
      returnKeys: [model.plans.places[0].key],
      returnTrips: 1,
      keys: [model.past.places.find((p) => p.tripIds.length)!.key],
    },
  ]);
  expect(model.plannedCountries.size).toBe(0);
});

it.each([
  [
    '沙田',
    22.39,
    114.19,
    'hk:sha-tin',
    ['香港沙田區', '沙田区', 'Shatin District', 'Sha Tin, Hong Kong'],
  ],
  [
    '灣仔',
    22.278,
    114.175,
    'hk:wan-chai',
    ['湾仔区', '香港灣仔', '香港特別行政區灣仔區', 'Wan Chai District', 'Wanchai, Hong Kong'],
  ],
  [
    '元朗',
    22.44,
    114.02,
    'hk:yuen-long',
    ['元朗區', '香港元朗区', 'Yuen-Long', 'Hong Kong Yuen Long District'],
  ],
] as const)(
  'finds %s by district aliases and the original address without reclassifying venues',
  (name, lat, lon, id, aliases) => {
    const venue = resolveLocation({
      name: 'Nice Café',
      lat,
      lon,
      country_code: 'HK',
      display_name: 'Nice Café, ' + aliases[0] + ', Hong Kong',
      picker: { osm: 'node:2001', kind: 'cafe' },
    })!;
    const trips = [trip('a', venue), trip('b', null)];
    const district = visits(spot(name, lat, lon, 'CN'), [2], 'b');
    expect(district.place?.id).toBe(id);
    for (const search of aliases) {
      const options = { ...opts, search };
      const { past } = footprints(trips, [district], options);
      expect(past, search).toMatchObject({ days: 1, cities: 1, places: [{ tripIds: ['a', 'b'] }] });
      const sights = footprints(trips, [district], { ...options, filter: 'sights' });
      expect(sights.past.places, search).toMatchObject([
        { name: 'Nice Café', tripIds: ['a'], records: [{ areaId: id, place: { type: 'poi' } }] },
      ]);
      expect(
        footprints(trips, [district], { ...options, filter: 'towns' }).past.places
      ).toMatchObject([{ name, tripIds: ['b'] }]);
      expect(
        footprints(trips, [district], { ...options, filter: 'airports' }).past.places
      ).toHaveLength(0);
    }
  }
);

it('never adds a district from proximity, a partial street name, conflicting evidence or another record', () => {
  const hk = spot('香港', 22.278, 114.175, 'HK');
  for (const display_name of [
    '香港',
    '灣仔道, 香港',
    '元朗區, 香港',
    'Wan Chai, Yuen Long, Hong Kong',
  ]) {
    for (const search of ['香港灣仔區', 'Yuen Long']) {
      expect(
        footprints([trip('a', { ...hk, display_name })], [], { ...opts, search }).past.places
      ).toHaveLength(0);
    }
  }
  const samePlace = visits(hk, [1, 2]);
  samePlace.records[1].areaId = 'hk:wan-chai';
  expect(
    footprints([trip('a', null)], [samePlace], { ...opts, search: '灣仔' }).past
  ).toMatchObject({
    days: 1,
    places: [{ records: [{ dayNumber: 2 }], stays: [{ start: 2, end: 2 }] }],
  });
  const unknown = spot('宽窄巷子', 30.665, 104.055, 'CN');
  const pending = footprints([trip('a', unknown)], [], { ...opts, search: '寬窄巷子' }).past;
  expect(pending.reviewGroups).toMatchObject([{ name: '寬窄巷子', pin: { name: '寬窄巷子' } }]);
  expect(pending.review[0].name).toBe('宽窄巷子');
});
