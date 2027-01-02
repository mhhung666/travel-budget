// Server-side names for identity checks and assistant searches. Only regional
// labels (cities.json) are needed in the browser. See generate-place-atlas.mjs.
import { taoyuan } from './cityAreas.ts';
import { regionIndex } from './regions.ts';
import type { PlaceRef } from '../../types/common/location.ts';
import regional from '../../../data/cities.json' with { type: 'json' };
import lookup from '../../../data/city-lookup.json' with { type: 'json' };

export type GazetteerCity = Omit<(typeof regional)[number], 'pop' | 'zoom'> & { admin1?: PlaceRef };
type LookupRow = [string, string, number, number, string, string, string, string, ...string[]];
// The cities source names Taoyuan District simply "Taoyuan" in English.
// Keep its original ID and reserve the municipality name for the city.
// Use the atlas anchor, never a district or airport as the city centre.
const tao = regionIndex.get('TW-TAO')!;
export const regionalCities: GazetteerCity[] = [
  {
    id: taoyuan.city,
    code: 'TW',
    lat: tao.lat,
    lon: tao.lon,
    names: { zh: tao.names.zh, 'zh-CN': tao.names['zh-CN'], en: tao.names.en, jp: tao.names.jp },
  },
  ...regional.map((c) =>
    c.id === taoyuan.district ? { ...c, names: { ...c.names, en: 'Taoyuan District' } } : c
  ),
];
export const otherCities: GazetteerCity[] = (lookup as LookupRow[]).map(
  ([id, code, lat, lon, en, zh, cn, jp, area, areaEn, areaZh, areaCn, areaJp]) => ({
    id,
    code,
    lat,
    lon,
    names: { en, zh: zh || en, 'zh-CN': cn || zh || en, jp: jp || en },
    ...(area && {
      admin1: {
        id: 'admin:' + area,
        name: areaZh,
        names: { en: areaEn, zh: areaZh, 'zh-CN': areaCn, jp: areaJp },
      },
    }),
  })
);
