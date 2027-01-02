import { describe, expect, it } from 'vitest';
import { locationSchema } from '@/lib/validation';
import { placeMetadata, resolveLocation } from '@/lib/places/resolve';
import { locationForViewer } from '@/lib/places/project';
import { regionalCities, otherCities } from '@/lib/places/gazetteer';
import { findItineraryPlaces, tripPlaceLookup } from '@/lib/mcp/itineraryPlaces';
import { regionAt, regions } from '@/lib/places/regions';
import type { Location } from '@/types';

function point(name: string, lat: number, lon: number, country_code: string): Location {
  return { name, lat, lon, country_code, display_name: name };
}
describe('place identity at the write boundary', () => {
  it.each([
    'NGO',
    '名古屋中部國際機場',
    '名古屋中部国际机场',
    'Central Japan International Airport',
    '中部国際空港',
  ])('identifies %s as Centrair only at the verified airport', (name) => {
    expect(placeMetadata(point(name, 34.86, 136.81, 'JP')).place).toMatchObject({
      id: 'iata:NGO',
      originalName: name,
      lat: 34.86,
      parentId: 'jp:23216',
    });
    expect(placeMetadata(point(name, 35.256, 136.924, 'JP')).place).toBeUndefined();
    expect(placeMetadata(point(name, 34.86, 136.81, 'TW')).place).toBeUndefined();
  });
  it('shares an id across scripts and different picks without changing the chosen coordinates', () => {
    const a = placeMetadata(point('曼谷', 13.71, 100.5, 'TH')).place!;
    const b = placeMetadata({
      ...point('Bangkok', 13.78, 100.55, 'th'),
      picker: { osm: 'relation:1234', kind: 'city', original: 'กรุงเทพมหานคร' },
    }).place!;
    expect(b.id).toBe(a.id);
    expect(b).toMatchObject({
      name: '曼谷',
      level: 'city',
      parentId: 'admin:TH-10',
      lat: 13.78,
      originalName: 'กรุงเทพมหานคร',
    });
    expect(a.lat).toBe(13.71);
    expect(
      placeMetadata({ ...point('曼谷', 13.71, 100.5, 'TH'), names: { en: 'Private hotel' } })
    ).toEqual({ placeReview: 'ambiguous' });
  });
  it.each([
    ['香港', 22.32, 114.17, 'CN', 'HK', 'city', 'country:HK'],
    ['灣仔', 22.28, 114.17, 'CN', 'HK', 'district', 'ne:1159151629'],
    ['元朗', 22.44, 114.02, 'CN', 'HK', 'district', 'ne:1159151629'],
    ['沙田馬場', 22.4, 114.2, 'CN', 'HK', 'attraction', 'ne:1159151629'],
    ['氹仔', 22.16, 113.55, 'CN', 'MO', 'district', 'ne:1159149085'],
    ['澳門', 22.19, 113.54, 'CN', 'MO', 'city', 'country:MO'],
    ['素万那普国际机场', 13.69, 100.75, 'TH', 'TH', 'airport', 'admin:TH-11'],
    ['東京灣', 35.51, 139.87, 'JP', 'JP', 'water', 'country:JP'],
    ['中部國際機場', 34.86, 136.81, 'JP', 'JP', 'airport', 'jp:23216'],
    ['白馬村', 36.69, 137.86, 'JP', 'JP', 'town', 'admin:JP-20'],
    ['大町市', 36.5, 137.85, 'JP', 'JP', 'city', 'admin:JP-20'],
    ['松本市', 36.24, 137.97, 'JP', 'JP', 'city', 'admin:JP-20'],
    ['富士河口湖町', 35.5, 138.75, 'JP', 'JP', 'town', 'admin:JP-19'],
    ['忍野村', 35.46, 138.84, 'JP', 'JP', 'town', 'admin:JP-19'],
    ['三朝町', 35.4, 133.86, 'JP', 'JP', 'town', 'admin:JP-31'],
    ['大阪市', 34.68, 135.5, 'JP', 'JP', 'city', 'admin:JP-27'],
    ['堺市', 34.57, 135.48, 'JP', 'JP', 'city', 'admin:JP-27'],
    ['陽朔縣', 24.78, 110.49, 'CN', 'CN', 'district', 'ne:1159150821'],
    ['Seoul', 37.57, 126.98, 'KR', 'KR', 'city', 'admin:KR-11'],
    ['Kuala Lumpur', 3.14, 101.69, 'MY', 'MY', 'city', 'admin:MY-14'],
    ['Munich', 48.137, 11.576, 'DE', 'DE', 'city', 'admin:DE-BY'],
    ['開羅', 30.04, 31.24, 'EG', 'EG', 'city', 'admin:EG-C'],
    ['成都市', 30.67, 104.06, 'CN', 'CN', 'city', 'admin:CN-SC'],
  ] as const)(
    '%s has a typed and verified parent',
    (name, lat, lon, country, code, type, parentId) => {
      const { place } = placeMetadata(point(name, lat, lon, country));
      expect(place).toMatchObject({ countryCode: code, type, parentId });
      if (name === '素万那普国际机场') expect(place?.name).toBe('素萬那普國際機場');
    }
  );
  it('distinguishes an old picker’s city field from unambiguous labels of its child', () => {
    const hk = point('香港', 22.28, 114.17, 'CN');
    const wanChai = { ...hk, names: { en: 'Wan Chai', zh: '灣仔' } };
    expect(placeMetadata(wanChai).place).toMatchObject({
      id: 'hk:wan-chai',
      city: { name: '香港' },
    });
    expect(
      placeMetadata({ ...point('常滑市', 34.86, 136.81, 'JP'), names: { jp: '中部国際空港' } })
        .place?.id
    ).toBe('iata:NGO');
    expect(placeMetadata({ ...wanChai, lat: 22.44, lon: 114.02 })).toEqual({
      placeReview: 'conflict',
    });
    expect(placeMetadata({ ...hk, names: { zh: '灣仔', en: 'Hong Kong' } })).toEqual({
      placeReview: 'ambiguous',
    });
    expect(placeMetadata({ ...hk, names: { zh: 42 } } as unknown as Location)).toEqual({
      placeReview: 'invalid',
    });
    expect(
      placeMetadata({
        ...hk,
        picker: { osm: 'way:72', kind: 'cafe', city: 12 },
      } as unknown as Location)
    ).toEqual({ placeReview: 'invalid' });
  });

  it('requires more than equivalent coordinates, names, or an untrusted id', () => {
    const known = point('曼谷', 13.75, 100.5, 'TH');
    expect(placeMetadata({ ...known, name: 'unlisted' })).toEqual({ placeReview: 'unresolved' });
    expect(placeMetadata({ ...known, country_code: 'FR' })).toEqual({ placeReview: 'conflict' });
    expect(placeMetadata({ ...known, lon: 120 })).toEqual({ placeReview: 'conflict' });
    expect(placeMetadata({ ...known, lat: NaN })).toEqual({ placeReview: 'invalid' });
    const pick = {
      ...known,
      name: 'A café',
      picker: { kind: 'cafe', osm: 'node:42', city: 'Bangkok' },
    };
    const input = locationSchema.parse({ ...pick, place: { id: 'ne:1' }, placeReview: 'invalid' });
    const a = resolveLocation(input);
    expect(a?.place).toMatchObject({
      id: 'osm:node:42',
      type: 'poi',
      parentId: placeMetadata(known).place?.id,
    });
    const other = resolveLocation({ ...input, picker: { ...pick.picker, osm: 'node:43' } });
    expect(other?.place?.id).not.toBe(a?.place?.id);
    expect(locationForViewer(a)).toEqual({ ...known, name: 'A café' });
    expect(locationForViewer(a, true)?.place).toEqual(a?.place);
    expect(resolveLocation(null)).toBeNull();
    expect(
      locationSchema.safeParse({ ...known, picker: { kind: 'city', osm: 'place:1' } }).success
    ).toBe(false);
  });
  it.each([
    ['Xiamen', 24.4519, 118.0781, 'CN', '廈門市', 24.46, 118.09, 'admin:CN-FJ'],
    ['Yeosu', 34.7368, 127.7458, 'KR', '麗水市', 34.75, 127.72, 'admin:KR-46'],
  ] as const)(
    'keeps the coastal identity of %s when the outline omits its anchor',
    (name, lat, lon, code, zh, landLat, landLon, admin) => {
      const pick = point(name, lat, lon, code);
      expect(regionAt(lat, lon)).toBeUndefined();
      const city = placeMetadata(pick).place;
      expect(city).toMatchObject({
        name: zh,
        countryCode: code,
        type: 'city',
        parentId: 'country:' + code,
      });
      expect(placeMetadata({ ...pick, lat: landLat, lon: landLon }).place).toMatchObject({
        id: city!.id,
        parentId: admin,
      });
      expect(placeMetadata({ ...pick, country_code: undefined }).place).toBeUndefined();
      expect(placeMetadata({ ...pick, country_code: 'FR' }).place).toBeUndefined();
      expect(placeMetadata({ ...pick, lon: lon + 0.3 }).place).toBeUndefined();
    }
  );
  it('uses separate province and special-region shapes, including outlying islands', () => {
    for (const [code, count] of Object.entries({
      TH: 77,
      CN: 31,
      JP: 47,
      TW: 22,
      KR: 17,
      MY: 16,
      DE: 16,
      EG: 27,
    })) {
      expect(regions.filter((r) => r.code.startsWith(code + '-'))).toHaveLength(count);
    }
    expect(regionAt(23.13, 113.27)?.code).toBe('CN-GD');
    expect(regionAt(25.28, 110.27)?.code).toBe('CN-GX');
    expect(regionAt(22.32, 114.17)?.code).toBe('HK');
    expect(regionAt(22.19, 113.54)?.code).toBe('MO');
    expect(regionAt(26.16, 119.95)?.code).toBe('TW-LIE');
    expect(regionAt(25.04, 121.55)?.code).toBe('TW-TPE');
  });
});

