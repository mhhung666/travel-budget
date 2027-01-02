import { describe, it, expect } from 'vitest';
import { itineraryRoute, type RouteDay } from '@/lib/places/itineraryRoute';
import { catalogueLocation } from '@/lib/places/dayCatalogue';
import { transportText } from '@/lib/places/transport';
import { resolveLocation } from '@/lib/places/resolve';
import { sameArea } from '@/lib/places/routePoints';

const rail = (fromStation: string, toStation: string, time: string, trainNumber = 'G123') => ({
  type: 'ground_transport' as const,
  title: '高鐵',
  time,
  ticketDetails: { kind: 'rail' as const, fields: { fromStation, toStation, trainNumber } },
});
const flight = (from: string, to: string, time: string, title = 'Flight') => ({
  type: 'flight' as const,
  title,
  time,
  ticketDetails: { kind: 'flight' as const, fields: { from, to, flightNumber: 'BR180' } },
});
const ride = (locationName: string, time: string) => ({
  type: 'ground_transport' as const,
  title: '接駁',
  time,
  locationName,
});
const airport = resolveLocation({
  name: '桃園機場',
  lat: 25.078,
  lon: 121.233,
  country_code: 'TW',
  display_name: '桃園機場',
})!;
const bkk = catalogueLocation('ne:1159151509')!;
const nagoya = catalogueLocation('ne:1159149959')!;
const day = (
  dayNumber: number,
  activities: RouteDay['activities'],
  location?: RouteDay['location']
) => ({ dayNumber, activities, location });
const path = (days: RouteDay[]) => itineraryRoute(days).legs.map((l) => [l.from.name, l.to.name]);

