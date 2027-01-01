// Server-side names for identity checks and assistant searches. Only regional
// labels (cities.json) are needed in the browser. See generate-place-atlas.mjs.
import regional from '../../../data/cities.json' with { type: 'json' };
import lookup from '../../../data/city-lookup.json' with { type: 'json' };

export type GazetteerCity = Omit<(typeof regional)[number], 'pop' | 'zoom'>;
type LookupRow = [string, string, number, number, string, string, string, string];
export const regionalCities: GazetteerCity[] = regional;
export const otherCities: GazetteerCity[] = (lookup as LookupRow[]).map(
  ([id, code, lat, lon, en, zh, cn, jp]) => ({
    id,
    code,
    lat,
    lon,
    names: { en, zh: zh || en, 'zh-CN': cn || zh || en, jp: jp || en },
  })
);
