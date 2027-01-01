import { describe, expect, it } from 'vitest';
import { locationSchema } from '@/lib/validation';
import { catalogueLocation, searchDayCatalogue } from '@/lib/places/dayCatalogue';
import { dayAreas } from '@/lib/places/landmarks';
import { resolveLocation, storedPlaceMetadata } from '@/lib/places/resolve';
import { findItineraryPlaces, tripPlaceLookup } from '@/lib/mcp/itineraryPlaces';

describe('daily area directory', () => {
  it.each(dayAreas)('$name survives a Web submission and a day.place lookup', (area) => {
    const point = catalogueLocation(area.id)!;
    expect(point.place).toMatchObject({
      id: area.id,
      name: area.name,
      lat: area.lat,
      lon: area.lon,
      countryCode: area.region.slice(0, 2),
      type: area.type,
    });
    if (area.region.length > 2) expect(point.place.admin1?.id).toBe('admin:' + area.region);
    expect(resolveLocation(locationSchema.parse(point))).toEqual(point);
    expect(tripPlaceLookup([])(area.id)).toEqual(point);
    expect(searchDayCatalogue(area.name).map(({ location }) => location.place.id)).toContain(
      area.id
    );
  });

  it.each([
    [
      'tw:10013030',
      'TW-PIF',
      'town',
      ['東港', '屏東 東港', '屏東縣東港鎮', '东港镇', 'Donggang Township', 'Tungkang'],
    ],
    [
      'tw:dapeng-bay',
      'TW-PIF',
      'water',
      ['大鵬灣', '大鹏湾', '大鵬湾', 'Dapeng Bay', 'Ta-peng Bay'],
    ],
    [
      'jp:urabandai',
      'JP-07',
      'district',
      ['裏磐梯', '裡磐梯', '里磐梯', '福島県裏磐梯', 'Ura-Bandai', 'Urabandai'],
    ],
    [
      'jp:07402',
      'JP-07',
      'town',
      ['北鹽原村', '北盐原村', '北塩原村', 'Kitashiobara', 'Kitashiobara-mura'],
    ],
  ] as const)(
    'matches localized aliases for %s without disclosing coordinates',
    (id, region, type, aliases) => {
      for (const term of aliases) {
        const [web] = searchDayCatalogue(term);
        expect(web?.location.place.id, term).toBe(id);
        expect(web.exact).toBe(true);
        const matches = findItineraryPlaces(term);
        expect(matches[0], term).toMatchObject({
          id,
          type,
          admin1: { id: 'admin:' + region },
          parentId: 'admin:' + region,
        });
        expect(JSON.stringify(matches)).not.toMatch(
          /"(lat|lon|picker|display_name|originalName)":/
        );
      }
    }
  );

  it('keeps an actual pick in the trip, including when an alias promotes a partial match', () => {
    const id = 'tw:10013030';
    const point = resolveLocation({ ...catalogueLocation(id), lat: 22.467, lon: 120.45 })!;
    expect(tripPlaceLookup([], point)(id)).toMatchObject({ lat: 22.467, lon: 120.45 });
    expect(findItineraryPlaces('東港', [], point)).toMatchObject([{ id }]);
    const days = Array.from({ length: 9 }, (_, index) => ({
      dayNumber: index + 1,
      location: resolveLocation({
        name: '東港旅館' + index,
        display_name: 'private',
        country_code: 'TW',
        lat: 22.467,
        lon: 120.45,
        picker: { osm: 'node:' + (index + 1), kind: 'hotel' },
      }),
    }));
    const results = findItineraryPlaces('東港', days);
    expect(results).toHaveLength(8);
    expect(results[0].id).toBe(id);
    expect(results[1].id).toBe('osm:node:1');
  });

  it('requires name, coordinates and country, and keeps venue and manual identities', () => {
    const bay = catalogueLocation('tw:dapeng-bay')!;
    expect(resolveLocation({ ...bay, country_code: 'JP' })?.place).toBeUndefined();
    expect(resolveLocation({ ...bay, lat: 37.656, lon: 140.09 })?.place).toBeUndefined();
    expect(resolveLocation({ ...bay, picker: { osm: 'way:123', kind: 'hotel' } })?.place?.id).toBe(
      'osm:way:123'
    );
    const legacy = (id: string) => ({ ...bay, place: { ...bay.place, id } });
    expect(storedPlaceMetadata(legacy('geo:old')).place?.id).toBe(bay.place.id);
    expect(storedPlaceMetadata(legacy('saved:chosen')).place?.id).toBe('saved:chosen');
    for (const id of ['iata:BKK', 'hk:sha-tin-racecourse', 'saved:chosen', 'osm:node:182'])
      expect(tripPlaceLookup([])(id)).toBeUndefined();
    expect(
      searchDayCatalogue('福島縣').some(({ location }) => location.place.id === 'jp:07402')
    ).toBe(false);
    expect(searchDayCatalogue('  -  ')).toEqual([]);
  });
});