describe('original picker fields before and after place reconciliation', () => {
  const airport = {
    ...point('Sisa Chorakhe Yai', 13.681, 100.747, 'TH'),
    display_name: '素万那普国际机场, Sisa Chorakhe Yai, Bang Phli, Thailand',
  };

  it('rebuilds incomplete identities and never treats a street number as a city selection', () => {
    const area = resolveLocation(point('曼谷', 13.71, 100.5, 'TH'))!;
    const saved = area.place!;
    for (const invalid of [
      { ...saved, type: 'not-a-place' },
      { ...saved, level: 'poi' },
      { ...saved, countryCode: 'unknown' },
      { ...saved, admin1: { id: 'admin:broken' } },
      { ...saved, names: { en: 2 } },
    ]) {
      const old = { ...area, place: invalid } as unknown as Location;
      expect(locationForViewer(old, true)?.place).toEqual(saved);
    }
    const street = point('Bangkok', 13.71, 100.5, 'TH');
    expect(placeMetadata({ ...street, display_name: '5, Some Road, Bangkok, Thailand' })).toEqual({
      placeReview: 'ambiguous',
    });
    const chosen = { ...area, display_name: 'Example Hotel, 曼谷, 泰國' };
    expect(locationForViewer(chosen, true)?.place?.id).toBe(saved.id);
    const automatic = { ...chosen, placeBackfill: '20270101011000' };
    expect(locationForViewer(automatic, true)?.place).toMatchObject({
      name: 'Example Hotel',
      type: 'poi',
      parentId: saved.id,
    });
  });

  it('uses the feature label with its own bounds, never the municipality alone', () => {
    for (const pick of [
      airport,
      { ...airport, names: { en: 'Suvarnabhumi Airport', zh: '素万那普国际机场' } },
      { ...airport, name: 'Bangkok', names: { en: 'Suvarnabhumi International Airport' } },
      {
        ...point('桃園', 25.078, 121.233, 'TW'),
        names: { en: 'Taiwan Taoyuan International Airport' },
      },
    ]) {
      const next = locationForViewer({ ...pick, placeReview: 'unresolved' }, true)!;
      expect(next.place).toMatchObject({
        type: 'airport',
        name: pick.country_code === 'TH' ? '素萬那普國際機場' : '臺灣桃園國際機場',
        originalName: pick.name,
        lat: pick.lat,
        lon: pick.lon,
      });
      expect(next).not.toHaveProperty('placeReview');
      expect(locationForViewer(next)).toEqual(pick);
    }
    expect(
      placeMetadata({ ...airport, display_name: 'Sisa Chorakhe Yai, Thailand' }).place
    ).toBeUndefined();
    expect(placeMetadata({ ...airport, lon: 100.5 })).toEqual({ placeReview: 'conflict' });
  });

  it('unifies the Bangkok administrative picker and city, keeping unrelated features separate', () => {
    const capital = point('Bangkok', 13.752, 100.49, 'TH');
    const picked = { ...capital, picker: { kind: 'state', osm: 'relation:123' } };
    const { place } = placeMetadata(capital);
    expect(placeMetadata(picked).place?.id).toBe(place?.id);
    expect(
      locationForViewer(
        { ...picked, place: { ...place!, id: 'admin:TH-10', type: 'admin1' } },
        true
      )?.place
    ).toEqual(place);
    const hotel = {
      ...capital,
      display_name: 'Example Hotel, Bangkok, Thailand',
      names: { en: 'Example Hotel' },
    };
    const poi = placeMetadata(hotel).place!;
    expect(poi).toMatchObject({ type: 'poi', name: 'Example Hotel', city: { id: place!.id } });
    expect(placeMetadata({ ...hotel, names: undefined }).place).toMatchObject({
      type: 'poi',
      name: 'Example Hotel',
      city: { id: place!.id },
    });
    expect(poi.id).toMatch(/^geo:[a-f0-9]+$/);
    expect(placeMetadata(hotel).place).toEqual(poi);
    expect(placeMetadata({ ...hotel, lat: 13.754 }).place?.id).not.toBe(poi.id);
    expect(placeMetadata({ ...hotel, country_code: 'JP' })).toEqual({ placeReview: 'conflict' });
    expect(placeMetadata({ ...hotel, name: 'Unknown', names: {} }).place).toBeUndefined();
  });

  it.each([
    ['沙田區', 22.385, 114.19, 'hk:sha-tin'],
    ['沙田馬場', 22.4, 114.2, 'hk:sha-tin-racecourse'],
    ['Wan Chai', 22.278, 114.175, 'hk:wan-chai'],
    ['Yuen Long District', 22.44, 114.02, 'hk:yuen-long'],
    ['Hong Kong International Airport', 22.312, 113.915, 'iata:HKG'],
  ])(
    'retains %s as a distinct child of Hong Kong even without namedetails',
    (name, lat, lon, id) => {
      const raw = { ...point('香港', lat, lon, 'CN'), display_name: name + ', 香港, 中國' };
      expect(locationForViewer(raw, true)?.place).toMatchObject({
        id,
        countryCode: 'HK',
        city: { name: '香港' },
      });
      expect(locationForViewer(raw)).toEqual(raw);
    }
  );
});

