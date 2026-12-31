import cities from '../../../data/cities.json';
import { resolveLocation } from '@/lib/places/resolve';
import type { CanonicalPlace, Location, PlaceRef } from '@/types/common/location';
import type { LeanDay } from '@/lib/itineraryRead';

type CalendarLocation = Pick<LeanDay, 'dayNumber' | 'location' | 'activities'>;
const named = (ref: PlaceRef) => ({ id: ref.id, name: ref.name });

/** A fixed allowlist. Neither raw addresses nor picker metadata are part of itinerary:read. */
export function itineraryPlace(place?: CanonicalPlace, coordinates = false) {
  if (!place) return null;
  return {
    ...named(place),
    type: place.type,
    level: place.level,
    parentId: place.parentId,
    countryCode: place.countryCode,
    admin1: place.admin1 ? named(place.admin1) : null,
    city: place.city ? named(place.city) : null,
    ...(coordinates && { lat: place.lat, lon: place.lon }),
  };
}

// The optional lookup uses the checked-in gazetteer. Queries and trip data
// never leave the server. Do not turn arbitrary IDs or text into coordinates.
const normalize = (text: string) =>
  text.normalize('NFKC').trim().toLowerCase().replaceAll('台', '臺');
function cityLocation(city: (typeof cities)[number]) {
  const { names, lat, lon, code } = city;
  const location = resolveLocation({
    names,
    name: names.zh,
    display_name: names.zh,
    lat,
    lon,
    country_code: code,
  });
  return location?.place?.id === city.id ? location : undefined;
}
export function findItineraryPlaces(query: string) {
  const term = normalize(query);
  const matches = [];
  for (const city of cities) {
    if (!Object.values(city.names).some((name) => normalize(name).includes(term))) continue;
    const place = cityLocation(city)?.place;
    if (place) matches.push(itineraryPlace(place));
    if (matches.length === 8) break;
  }
  return matches;
}

/** Resolve against one authorized trip. Prefer its actual picks to a gazetteer
 * center. The stable order also makes approval independent of database order. */
export function tripPlaceLookup(calendar: CalendarLocation[], destination?: Location | null) {
  const places = new Map<string, Location>();
  function add(location?: Location | null) {
    const id = location?.place?.id;
    if (!id || places.has(id)) return;
    const verified = resolveLocation(location);
    if (verified?.place?.id === id) places.set(id, verified);
  }
  add(destination);
  const sorted = [...calendar].sort((a, b) => a.dayNumber - b.dayNumber);
  for (const day of sorted) add(day.location);
  for (const day of sorted) for (const activity of day.activities ?? []) add(activity.location);
  return (id: string) => {
    const saved = places.get(id);
    if (saved) return saved;
    const city = cities.find((c) => c.id === id);
    return city && cityLocation(city);
  };
}

export function dayAreaLabel(location?: Location | null) {
  const place = location?.place;
  if (!place) return location?.name || null;
  return [...new Set([place.countryCode, place.admin1?.name, place.name].filter(Boolean))].join(
    ' · '
  );
}
export function placeComparison(previous?: Location | null, next?: Location | null) {
  return {
    before: dayAreaLabel(previous),
    after: dayAreaLabel(next),
    // Keep the exact pick bound to the review even when another source in
    // the trip gets re-pinned to different coordinates under the same ID.
    target: itineraryPlace(next?.place, true),
  };
}
export type PlaceComparison = ReturnType<typeof placeComparison>;
