import type { Types } from 'mongoose';
import type { Location, LocalizedNames } from '@/types';
import { Trip, ItineraryDay } from '@/models';
import { mapYears } from './mapYears';

export interface FootprintScope {
  year: number | null;
  through: string;
}
type ShareTrip = {
  _id: Types.ObjectId;
  destinationLocation?: Location | null;
  startDate?: Date | null;
  endDate?: Date | null;
};
interface PublicPoint {
  name: string;
  lat: number;
  lon: number;
  countryCode?: string;
  names?: LocalizedNames;
}
type DayPosition = { trip: Types.ObjectId; lat: number; lon: number; weight: number };
type Heat = { lat: number; lon: number; weight: number; year: number | null };
export type PublicFootprints = {
  destinations: { id: string; point: PublicPoint; years: number[] }[];
  years: number[];
  heat: Heat[];
  totals: Heat[];
  regional: boolean;
  tripCounts: { total: number; byYear: Record<string, number> };
};

function valid(p: { lat: number; lon: number }) {
  return (
    Number.isFinite(p.lat) &&
    Math.abs(p.lat) <= 90 &&
    Number.isFinite(p.lon) &&
    Math.abs(p.lon) <= 180
  );
}
const region = (n: number) => Math.round(n * 2) / 2;

export function visibleMapTrips(trips: ShareTrip[], scope: FootprintScope | null) {
  const visible = new Map<string, number[]>();
  for (const t of trips) {
    if (scope && (!t.startDate || t.startDate.toISOString().slice(0, 10) > scope.through)) continue;
    const years = mapYears(t.startDate, t.endDate);
    if (scope?.year != null && !years.includes(scope.year)) continue;
    visible.set(String(t._id), scope?.year != null ? [scope.year] : years);
  }
  return visible;
}

/** Use a whitelist throughout. Never spread user-controlled locations into a public response. */
export function publicFootprints(
  trips: ShareTrip[],
  days: DayPosition[],
  scope: FootprintScope | null
): PublicFootprints {
  const visible = visibleMapTrips(trips, scope);
  const represented = new Set<string>();
  const destinations: PublicFootprints['destinations'] = [];
  const annual = new Map<string, Heat>(),
    overall = new Map<string, Heat>(),
    years = new Set<number>();
  for (const trip of trips) {
    const bucket = visible.get(String(trip._id)),
      p = trip.destinationLocation;
    if (!bucket || !p || !valid(p)) continue;
    represented.add(String(trip._id));
    // Older CN-coded picks in the two SARs use the resolved region. Never include the place itself.
    const code =
      p.place?.countryCode === 'HK' || p.place?.countryCode === 'MO'
        ? p.place.countryCode
        : p.country_code;
    const countryCode = code && /^[a-z]{2}$/i.test(code) ? code.toUpperCase() : undefined;
    const point = scope
      ? { name: '', lat: region(p.lat), lon: region(p.lon), countryCode }
      : { name: p.name, names: p.names, lat: p.lat, lon: p.lon, countryCode };
    destinations.push({ id: 'r' + destinations.length, point, years: bucket });
    for (const y of bucket) years.add(y);
  }
  for (const p of days) {
    const bucket = visible.get(String(p.trip));
    if (!bucket || !valid(p)) continue;
    represented.add(String(p.trip));
    const lat = scope ? region(p.lat) : p.lat,
      lon = scope ? region(p.lon) : p.lon;
    const add = (map: Map<string, Heat>, year: number | null) => {
      const key = [lat, lon, year].join(',');
      const row = map.get(key);
      if (row) row.weight += p.weight;
      else map.set(key, { lat, lon, weight: p.weight, year });
    };
    // A December–January trip belongs to both annual views but only once to "All".
    add(overall, null);
    for (const y of bucket.length ? bucket : [null]) {
      if (y !== null) years.add(y);
      add(annual, y);
    }
  }
  // A trip with only itinerary days belongs in the count too. Expose totals, never its id.
  const byYear: Record<string, number> = {};
  for (const id of represented) {
    for (const year of visible.get(id) ?? []) byYear[year] = (byYear[year] ?? 0) + 1;
  }
  return {
    tripCounts: { total: represented.size, byYear },
    destinations,
    heat: [...annual.values()],
    totals: [...overall.values()],
    years: [...years].sort((a, b) => b - a),
    regional: !!scope,
  };
}

export async function readPublicFootprints(
  userId: Types.ObjectId | string,
  scope: FootprintScope | null
) {
  const trips = await Trip.find({ 'members.user': userId })
    .select('_id destinationLocation startDate endDate')
    .sort({ startDate: 1 })
    .lean<ShareTrip[]>();
  const visible = visibleMapTrips(trips, scope);
  const tripIds = trips.filter((t) => visible.has(String(t._id))).map((t) => t._id);
  const days = tripIds.length
    ? await ItineraryDay.aggregate<DayPosition>([
        {
          $match: {
            trip: { $in: tripIds },
            'location.lat': { $type: 'number' },
            'location.lon': { $type: 'number' },
          },
        },
        {
          $group: {
            _id: {
              trip: '$trip',
              lat: { $round: ['$location.lat', 2] },
              lon: { $round: ['$location.lon', 2] },
            },
            trip: { $first: '$trip' },
            lat: { $first: '$location.lat' },
            lon: { $first: '$location.lon' },
            weight: { $sum: 1 },
          },
        },
        { $project: { _id: 0 } },
      ])
    : [];
  return publicFootprints(trips, days, scope);
}
