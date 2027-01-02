import type { TripWithMembers } from '@/types';
import { getTripCardStatus, getTripListPhase } from './tripStatus';
import { placeSearchKey } from './places/labels';

/** Stable across equal dates and database return order. */
export function compareTripIdentity(a: TripWithMembers, b: TripWithMembers): number {
  return b.created_at.localeCompare(a.created_at) || a.id.localeCompare(b.id);
}

/** Web grouping and native pagination use the same calendar-day and archive rules. */
export function rankTripList(trips: TripWithMembers[], now: Date): TripWithMembers[] {
  const priority = (trip: TripWithMembers) => {
    const status = getTripCardStatus(trip, now);
    return status.kind === 'ongoing' ? 0 : status.kind === 'upcoming' ? 1 : 2;
  };
  return trips
    .map((trip) => ({ trip, rank: priority(trip) }))
    .sort(({ trip: a, rank: ap }, { trip: b, rank: bp }) => {
      if (ap !== bp) return ap - bp;
      if (ap === 1)
        return (a.start_date ?? '').localeCompare(b.start_date ?? '') || compareTripIdentity(a, b);
      // ISO date-only strings order by departure year/date; missing departure is last.
      if (!!a.start_date !== !!b.start_date) return a.start_date ? -1 : 1;
      return (b.start_date ?? '').localeCompare(a.start_date ?? '') || compareTripIdentity(a, b);
    })
    .map(({ trip }) => trip);
}

export type TripView = {
  search: string;
  phase: 'all' | ReturnType<typeof getTripListPhase>;
  sort: 'default' | 'earliest' | 'latest';
};
export const defaultTripView: TripView = { search: '', phase: 'all', sort: 'default' };

export function matchesTripView(trips: TripWithMembers[], view: TripView, now = new Date()) {
  const normalize = (text: string) => text.normalize('NFKC').toLowerCase().trim();
  const query = normalize(view.search);
  if (!query && view.phase === 'all') return trips;
  const placeQuery = placeSearchKey(query);
  return trips.filter((trip) => {
    if (view.phase !== 'all' && getTripListPhase(trip, now) !== view.phase) return false;
    if (!query) return true;
    const place = trip.destination_location;
    const area = place?.place ?? place ?? trip.itinerary_area;
    if (
      area &&
      placeQuery &&
      [area.name, ...Object.values(area.names ?? {})].some(
        (text) => typeof text === 'string' && placeSearchKey(text).includes(placeQuery)
      )
    )
      return true;
    return [
      trip.name,
      place?.name,
      place?.country,
      place?.display_name,
      ...Object.values(place?.names ?? {}),
    ].some((text) => text && normalize(text).includes(query));
  });
}

/** Explicit calendar order belongs to this list only. Keep undated trips last in either direction. */
export function sortTripsByDeparture(
  trips: TripWithMembers[],
  sort: Exclude<TripView['sort'], 'default'>
) {
  return [...trips].sort((a, b) => {
    if (!!a.start_date !== !!b.start_date) return a.start_date ? -1 : 1;
    const byDay = (a.start_date ?? '')
      .slice(0, 10)
      .localeCompare((b.start_date ?? '').slice(0, 10));
    return (sort === 'earliest' ? byDay : -byDay) || compareTripIdentity(a, b);
  });
}
