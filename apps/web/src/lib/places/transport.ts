import type { Location, PlaceType } from '@/types/common/location';

// Towns and villages with their own municipal identity (e.g. Hakuba) are
// overnight areas. Neighbourhoods and individual venues belong on activities.
export function primaryArea(place?: { type: PlaceType }) {
  return place?.type === 'city' || place?.type === 'town';
}

export function isLegType(type?: string): type is 'flight' | 'ground_transport' {
  return type === 'flight' || type === 'ground_transport';
}

export function sameEndpoint(a?: Location | null, b?: Location | null) {
  if (!a || !b) return false;
  return (
    (a.lat === b.lat && a.lon === b.lon) ||
    (!!a.place && a.place.id === b.place?.id) ||
    (!!a.picker && a.picker.osm === b.picker?.osm)
  );
}

const separator = /(?:[-=]>|[→➜⇒⟶➡✈]\uFE0F?|[–—]|\s-\s|\bto\b|前往|飛往|飞往|往|至|到)/iu;
export function legParts(text: string) {
  return text
    .normalize('NFKC')
    .replace(/^\s*✈\uFE0F?\s*/u, '')
    .replace(/\b([A-Z]{3})-(?=[A-Z]{3}\b)/gi, '$1→')
    .split(separator)
    .map((s) => s.trim());
}

// Only normalize explicit pairs. Single, historical venue labels must
// never be expanded with a guessed city or treated as confirmed points.
export function transportText(text: string, type: string) {
  if (!isLegType(type)) return text;
  const parts = legParts(text);
  if (parts.length !== 2 || parts.some((p) => !p)) return text;
  return parts
    .map((p) => (type === 'flight' && /^[a-zA-Z]{3}$/.test(p) ? p.toUpperCase() : p))
    .join(' → ');
}
