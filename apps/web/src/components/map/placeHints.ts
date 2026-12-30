import { mapPlaceKey, type MapPlace } from '@travel-budget/companion';
import type { useTranslations } from 'next-intl';
import type { TripWithMembers } from '@/types';
import type { HeatPoint, TripDestinationPoint } from './types';

function dayRanges(days: number[]) {
  const ranges: string[] = [];
  for (let i = 0; i < days.length; i++) {
    const start = days[i];
    while (days[i + 1] === days[i] + 1) i++;
    ranges.push(start === days[i] ? String(start) : `${start}–${days[i]}`);
  }
  return ranges;
}

/** Disambiguate localized names without changing the identity or count of the pins. */
export function placeHints(
  places: MapPlace[],
  destinations: TripDestinationPoint[],
  visits: HeatPoint[],
  trips: TripWithMembers[],
  locale: string,
  t: ReturnType<typeof useTranslations<'map'>>
) {
  const groups = new Map<string, MapPlace[]>();
  for (const place of places) {
    const label = JSON.stringify([place.planned, place.countryCode, place.name]);
    const group = groups.get(label) ?? [];
    group.push(place);
    groups.set(label, group);
  }
  const hints = new Map<string, string>();
  if (groups.size === places.length) return hints;
  const primary = new Set(destinations.map(mapPlaceKey));
  const tripNames = new Map(trips.map((trip) => [trip.id, trip.name]));
  const daysByPlace = new Map<string, Set<number>>();
  for (const visit of visits) {
    if (!visit.dayNumbers?.length) continue;
    const key = mapPlaceKey(visit);
    const days = daysByPlace.get(key) ?? new Set<number>();
    for (const day of visit.dayNumbers) if (Number.isInteger(day) && day > 0) days.add(day);
    daysByPlace.set(key, days);
  }
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const sameTrip = group.every(
      (p) => p.tripIds.length === 1 && p.tripIds[0] === group[0].tripIds[0]
    );
    const labels = new Map<string, string[]>();
    for (const { key, tripIds } of group) {
      const parts: string[] = [];
      if (!sameTrip && tripIds.length === 1) {
        const name = tripNames.get(tripIds[0]);
        if (name) parts.push(name);
      }
      if (primary.has(key)) parts.push(t('mainDestination'));
      // Never combine day numbers from different trips into a continuous range.
      const days = daysByPlace.get(key);
      if (tripIds.length === 1 && days?.size) {
        const ranges = dayRanges([...days].sort((a, b) => a - b));
        parts.push(
          t('placeDays', { count: days.size, days: ranges.join(locale === 'en' ? ', ' : '、') })
        );
      }
      const label = parts.join(' · ');
      const keys = labels.get(label) ?? [];
      keys.push(key);
      labels.set(label, keys);
    }
    // Identical trip titles and multi-trip places can still tie. Keep numbering stable on refresh.
    for (const [label, keys] of labels) {
      keys.sort().forEach((key, index) => {
        const number = keys.length > 1 || !label ? t('placeNumber', { number: index + 1 }) : '';
        hints.set(key, [label, number].filter(Boolean).join(' · '));
      });
    }
  }
  return hints;
}