describe('activity routes', () => {
  it.each([
    ['關西國際機場第一航廈', 'terminal', 'JP', 34.435, 135.243, 'KIX'],
    ['関西国際空港 第2ターミナル', 'building', 'JP', 34.436, 135.228, 'KIX'],
    ['Osaka Kansai Airport (KIX) Terminal 1', 'airport_terminal', 'JP', 34.434, 135.24, 'KIX'],
    ['大阪國際機場 (ITM)', 'terminal', 'JP', 34.781, 135.441, 'ITM'],
    ['香港機場', 'aerodrome', 'CN', 22.312, 113.915, 'HKG'],
    ['香港机场 1号航站楼', 'terminal', 'CN', 22.312, 113.935, 'HKG'],
    ['Hong Kong Airport T1', 'terminal', 'HK', 22.312, 113.935, 'HKG'],
  ] as const)(
    'agrees on the airport for the pick, label and flight %s',
    (name, kind, country_code, lat, lon, code) => {
      const pin = resolveLocation({
        name,
        display_name: name,
        country_code,
        lat,
        lon,
        picker: { kind, category: 'aeroway', osm: 'way:6034' },
      })!;
      expect(pin.place).toMatchObject({
        id: 'iata:' + code,
        type: 'airport',
        countryCode: code === 'HKG' ? 'HK' : 'JP',
        lat,
        lon,
      });
      const route = itineraryRoute([
        day(1, [
          { ...flight('TPE', code, '06:00'), fromLocation: airport, location: pin },
          ride(name + ' → ' + (code === 'HKG' ? '深圳北' : '大阪'), '13:00'),
        ]),
      ]);
      expect(route.legs).toHaveLength(2);
      expect(route.legs[0].to.id).toBe(pin.place!.id);
      expect(route.legs[1].from).toEqual(route.legs[0].to);
      expect(route.issues).toEqual([]);
    }
  );

  it('checks the airport parent of a numbered terminal, never the surrounding shops or a train station', () => {
    const pin = {
      name: 'Terminal 2',
      display_name: 'Terminal 2, Kansai International Airport, Osaka, Japan',
      country_code: 'JP',
      lat: 34.436,
      lon: 135.228,
      picker: { kind: 'terminal', category: 'aeroway', osm: 'node:6234' },
    };
    expect(resolveLocation(pin)?.place?.id).toBe('iata:KIX');
    for (const kind of ['hotel', 'cafe', 'station']) {
      expect(resolveLocation({ ...pin, picker: { ...pin.picker, kind } })?.place).toMatchObject({
        type: 'poi',
        id: 'osm:node:6234',
      });
    }
    for (const name of ['関西空港駅', 'Kansai Airport Hotel', '大阪國際機場 (ITM)']) {
      expect(resolveLocation({ ...pin, name, display_name: name })?.place?.id).not.toBe('iata:KIX');
    }
  });

  it('recovers the named airport from a legacy terminal without changing an explicit manual POI', () => {
    const raw = {
      name: '泉佐野市',
      display_name: '関西国際空港 第1ターミナル, 泉佐野市, 大阪府',
      country_code: 'JP',
      lat: 34.435,
      lon: 135.244,
    };
    const previous = {
      ...raw,
      place: {
        ...airport.place!,
        countryCode: 'JP',
        type: 'poi' as const,
        name: '関西国際空港 第1ターミナル',
        lat: raw.lat,
        lon: raw.lon,
        id: 'geo:old',
      },
    };
    expect(resolveLocation(raw, previous)?.place?.id).toBe('iata:KIX');
    expect(
      resolveLocation(raw, { ...previous, place: { ...previous.place, id: 'saved:manual' } })?.place
        ?.id
    ).toBe('saved:manual');
  });

  it('requires a real flight endpoint even when an airport hotel shares its city', () => {
    const hotel = resolveLocation({
      name: '富豪機場酒店',
      display_name: '富豪機場酒店, 香港',
      lat: 22.3193,
      lon: 113.934,
      country_code: 'HK',
    })!;
    const route = itineraryRoute([
      day(1, [{ ...flight('TPE', 'HKG', '06:00'), fromLocation: airport, location: hotel }]),
    ]);
    expect(route.legs).toEqual([]);
    expect(route.issues).toMatchObject([
      { kind: 'conflict', to: { code: 'HKG' }, alternativeTo: { name: '富豪機場酒店' } },
    ]);
  });

  it('recognizes Kansai across localized terminal pins, flight tickets and Osaka city labels', () => {
    const kansai = {
      name: '関西国際空港',
      display_name: '関西国際空港, 大阪府',
      country_code: 'JP',
      lat: 34.435,
      lon: 135.244,
      picker: { kind: 'aerodrome', osm: 'way:9876' },
    };
    const osaka = catalogueLocation('ne:1159151537')!;
    const arrive = resolveLocation(kansai)!;
    expect(arrive.place).toMatchObject({ type: 'airport', id: 'iata:KIX', countryCode: 'JP' });
    const route = itineraryRoute([
      day(
        1,
        [
          {
            ...flight('TPE', 'KIX', '08:00', '臺北 → 大阪'),
            fromLocation: airport,
            location: arrive,
          },
          ride('大阪關西機場 → 大阪市', '13:00'),
        ],
        osaka
      ),
      day(3, [
        ride('大阪 → Kansai International Airport', '10:00'),
        { ...flight('KIX', 'TPE', '14:00'), fromLocation: osaka, location: airport },
      ]),
    ]);
    expect(route.issues).toEqual([]);
    expect(route.legs.map(({ from, to }) => [from.id, to.id])).toEqual([
      ['iata:TPE', 'iata:KIX'],
      ['iata:KIX', osaka.place.id],
      [osaka.place.id, 'iata:KIX'],
      ['iata:KIX', 'iata:TPE'],
    ]);
    expect(route.legs[0].to.names.zh).toBe('關西國際機場');
    expect(route.legs[3].from).toEqual(route.legs[0].to);
    expect(resolveLocation({ ...kansai, lat: 35, lon: 136 })?.place?.id).not.toBe('iata:KIX');
  });

  it('does not merge different airports in Osaka or infer an airport from a city', () => {
    const route = itineraryRoute([
      day(1, [flight('TPE', 'KIX', '08:00'), flight('ITM', 'HND', '14:00')]),
    ]);
    expect(route.issues).toMatchObject([
      { kind: 'missing', from: { name: '關西國際機場' }, to: { name: '大阪國際機場' } },
    ]);
    expect(
      itineraryRoute([day(1, [flight('TPE', 'KIX', '08:00', 'TPE → 伊丹空港')])]).legs
    ).toEqual([]);
    expect(
      itineraryRoute([day(1, [{ type: 'flight', title: 'TPE → 大阪' }])]).legs[0].to
    ).toMatchObject({
      id: 'ne:1159151537',
      approximate: true,
    });
  });

  it('does not let a city pick conceal incompatible IATA codes for the same endpoint', () => {
    const osaka = catalogueLocation('ne:1159151537')!;
    const route = itineraryRoute([
      day(1, [
        { ...flight('TPE', 'KIX', '08:00', 'TPE → ITM'), fromLocation: airport, location: osaka },
      ]),
    ]);
    expect(route.legs).toEqual([]);
    expect(route.issues).toMatchObject([
      {
        kind: 'conflict',
        day: 1,
        from: { code: 'TPE' },
        to: { code: 'KIX', name: '關西國際機場' },
        alternativeTo: { code: 'ITM', name: '大阪國際機場' },
        pendingLeg: { index: 0, time: '08:00', mode: 'flight' },
      },
    ]);
    expect(route.issues[0]).not.toHaveProperty('alternativeFrom');
    expect(Object.keys(route.issues[0].to!).sort()).toEqual(['code', 'name', 'names']);
  });

  it('puts disputed flights in time order without counting, drawing or bridging them', () => {
    const route = itineraryRoute([
      day(1, [
        flight('HND', 'TPE', '21:30'),
        { ...flight('KIX', 'HND', '10:45', 'ITM → HND'), endTime: '12:00', endDayOffset: 0 },
        flight('TPE', 'KIX', '08:00'),
        flight('ITM', 'HND', '11:00', 'KIX → HND'),
      ]),
    ]);
    expect(route.legs.map((l) => l.time)).toEqual(['08:00', '21:30']);
    expect(route.issues).toMatchObject([
      {
        kind: 'conflict',
        pendingLeg: { index: 1, mode: 'flight', time: '10:45', endTime: '12:00', endDayOffset: 0 },
      },
      { kind: 'conflict', pendingLeg: { index: 1, mode: 'flight', time: '11:00' } },
    ]);
  });

  it('identifies both disputed ends without passing through unrecognised ticket fields', () => {
    const { issues, legs } = itineraryRoute([
      day(1, [
        flight('KIX', 'TPE', '08:00', 'ITM → HKG'),
        flight('private-field', 'HKG', '19:00', 'KIX → HKG'),
      ]),
    ]);
    expect(legs).toEqual([]);
    expect(issues).toMatchObject([
      {
        from: { code: 'KIX' },
        to: { code: 'TPE' },
        alternativeFrom: { code: 'ITM' },
        alternativeTo: { code: 'HKG' },
      },
      { kind: 'conflict', from: { code: 'KIX' }, alternativeFrom: null },
    ]);
    expect(JSON.stringify(issues)).not.toContain('private-field');
  });

  it('uses one NGO route node for localized ground picks, old OSM metadata, IATA and ticket names', () => {
    const oldPick = {
      name: 'Central Japan International Airport',
      display_name: 'Central Japan International Airport, Tokoname',
      country_code: 'JP',
      lat: 34.86,
      lon: 136.81,
      picker: { kind: 'aerodrome', osm: 'way:123456' },
    };
    const original = resolveLocation({ ...oldPick, name: 'Terminal' })!;
    expect(original.place?.id).toBe('osm:way:123456');
    const omachi = catalogueLocation('jp:20212')!;
    const route = itineraryRoute([
      day(1, [
        flight('TPE', 'NGO', '07:00'),
        {
          ...ride('', '10:00'),
          fromLocation: { ...oldPick, place: original.place },
          location: omachi,
        },
        ride('大町市 → 名古屋中部国际机场', '12:00'),
        { type: 'flight', time: '18:00', title: 'Central Japan International Airport → TPE' },
      ]),
    ]);
    expect(route.issues).toEqual([]);
    expect(route.legs).toHaveLength(4);
    const [out, drive, back, home] = route.legs;
    expect(out.to).toMatchObject({ id: 'iata:NGO', name: '名古屋中部國際機場' });
    expect([drive.from, back.to, home.from]).toEqual([out.to, out.to, out.to]);
    expect(
      itineraryRoute([day(1, [flight('TPE', 'NGO', '07:00')], catalogueLocation('jp:23216'))])
        .issues
    ).toEqual([]);
  });
  it('uses proximity only for compatible points lacking a shared directory identity', () => {
    const [out, other] = itineraryRoute([
      day(1, [flight('TPE', 'NGO', '07:00'), flight('NKM', 'TPE', '12:00')]),
    ]).legs;
    const nearby = {
      ...out.to,
      id: 'osm:way:1',
      cityId: undefined,
      lat: 34.861,
      name: 'Airport terminal',
    };
    expect(sameArea(out.to, nearby)).toBe(true);
    expect(sameArea(out.to, { ...nearby, countryCode: 'CN' })).toBe(false);
    expect(sameArea(out.to, { ...nearby, lat: 35.26 })).toBe(false);
    expect(sameArea(out.to, { ...nearby, type: 'poi' })).toBe(false);
    expect(sameArea(out.to, other.from)).toBe(false);
    expect(sameArea(out.to, { ...out.to, id: 'iata:NKM' })).toBe(false);
    const [train] = itineraryRoute([day(1, [rail('信濃大町站', '白馬站', '09:00')])]).legs;
    const entrance = { ...train.from, id: 'osm:node:1', cityId: undefined, lat: 36.5005 };
    expect(sameArea(train.from, entrance)).toBe(true);
    expect(sameArea(train.from, { ...entrance, lat: 36.51 })).toBe(false);
    expect(sameArea(train.from, { ...entrance, cityId: train.to.cityId })).toBe(false);
  });
  it.each([
    [
      '台中 桃園 香港 深圳 陽朔 廣州南 珠海 澳門 台中',
      [1, 7],
      '臺中市 桃園市 香港 深圳市 陽朔縣 廣州南站 珠海市 澳門 臺中市',
    ],
    [
      '桃園 名古屋 大町 白馬 松本 名古屋 桃園',
      [0, 5],
      '桃園市 名古屋市 大町市 白馬村 松本市 名古屋市 桃園市',
    ],
  ] as const)(
    'resolves unambiguous short city names for the whole route %s',
    (names, flights, expected) => {
      const stops = names.split(' ');
      const route = itineraryRoute([
        day(
          1,
          stops.slice(1).map((end, i) => ({
            title: stops[i] + ' → ' + end,
            type: flights.some((n) => n === i) ? 'flight' : 'ground_transport',
          }))
        ),
      ]);
      expect(route.legs).toHaveLength(stops.length - 1);
      expect([route.legs[0].from.name, ...route.legs.map((leg) => leg.to.name)]).toEqual(
        expected.split(' ')
      );
      expect(route.issues).toEqual([]);
    }
  );
  it('retains ambiguous names without ground context, and never assumes the Japanese place on another continent', () => {
    expect(path([day(1, [ride('白馬 → 松本', '09:00')])])).toEqual([['白馬村', '松本市']]);
    expect(path([day(1, [ride('Edmonton → 白馬', '09:00')])])).toEqual([['艾德蒙頓', '白馬市']]);
    expect(path([day(1, [ride('白馬 → 溫哥華', '09:00')])])).toEqual([]);
    expect(path([day(1, [{ type: 'flight', title: '白馬 → 名古屋' }])])).toEqual([]);
  });
  it('joins the airport and train even with legacy mainland station picks and no day in Hong Kong', () => {
    const west = {
      name: '香港西九龙站',
      display_name: '香港西九龙站, 油尖旺區, 香港, 中国',
      country_code: 'CN',
      lat: 22.304,
      lon: 114.165,
      picker: { osm: 'node:81', kind: 'station', city: '油尖旺區', category: 'railway' },
    };
    const north = {
      name: '深圳北站',
      display_name: '深圳北站, 龙华区, 深圳市, 广东省, 中国',
      country_code: 'CN',
      lat: 22.6135,
      lon: 114.025,
      picker: { osm: 'way:82', kind: 'station', city: '龙华区', category: 'railway' },
    };
    const old = {
      ...west,
      place: {
        ...airport.place!,
        id: 'osm:node:81',
        type: 'poi' as const,
        name: west.name,
        lat: west.lat,
        lon: west.lon,
        countryCode: 'CN',
      },
    };
    const start = resolveLocation(west, old)!;
    const hkg = {
      ...west,
      name: '香港機場',
      display_name: '香港機場, 香港, 中國',
      picker: undefined,
      lat: 22.312,
      lon: 113.915,
    };
    expect(
      resolveLocation(hkg, {
        ...hkg,
        place: { ...old.place, id: 'geo:old', lat: hkg.lat, lon: hkg.lon },
      })?.place
    ).toMatchObject({ id: 'iata:HKG', type: 'airport', countryCode: 'HK' });
    expect(start.place).toMatchObject({ countryCode: 'HK', city: { name: '香港' }, lat: west.lat });
    expect(resolveLocation(north)?.place?.city?.name).toBe('深圳市');
    const train = {
      ...rail('西九龍', '深圳北', '11:30', 'G6524'),
      fromLocation: old,
      location: north,
    };
    const legs = [flight('TPE', 'HKG', '07:00'), train, rail('深圳北站', '陽朔站', '14:00')];
    const result = itineraryRoute([day(1, legs)]);
    expect(result.stays).toEqual([]);
    expect(result.issues).toEqual([]);
    expect(result.legs).toHaveLength(3);
    expect(result.legs[1]).toMatchObject({
      transferFrom: result.legs[0].id,
      from: { name: '香港西九龍站', countryCode: 'HK' },
      to: { name: '深圳北站', countryCode: 'CN' },
    });
    expect(result.legs[1].to).toEqual(result.legs[2].from);
    const connected = itineraryRoute([day(1, [...legs, ride('香港機場 → 西九龍站', '09:30')])]);
    expect(connected.issues).toEqual([]);
    expect(connected.legs[1].to).toEqual(connected.legs[2].from);
    expect(connected.legs.some((l) => l.transferFrom)).toBe(false);
    expect(resolveLocation({ ...west, picker: { ...west.picker, kind: 'cafe' } })?.place?.id).toBe(
      'osm:node:81'
    );
    expect(resolveLocation({ ...west, lat: 22.55, lon: 114.06 })?.place?.countryCode).toBe('CN');
  });

  it('retains explicit station names in the title alongside a generic city pair and checks incompatible sources', () => {
    const train = { ...ride('香港 → 深圳', '11:30'), title: 'G6524 香港西九龍站 → 深圳北站' };
    const result = itineraryRoute([day(1, [flight('TPE', 'HKG', '07:00'), train])]);
    expect(result.issues).toEqual([]);
    expect(result.legs[1]).toMatchObject({
      transferFrom: result.legs[0].id,
      from: { name: '香港西九龍站' },
      to: { name: '深圳北站' },
    });
    const partial = { ...train, locationName: '出發地 → 深圳北' };
    expect(itineraryRoute([day(1, [partial])]).legs[0].from.name).toBe('香港西九龍站');
    const different = { ...train, locationName: '廣州南 → 深圳北' };
    expect(itineraryRoute([day(1, [different])]).issues[0].kind).toBe('conflict');
    const unknown = { ...partial, title: '香港西九龍站 → 未知終點' };
    expect(itineraryRoute([day(1, [unknown])]).legs).toEqual([]);
    const disputed = { ...flight('TPE', 'KIX', '11:10', 'TPE → ITM'), locationName: '台北 → 大阪' };
    expect(itineraryRoute([day(1, [disputed])]).issues).toMatchObject([
      { kind: 'conflict', to: { code: 'KIX' }, alternativeTo: { code: 'ITM' } },
    ]);
  });

  it('keeps the cross-border train and distinguishes an unrecorded Hong Kong interchange', () => {
    const plane = { ...flight('TPE', 'HKG', '07:30', 'CX489'), endTime: '09:05' };
    const train = {
      ...rail('香港西九龙高铁站', '深圳北站', '11:30', 'G6524'),
      fromLocation: catalogueLocation('ne:1159151629'),
      location: catalogueLocation('ne:1159151215'),
    };
    const onward = rail('深圳北', '陽朔站', '13:00');
    const route = itineraryRoute([day(1, [train, plane, onward])]);
    expect(route.legs).toHaveLength(3);
    expect(route.legs[1]).toMatchObject({
      from: { name: '香港西九龍站', countryCode: 'HK' },
      to: { name: '深圳北站', countryCode: 'CN' },
      transferFrom: route.legs[0].id,
      service: 'G6524',
    });
    expect(route.legs[2].transferFrom).toBeUndefined();
    expect(route.issues).toEqual([]);
    const connected = itineraryRoute([day(1, [plane, ride('HKG → 西九龍', '10:00'), train])]);
    expect(connected.legs).toHaveLength(3);
    expect(connected.legs.every((leg) => !leg.transferFrom)).toBe(true);
    expect(connected.issues).toEqual([]);
    const missing = itineraryRoute([day(1, [plane, onward])]);
    expect(missing.legs[1].transferFrom).toBeUndefined();
    expect(missing.issues).toMatchObject([
      { kind: 'missing', from: { name: '香港國際機場' }, to: { name: '深圳北站' } },
    ]);
    const interrupted = itineraryRoute([day(1, [plane, ride('接駁車', '09:45'), train])]);
    expect(interrupted.legs[1].transferFrom).toBeUndefined();
    expect(interrupted.issues.map((i) => i.kind)).toEqual(['endpoints']);
    const ambiguous = itineraryRoute([day(1, [{ ...plane, endTime: '01:05' }, train])]);
    expect(ambiguous.legs[1].transferFrom).toBeUndefined();
    expect(ambiguous.issues.map((i) => i.kind)).toEqual(['offset']);
    expect(itineraryRoute([day(1, [plane]), day(2, [train])]).legs[1].transferFrom).toBeUndefined();
  });

  it('keeps all eight legs in Yangshuo, including short rail changes, in chronological order', () => {
    const trip = [
      day(5, [flight('MFM', 'RMQ', '12:35')], catalogueLocation('ne:1159150461')),
      day(
        4,
        [
          ride('珠海站 → 澳門機場', '15:00'),
          rail('广州南', '珠海站', '13:00'),
          rail('阳朔站', '廣州南站', '09:00'),
        ],
        catalogueLocation('ne:1159149085')
      ),
      day(
        1,
        [
          ride('HKG → 深圳北站', '18:00'),
          flight('TPE', 'HKG', '15:30'),
          ride('台中 → 桃園機場', '09:00'),
        ],
        catalogueLocation('ne:1159151215')
      ),
      day(2, [rail('深圳北站', '陽朔站', '11:00')], catalogueLocation('ne:1159150821')),
    ];
    const route = itineraryRoute(trip);
    expect(route.issues).toEqual([]);
    expect(route.legs.map((l) => l.day)).toEqual([1, 1, 1, 2, 4, 4, 4, 5]);
    expect(route.legs.map((l) => l.mode === 'flight')).toEqual([
      false,
      true,
      false,
      false,
      false,
      false,
      false,
      true,
    ]);
    expect(path(trip)).toEqual([
      ['臺中市', '臺灣桃園國際機場'],
      ['臺灣桃園國際機場', '香港國際機場'],
      ['香港國際機場', '深圳北站'],
      ['深圳北站', '陽朔站'],
      ['陽朔站', '廣州南站'],
      ['廣州南站', '珠海站'],
      ['珠海站', '澳門國際機場'],
      ['澳門國際機場', '臺中國際機場'],
    ]);
    expect(route.legs[3].service).toBe('G123');
    expect(route.legs[0].from.approximate).toBe(true);
  });
  it('connects both Hakuba flights with an unpinned transfer and multiple stops outside the overnight cities', () => {
    const days = [
      day(1, [
        { type: 'flight', title: 'BR128 桃園 (TPE) → 名古屋 (NGO)', time: '08:00' },
        ride('NGO → 信濃大町站', '13:10'),
      ]),
      day(2, [rail('信濃大町駅', '白馬駅', '10:12')], catalogueLocation('jp:20485')),
      day(5, [ride('白馬站 → 松本站', '11:12'), rail('松本站', '名古屋站', '15:20')]),
      day(6, [{ type: 'flight', title: '回程 NGO-TPE' }]),
    ] satisfies RouteDay[];
    expect(path(days)).toEqual([
      ['臺灣桃園國際機場', '名古屋中部國際機場'],
      ['名古屋中部國際機場', '信濃大町站'],
      ['信濃大町站', '白馬站'],
      ['白馬站', '松本站'],
      ['松本站', '名古屋站'],
      ['名古屋中部國際機場', '臺灣桃園國際機場'],
    ]);
    expect(itineraryRoute(days).issues).toEqual([]);
  });
  it('does not manufacture a route out of stay or destination evidence', () => {
    const r = itineraryRoute([day(1, [], bkk), day(2, [], nagoya), day(4, [], airport)]);
    expect(r.legs).toEqual([]);
    expect(r.hasTransport).toBe(false);
    expect(r.stays.map((s) => s.day)).toEqual([1, 2, 4]);
    expect(r.issues).toMatchObject([
      { kind: 'missing', fromDay: 1, day: 2 },
      { kind: 'area', day: 4 },
    ]);
  });
  it('does not ask for a leg already drawn between a stay label and the next departure', () => {
    const omachi = catalogueLocation('jp:20212')!;
    const hakuba = catalogueLocation('jp:20485')!;
    const matsumoto = catalogueLocation('ne:1159141263')!;
    const arrival = day(1, [ride('大町市 → 白馬村', '14:00')], omachi);
    const onward = day(2, [ride('白馬站 → 松本站', '09:00')], matsumoto);
    for (const next of [onward, day(2, [], hakuba)]) {
      const route = itineraryRoute([arrival, next]);
      expect(route.legs[0].to.name).toBe('白馬村');
      // The stay itself may need correction. The ride to Hakuba is present.
      expect(route.issues.map((issue) => issue.kind)).toEqual(['arrival']);
    }
    expect(itineraryRoute([arrival, day(2, [], matsumoto)]).issues.map((i) => i.kind)).toEqual([
      'arrival',
      'missing',
    ]);
    const returned = day(
      1,
      [ride('大町市 → 白馬村', '14:00'), ride('白馬村 → 大町市', '19:00')],
      omachi
    );
    expect(itineraryRoute([returned, onward]).issues).toMatchObject([{ kind: 'missing', day: 2 }]);
  });

  it('draws one Bangkok return for duplicate tickets while preserving separate flights and the source activities', () => {
    const back = { ...flight('BKK', 'TPE', '13:10', '回程'), endTime: '17:40', endDayOffset: 0 };
    const copy = { ...back, type: 'transport' as const, title: '返台機票' };
    const activities = [back, copy, { ...copy, title: '回程' }];
    const route = itineraryRoute([day(1, [flight('TPE', 'BKK', '07:00')]), day(3, activities)]);
    expect(route.legs).toHaveLength(2);
    expect(route.legs[1]).toMatchObject({ title: '回程', sameFlightTitles: ['返台機票', '回程'] });
    expect(route.issues).toEqual([]);
    expect(activities).toHaveLength(3);
    expect(back).not.toHaveProperty('sameFlightTitles');
    for (const other of [
      { ...copy, time: '14:00' },
      { ...copy, endTime: '17:41' },
      { ...copy, endDayOffset: 1 },
      {
        ...copy,
        ticketDetails: {
          kind: 'flight' as const,
          fields: { from: 'BKK', to: 'TPE', flightNumber: 'BR181' },
        },
      },
      { ...copy, ...flight('DMK', 'TPE', '13:10') },
    ]) {
      expect(itineraryRoute([day(1, [back, other])]).legs).toHaveLength(2);
    }
    expect(itineraryRoute([day(1, [back]), day(2, [copy])]).legs).toHaveLength(2);
    const unticketed = {
      type: 'flight' as const,
      title: 'BKK → TPE',
      time: '13:10',
      endTime: '17:40',
    };
    expect(itineraryRoute([day(1, [unticketed, unticketed])]).legs).toHaveLength(2);
  });
  it('understands a final flight home after the four Hakuba drives without hiding incomplete activities', () => {
    const itinerary = [
      day(
        1,
        [
          flight('TPE', 'NGO', '08:05', 'IT206'),
          ride('Central Japan International Airport → 信濃大町站', '12:00'),
        ],
        catalogueLocation('jp:20212')
      ),
      day(2, [ride('大町市 → 白馬村', '10:00')], catalogueLocation('jp:20485')),
      day(3, [ride('白馬村 → 松本市', '10:00')], catalogueLocation('ne:1159141263')),
      day(
        4,
        [
          ride('松本市 → 名古屋中部國際機場', '10:00'),
          { type: 'ground_transport', time: '12:00', title: '還車' },
          flight('NGO', 'TPE', '17:30', 'IT207'),
        ],
        catalogueLocation('ne:1159141263')
      ),
    ];
    const route = itineraryRoute(itinerary, { startDate: '2026-12-30', endDate: '2027-01-02' });
    expect(route.legs).toHaveLength(6);
    expect(route.issues).toEqual([{ day: 4, kind: 'endpoints', title: '還車' }]);
    // Neither a sparse itinerary nor a return in the middle of a trip ends it.
    for (const endDate of ['2027-01-03', null]) {
      expect(itineraryRoute(itinerary, { startDate: '2026-12-30', endDate }).issues).toContainEqual(
        expect.objectContaining({ kind: 'arrival', day: 4 })
      );
    }
  });
  it('checks actual return endpoints and the last leg, including a return after midnight', () => {
    const dates = { startDate: '2026-02-01', endDate: '2026-02-03' };
    const start = day(1, [ride('台中 → 桃園機場', '06:00'), flight('TPE', 'NGO', '10:00')], nagoya);
    const home = { ...flight('NGO', 'TPE', '23:25'), endTime: '01:10', endDayOffset: 1 };
    expect(itineraryRoute([start, day(2, [home]), day(3, [], nagoya)], dates).issues).toEqual([]);
    expect(
      itineraryRoute([start, day(3, [flight('NGO', 'HKG', '09:00')], nagoya)], dates).issues
    ).toMatchObject([{ kind: 'arrival', day: 3 }]);
    expect(
      itineraryRoute(
        [start, day(3, [flight('NGO', 'TPE', '09:00'), flight('TPE', 'HKG', '13:30')], nagoya)],
        dates
      ).issues
    ).toMatchObject([{ kind: 'arrival', day: 3 }]);
  });
  it('recognizes a return to the departure city through another airport without merging transfers', () => {
    const out = flight('BKK', 'NGO', '10:00');
    const back = flight('NGO', 'DMK', '15:00');
    const route = itineraryRoute([day(1, [out], nagoya), day(2, [back], nagoya)], {
      startDate: '2026-02-01',
      endDate: '2026-02-02',
    });
    expect(route.issues).toEqual([]);
    expect(itineraryRoute([day(1, [back, { ...out, time: '22:00' }])]).issues).toMatchObject([
      { kind: 'missing', from: { name: 'Bangkok' }, to: { name: '素萬那普國際機場' } },
    ]);
  });
  it('checks an overnight arrival against verified activities on the arrival day only', () => {
    const night = { ...flight('TPE', 'NGO', '23:30'), endTime: '02:30', endDayOffset: 1 };
    const breakfast = { title: '早餐', type: 'food' as const, location: nagoya, time: '08:00' };
    const omachi = catalogueLocation('jp:20212')!;
    const arrive = (activity: typeof breakfast | undefined) =>
      itineraryRoute([
        day(1, [breakfast, night]),
        day(2, activity ? [activity] : [], omachi),
        day(3, [], omachi),
      ]);
    const route = arrive(breakfast);
    expect(route.issues).toEqual([]);
    expect(route.legs).toHaveLength(1);
    expect(route.stays.map((stay) => stay.point.name)).toEqual(['大町市', '大町市']);
    for (const activity of [
      undefined,
      { ...breakfast, time: '01:00' },
      { ...breakfast, location: bkk },
    ]) {
      expect(arrive(activity).issues).toMatchObject([{ kind: 'arrival', day: 2 }]);
    }
  });
  it('does not expect a night transfer to stay at the hub or flag the departure area on arrival day', () => {
    const trip = [
      day(
        1,
        [
          flight('TPE', 'HKG', '16:00'),
          { ...flight('HKG', 'NGO', '23:30'), endTime: '02:30', endDayOffset: 1 },
        ],
        nagoya
      ),
      day(2, [], catalogueLocation('ne:1159151629')),
      day(3, [], nagoya),
    ];
    expect(itineraryRoute(trip).issues).toEqual([]);
    expect(itineraryRoute([trip[0], day(2, [], bkk)]).issues).toMatchObject([
      { kind: 'arrival', day: 2, to: { name: '曼谷' } },
    ]);
  });
  it('respects explicit arrival day, reports contradictory destinations and never treats a cancelled ticket as a leg', () => {
    const cancelled = {
      ...flight('HKG', 'TPE', '05:00'),
      ticketDetails: {
        kind: 'flight' as const,
        fields: { from: 'HKG', to: 'TPE', status: 'cancelled' as const },
      },
    };
    const route = itineraryRoute([
      day(1, [{ ...flight('TPE', 'NGO', '23:00'), endTime: '02:00', endDayOffset: 1 }, cancelled]),
      day(2, [], bkk),
    ]);
    expect(route.legs).toHaveLength(1);
    expect(route.legs[0]).toMatchObject({
      day: 1,
      endDayOffset: 1,
      time: '23:00',
      endTime: '02:00',
    });
    expect(route.issues).toMatchObject([
      { kind: 'arrival', day: 2, from: { name: '名古屋中部國際機場' }, to: { name: '曼谷' } },
    ]);
  });
  it('warns about missing endpoints, spliced connections, partial tickets, clock ambiguity and same-day gaps', () => {
    const route = itineraryRoute([
      day(1, [
        { ...flight('TPE', 'HKG', '08:00'), endTime: '06:00' },
        flight('NGO', 'TPE', '10:00'),
        { type: 'flight', title: 'TPE → HKG → BKK' },
        {
          type: 'flight',
          title: 'HKG → BKK',
          ticketDetails: { kind: 'flight', fields: { from: 'TPE' } },
        },
        { type: 'ground_transport', title: 'Taxi', location: airport },
        { type: 'food', title: 'HKG → BKK' },
      ]),
    ]);
    expect(route.legs).toHaveLength(2);
    expect(route.issues.map((i) => i.kind)).toEqual([
      'offset',
      'multiple',
      'conflict',
      'endpoints',
      'missing',
    ]);
  });
  it('uses ticket city names when airport codes are missing and tolerates a projection without any route fields', () => {
    const route = itineraryRoute([
      day(1, [
        {
          type: 'flight',
          title: 'Flight',
          ticketDetails: { kind: 'flight', fields: { fromCity: '桃園市', toCity: '名古屋' } },
        },
        {
          type: 'flight',
          title: 'NH123',
          ticketDetails: { kind: 'flight' } as NonNullable<
            RouteDay['activities']
          >[number]['ticketDetails'],
        },
      ]),
    ]);
    expect(route.legs).toMatchObject([
      { from: { name: '桃園市', approximate: true }, to: { name: '名古屋市', approximate: true } },
    ]);
    expect(route.issues).toEqual([{ kind: 'endpoints', day: 1, title: 'NH123' }]);
  });
  it('accepts only two authorized picks or explicit transport evidence', () => {
    const trip = [
      day(1, [{ type: 'ground_transport', title: 'Bus', fromLocation: bkk, location: nagoya }]),
    ];
    expect(itineraryRoute(trip).legs[0]).toMatchObject({
      from: { id: bkk.place.id },
      to: { id: nagoya.place.id },
    });
    expect(itineraryRoute([day(1, [ride('A random pier → Osaka', '09:00')])]).legs).toEqual([]);
  });
});

it('normalizes a single explicit route without changing old or multi-stop labels', () => {
  expect(transportText('tpe-ngo', 'flight')).toBe('TPE → NGO');
  expect(transportText('陽朔站  至  廣州南站', 'ground_transport')).toBe('陽朔站 → 廣州南站');
  expect(transportText('TPE → HKG → CTU', 'flight')).toBe('TPE → HKG → CTU');
  expect(transportText('A-to-B', 'food')).toBe('A-to-B');
});