describe('city identity outside the province layer', () => {
  it.each([
    ['巴黎', 48.857, 2.352, 'FR', 'Paris'],
    ['新加坡', 1.29, 103.85, 'SG', 'Singapore'],
    ['羅馬', 41.9, 12.48, 'IT', 'Rome'],
    ['馬尼拉', 14.61, 120.98, 'PH', 'Manila'],
    ['河內', 21.04, 105.85, 'VN', 'Hanoi'],
    ['金邊', 11.55, 104.91, 'KH', 'Phnom Penh'],
    ['仰光', 16.79, 96.16, 'MM', 'Yangon'],
  ] as const)(
    'matches %s from name, country and position without inventing a province',
    (name, lat, lon, code, en) => {
      const before = locationForViewer(
        { ...point(name, lat, lon, code), placeReview: 'unresolved' },
        true
      )!;
      const alias = placeMetadata(point(en, lat + 0.005, lon, code.toLowerCase())).place!;
      expect(before.place).toMatchObject({
        type: 'city',
        countryCode: code,
        parentId: 'country:' + code,
        names: { en },
        lat,
        lon,
        id: alias.id,
      });
      expect(before.place).not.toHaveProperty('admin1');
    }
  );
  it('checks the country and position of a homonym, and distinguishes an addressed feature', () => {
    const spain = point('Barcelona', 41.39, 2.18, 'ES');
    const other = point('Barcelona', 10.13, -64.72, 'VE');
    const spanish = placeMetadata(spain).place!,
      venezuelan = placeMetadata(other).place!;
    expect(spanish.id).not.toBe(venezuelan.id);
    expect(placeMetadata({ ...spain, country_code: 'VE' }).place).toBeUndefined();
    expect(placeMetadata({ ...spain, country_code: undefined }).place).toBeUndefined();
    expect(placeMetadata({ ...spain, lon: 2.8 }).place).toBeUndefined();
    expect(placeMetadata({ ...spain, name: 'Unknown' }).place).toBeUndefined();
    const hotel = placeMetadata({
      ...spain,
      display_name: 'My Hotel, Barcelona, Spain',
      names: { en: 'My Hotel' },
    }).place!;
    expect(hotel).toMatchObject({ type: 'poi', parentId: spanish.id, city: { id: spanish.id } });
    expect(hotel.id).not.toBe(spanish.id);
  });
});

