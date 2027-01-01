import type { Location } from '@/types/common/location';
import { dayAreas } from './landmarks';
import { placeSearchKey } from './labels';

// This small catalogue can be used on either side of the member map. The full
// server gazetteer and raw activity addresses stay off the client.
const localities = dayAreas.filter((a) => a.type === 'district' || a.type === 'town');
const byId = new Map(localities.map((a) => [a.id, a]));
const terms = localities.map((area) => {
  const names = new Set([...Object.values(area.names), ...area.aliases].map(placeSearchKey));
  if (area.region === 'HK') {
    const parents = ['香港', '香港特別行政區', 'Hong Kong', 'Hong Kong SAR', 'HK'].map(
      placeSearchKey
    );
    for (const term of [...names]) {
      for (const parent of parents) {
        names.add(parent + term);
        names.add(term + parent);
      }
    }
  }
  return { area, names };
});

export function findArea(query: string) {
  const key = placeSearchKey(query);
  const matches = terms.filter(({ names }) => names.has(key));
  return matches.length === 1 ? matches[0].area : undefined;
}

export function knownArea(placeId?: string) {
  return placeId
    ? byId.get(placeId === 'hk:sha-tin-racecourse' ? 'hk:sha-tin' : placeId)
    : undefined;
}

/** An exact address component may add a search term to a single observation.
 * It never changes the canonical place, its type, parent, or location. */
export function pickedAreaId(point: Location, countryCode?: string) {
  const candidates = terms.filter(({ area }) => area.region.slice(0, 2) === countryCode);
  if (!candidates.length) return;
  const picker = point.picker;
  const evidence = [
    point.name,
    picker?.city,
    picker?.region,
    picker?.original,
    ...['zh', 'zh-CN', 'en', 'jp'].map((key) => point.names?.[key]),
    ...(typeof point.display_name === 'string' ? point.display_name.split(/[,，、]/u) : []),
  ];
  const keys = evidence
    .filter((s): s is string => typeof s === 'string' && !!s)
    .map(placeSearchKey);
  const matches = candidates.filter(({ names }) => keys.some((s) => names.has(s)));
  if (matches.length !== 1) return;
  const {
    id,
    bounds: [west, south, east, north],
  } = matches[0].area;
  if (west <= point.lon && point.lon <= east && south <= point.lat && point.lat <= north) return id;
}
