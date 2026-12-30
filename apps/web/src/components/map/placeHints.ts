import { mapPlaceKey, mapYears, type MapPlace } from '@travel-budget/companion';
import type { useTranslations } from 'next-intl';
import type { TripWithMembers } from '@/types';
import type { HeatPoint, TripDestinationPoint } from './types';

export interface PlaceHint {
  detail: string;
  trips: string;
}

function tripLabel(trip: TripWithMembers, undated: string) {
  const years = mapYears(trip.start_date, trip.end_date);
  const period = years.length > 1 ? `${years[0]}–${years.at(-1)}` : (years[0] ?? undated);
  return [period, trip.name].filter(Boolean).join(' · ');
}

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
  const hints = new Map<string, PlaceHint>();
  if (groups.size === places.length) return hints;
  const primary = new Set(destinations.map(mapPlaceKey));
  const byId = new Map(trips.map((trip) => [trip.id, trip]));
  const undated = t('undated');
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
    const labels = new Map<string, { hint: PlaceHint; keys: string[] }>();
    for (const { key, tripIds } of group) {
      const parts: string[] = [];
      if (primary.has(key)) parts.push(t('mainDestination'));
      // Never combine day numbers from different trips into a continuous range.
      const days = daysByPlace.get(key);
      if (tripIds.length === 1 && days?.size) {
        const ranges = dayRanges([...days].sort((a, b) => a - b));
        parts.push(
          t('placeDays', { count: days.size, days: ranges.join(locale === 'en' ? ', ' : '、') })
        );
      }
      const hint = {
        detail: parts.join(' · '),
        trips: tripIds
          .map((id) => byId.get(id))
          .filter((trip) => trip !== undefined)
          .sort(
            (a, b) =>
              (b.start_date ?? '').localeCompare(a.start_date ?? '') || a.id.localeCompare(b.id)
          )
          .map((trip) => tripLabel(trip, undated))
          .join(' / '),
      };
      const label = JSON.stringify(hint);
      const entry = labels.get(label) ?? { hint, keys: [] };
      entry.keys.push(key);
      labels.set(label, entry);
    }
    // Identical trip titles and multi-trip places can still tie. Keep numbering stable on refresh.
    for (const { hint, keys } of labels.values()) {
      keys.sort().forEach((key, index) => {
        const number =
          keys.length > 1 || (!hint.trips && !hint.detail)
            ? t('placeNumber', { number: index + 1 })
            : '';
        hints.set(key, { ...hint, detail: [hint.detail, number].filter(Boolean).join(' · ') });
      });
    }
  }
  return hints;
}
