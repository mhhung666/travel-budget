import { regionalCities, otherCities, type GazetteerCity } from '@/lib/places/gazetteer';
import { resolveLocation, storedPlaceMetadata } from '@/lib/places/resolve';
import type { CanonicalPlace, Location, PlaceRef } from '@/types/common/location';
import type { LeanDay } from '@/lib/itineraryRead';

const cities = [...regionalCities, ...otherCities];
type CalendarLocation = Pick<LeanDay, 'dayNumber' | 'location' | 'activities'>;
export const namedPlace = (ref: PlaceRef) => ({ id: ref.id, name: ref.name });

// Only call with a location read in the authorized trip snapshot. A missing
// backfill or an old review flag must not make the MCP and Web maps diverge.
export function savedPlace(point?: Location | null) {
  return point ? storedPlaceMetadata(point).place : undefined;
}

/** A fixed allowlist. Neither raw addresses nor picker metadata are part of itinerary:read. */
export function itineraryPlace(place?: CanonicalPlace, coordinates = false) {
  if (!place) return null;
  return {
    ...namedPlace(place),
    type: place.type,
    level: place.level,
    parentId: place.parentId,
    countryCode: place.countryCode,
    admin1: place.admin1 ? namedPlace(place.admin1) : null,
    city: place.city ? namedPlace(place.city) : null,
    ...(coordinates && { lat: place.lat, lon: place.lon }),
  };
}

// The optional lookup uses the checked-in gazetteer. Queries and trip data
// never leave the server. Do not turn arbitrary IDs or text into coordinates.
const normalize = (text: string) =>
  text.normalize('NFKC').trim().toLowerCase().replaceAll('台', '臺');
function cityLocation(city: GazetteerCity) {
  const { names, lat, lon, code } = city;
  const location = resolveLocation({
    names,
    name: names.zh,
    display_name: [names.zh, city.admin1?.name].filter(Boolean).join(', '),
    lat,
    lon,
    country_code: code,
  });
  return location?.place?.id === city.id ? location : undefined;
}
export function findItineraryPlaces(
  query: string,
  calendar: CalendarLocation[] = [],
  destination?: Location | null
) {
  const term = normalize(query);
  const matches = new Map<string, NonNullable<ReturnType<typeof itineraryPlace>>>();
  // Only the destination and visible days participate, including confirmed
  // local pins and airports. Never search addresses or expose coordinates.
  const include = (place?: CanonicalPlace) => {
    if (!place || matches.size === 8 || matches.has(place.id)) return;
    if (
      ![place.name, ...Object.values(place.names)].some(
        (name) => name && normalize(name).includes(term)
      ) &&
      !(place.id.startsWith('iata:') && normalize(place.id.slice(5)) === term)
    )
      return;
    matches.set(place.id, itineraryPlace(place)!);
  };
  include(savedPlace(destination));
  for (const day of calendar) {
    include(savedPlace(day.location));
    for (const a of day.activities ?? []) include(savedPlace(a.location));
  }
  for (const city of cities) {
    if (!Object.values(city.names).some((name) => normalize(name).includes(term))) continue;
    include(cityLocation(city)?.place);
    if (matches.size === 8) break;
  }
  return [...matches.values()];
}

/** Resolve against one authorized trip. Prefer its actual picks to a gazetteer
 * center. The stable order also makes approval independent of database order. */
export function tripPlaceLookup(calendar: CalendarLocation[], destination?: Location | null) {
  const places = new Map<string, Location>();
  function add(location?: Location | null) {
    if (!location) return;
    // Preserve an explicit batch confirmation, but copy neither migration
    // receipts nor review metadata onto a different day.
    const verified = resolveLocation(location, location);
    const id = verified?.place?.id;
    if (verified && id && !places.has(id)) places.set(id, verified);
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
  const place = savedPlace(location);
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
    target: itineraryPlace(savedPlace(next), true),
  };
}
export type PlaceComparison = ReturnType<typeof placeComparison>;