describe('city source identity and overlapping homonyms', () => {
  it('round-trips every generated city through the same name, country and hierarchy checks', () => {
    const mismatches = [...regionalCities, ...otherCities].filter(
      ({ id, names, lat, lon, code, admin1 }) => {
        const resolved = placeMetadata({
          ...point(names.zh, lat, lon, code),
          names,
          display_name: [names.zh, admin1?.name].filter(Boolean).join(', '),
        });
        return resolved.place?.id !== id;
      }
    );
    expect(mismatches.map((c) => c.id)).toEqual([]);
  });
  it('deduplicates repeated source entries without turning a different name into an alias', () => {
    const first = point('Denpasar', -8.7151, 115.1841, 'ID');
    const second = point('丹帕沙', -8.65, 115.22, 'ID');
    const city = placeMetadata(first).place!;
    expect(city).toMatchObject({ countryCode: 'ID', type: 'city' });
    expect(placeMetadata(second).place?.id).toBe(city.id);
    expect(placeMetadata({ ...first, name: 'Kuta', display_name: 'Kuta' }).place).toBeUndefined();
    expect(findItineraryPlaces('Denpasar')).toMatchObject([{ id: city.id }]);
  });
  it('shows both states for same-name cities and requires a matching parent to choose one', () => {
    const pick = point('Kansas City', 39.11, -94.61, 'US');
    const uncertain = locationForViewer(pick, true)!;
    expect(uncertain.placeReview).toBe('ambiguous');
    const choices = uncertain.reviewInfo!.choices;
    expect(choices.map((c) => c.admin1?.name).sort()).toEqual(['堪薩斯州', '密蘇里州'].sort());
    const mo = placeMetadata({
      ...pick,
      display_name: 'Kansas City, Missouri, United States',
    }).place!;
    const ks = placeMetadata({
      ...pick,
      picker: { osm: 'node:1', kind: 'city', regionCode: 'US-KS' },
    }).place!;
    expect(mo.parentId).toBe('admin:US-MO');
    expect(ks.parentId).toBe('admin:US-KS');
    expect(mo.id).not.toBe(ks.id);
    expect(
      placeMetadata({
        ...pick,
        display_name: 'Kansas City, Kansas',
        picker: { osm: 'node:1', kind: 'city', regionCode: 'US-MO' },
      })
    ).toEqual({ placeReview: 'conflict' });
    const matches = findItineraryPlaces('Kansas City');
    expect(matches.map((m) => m.id).sort()).toEqual([mo.id, ks.id].sort());
    const lookup = tripPlaceLookup([]);
    for (const match of matches) {
      expect(match).not.toHaveProperty('lat');
      expect(lookup(match.id)?.place?.admin1?.id).toBe(match.admin1?.id);
    }
  });
});
