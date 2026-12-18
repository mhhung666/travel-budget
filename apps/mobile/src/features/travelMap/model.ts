import type { AppLocale } from '@/i18n/messages';
import type { MapTrip } from '@travel-budget/contracts';
import {
  groupMapPlaces,
  locationKey,
  countryBreakdown,
  mapYears,
  mapInYear,
  type MapPlace,
} from '@travel-budget/companion';
import { regionPoints } from '@travel-budget/companion/postcard';

export type Layer = 'footprints' | 'planned' | 'countries' | 'density';

export function tripYears(trips: MapTrip[]) {
  return Array.from(new Set(trips.flatMap((t) => mapYears(t.startDate, t.endDate)))).sort(
    (a, b) => b - a
  );
}

export function mapModel(
  trips: MapTrip[],
  locale: AppLocale,
  year: number | null,
  request: Layer | null
) {
  const included = trips.filter((trip) => mapInYear(trip.startDate, trip.endDate, year));
  const stops = included.flatMap((trip) =>
    trip.stops.map((p) => ({
      lat: p.lat,
      lon: p.lon,
      name: p.names?.[locale] || p.name,
      countryCode: p.countryCode,
      tripIds: [trip.id],
      planned: trip.planned,
      weight: p.days,
    }))
  );
  const places = groupMapPlaces(stops);
  const first = places.length ? places : included;
  const layer =
    request ?? (first.length > 0 && first.every((p) => p.planned) ? 'planned' : 'footprints');
  const past = new Set(places.flatMap((p) => (p.countryCode && !p.planned ? [p.countryCode] : [])));
  const plannedOnly = new Set(
    places.flatMap((p) =>
      p.countryCode && p.planned && !past.has(p.countryCode) ? [p.countryCode] : []
    )
  );
  const counts = new Map<string, number>();
  for (const stop of stops) {
    if (stop.planned || !stop.weight) continue;
    const key = locationKey(stop);
    counts.set(key, (counts.get(key) ?? 0) + stop.weight);
  }
  const weight = (p: MapPlace) => counts.get(locationKey(p)) ?? 0;
  const countries = countryBreakdown(places, stops, plannedOnly);
  const pins = places.filter(
    (p) =>
      layer === 'countries' ||
      (layer === 'density' ? !p.planned && weight(p) > 0 : p.planned === (layer === 'planned'))
  );
  if (layer === 'density') pins.sort((a, b) => weight(b) - weight(a));
  const shown =
    layer === 'countries' ? included : included.filter((t) => t.planned === (layer === 'planned'));
  const missing = shown.filter((t) => t.stops.length === 0);
  return { layer, pins, shown, missing, countries, weight, past, plannedOnly };
}

export function visits(trips: MapTrip[], place: MapPlace) {
  return trips
    .filter((t) => place.tripIds.includes(t.id))
    .sort((a, b) => (b.startDate ?? '').localeCompare(a.startDate ?? ''));
}

export function makeCards(trips: MapTrip[], today: string) {
  const past = trips.filter(
    (t) => !t.planned && !!t.startDate && t.startDate <= today && t.stops.length > 0
  );
  return tripYears(past)
    .filter((year) => year <= Number(today.slice(0, 4)))
    .reverse()
    .map((year) => {
      const annual = past.filter((t) => mapInYear(t.startDate, t.endDate, year));
      return { year, trips: annual.length, points: regionPoints(annual.flatMap((t) => t.stops)) };
    });
}
