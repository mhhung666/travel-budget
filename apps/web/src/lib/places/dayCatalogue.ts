import type { Location, PlaceRef } from '@/types/common/location';
import { regionalCities, otherCities } from './gazetteer';
import { dayAreas } from './landmarks';
import { traditionalPlaceName } from './labels';
import { regionIndex } from './regions';
import { resolveLocation } from './resolve';

export const dayPlaceLimit = 8;
export function daySearchKey(text: string) {
  return traditionalPlaceName(text.normalize('NFKC').toLowerCase())
    .replaceAll('台', '臺')
    .replace(/[裡裏]/gu, '里')
    .replace(/[\s,、()·-]+/gu, '');
}

type Entry = Pick<Location, 'lat' | 'lon'> &
  Pick<PlaceRef, 'id' | 'names'> & {
    code: string;
    admin1?: PlaceRef;
    aliases?: string[];
  };

const entries: Entry[] = [
  ...dayAreas.map(({ id, names, aliases, region, lat, lon }) => {
    // Allow explicit county + place queries in either order. A parent
    // name alone must not be a match for all its children.
    const parents = new Set(
      Object.values(regionIndex.get(region)?.names ?? {}).flatMap((parent) => [
        parent,
        parent.replace(/(?:[縣县県省]| Prefecture)$/iu, ''),
      ])
    );
    const terms = new Set([...Object.values(names), ...aliases]);
    const qualified = [...parents].flatMap((parent) =>
      [...terms].flatMap((name) => [parent + name, name + parent])
    );
    return { id, names, code: region.slice(0, 2), lat, lon, aliases: [...aliases, ...qualified] };
  }),
  ...regionalCities,
  ...otherCities,
];
const byId = new Map(entries.map((e) => [e.id, e]));

// Re-resolve the representative point through the same checks as a Web
// form submission. Conflicting or ambiguous entries are not selectable.
export function catalogueLocation(id: string) {
  const entry = byId.get(id);
  if (!entry) return;
  const { names, lat, lon, code, admin1 } = entry;
  const location = resolveLocation({
    names,
    name: names.zh,
    display_name: [names.zh, admin1?.name].filter(Boolean).join(', '),
    lat,
    lon,
    country_code: code,
  });
  if (location?.place?.id === id) return { ...location, place: location.place };
}

// Normalize once per server process, and only on the first directory search.
const indexEntries = () =>
  entries.map(({ id, names, aliases }) => ({
    id,
    names: [...new Set(Object.values(names).map(daySearchKey))],
    aliases: aliases && new Set(aliases.map(daySearchKey)),
  }));
let index: ReturnType<typeof indexEntries> | undefined;

// Only these public catalogue entries can supply a new day location.
// No external geocoder, user data or raw location IDs participate in search.
export function searchDayCatalogue(query: string) {
  const term = daySearchKey(query);
  if (!term) return [];
  index ??= indexEntries();
  const exact: string[] = [];
  const partial: string[] = [];
  for (const { id, names, aliases } of index) {
    if (names.includes(term) || aliases?.has(term)) exact.push(id);
    else if (names.some((name) => name.includes(term))) partial.push(id);
  }
  const matches = [];
  for (const ids of [exact, partial]) {
    for (const id of ids) {
      const location = catalogueLocation(id);
      if (location) matches.push({ location, exact: ids === exact });
      if (matches.length === dayPlaceLimit) return matches;
    }
  }
  return matches;
}
