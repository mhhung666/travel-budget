import {
  catalogueLocation,
  dayPlaceLimit,
  daySearchKey,
  searchDayCatalogue,
} from '@/lib/places/dayCatalogue';
import { resolveLocation, storedPlaceMetadata } from '@/lib/places/resolve';
import type { CanonicalPlace, Location, PlaceRef } from '@/types/common/location';
import type { LeanDay } from '@/lib/itineraryRead';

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
export function findItineraryPlaces(
  query: string,
  calendar: CalendarLocation[] = [],
  destination?: Location | null
) {
  const term = daySearchKey(query);
  if (!term) return [];
  const exact = new Map<string, CanonicalPlace>();
  const partial = new Map<string, CanonicalPlace>();
  const add = (place: CanonicalPlace, isExact: boolean) => {
    if (exact.has(place.id) || exact.size === dayPlaceLimit) return;
    if (isExact) {
      exact.set(place.id, partial.get(place.id) ?? place);
      partial.delete(place.id);
    } else if (partial.size < dayPlaceLimit && !partial.has(place.id)) {
      partial.set(place.id, place);
    }
  };
  // Only the destination and visible days participate, including confirmed
  // local pins and airports. Never search addresses or expose coordinates.
  const include = (place?: CanonicalPlace) => {
    if (!place || exact.size === dayPlaceLimit) return;
    const names = [place.name, ...Object.values(place.names)].filter(Boolean).map(daySearchKey);
    const iata = place.id.startsWith('iata:') && daySearchKey(place.id.slice(5)) === term;
    if (iata || names.includes(term)) add(place, true);
    else if (names.some((name) => name.includes(term))) add(place, false);
  };
  include(savedPlace(destination));
  for (const day of calendar) {
    include(savedPlace(day.location));
    for (const a of day.activities ?? []) {
      include(savedPlace(a.fromLocation));
      include(savedPlace(a.location));
    }
  }
  // A full area name or alias should not be crowded out by eight activities
  // containing it. Keep the existing trip pick ahead of its catalogue alias.
  for (const { location, exact: fullName } of searchDayCatalogue(query))
    add(location.place, fullName);
  return [...exact.values(), ...partial.values()]
    .slice(0, dayPlaceLimit)
    .map((place) => itineraryPlace(place)!);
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
  for (const day of sorted)
    for (const activity of day.activities ?? []) {
      add(activity.fromLocation);
      add(activity.location);
    }
  return (id: string) => places.get(id) ?? catalogueLocation(id);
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
