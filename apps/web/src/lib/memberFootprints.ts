import type { Types, PipelineStage } from 'mongoose';
import { dbConnect } from '@/lib/mongodb';
import { Trip, ItineraryDay } from '@/models';
import type { LocalizedNames, Location } from '@/types';
import { memberPlace } from './places/project';
import { mapInYear } from '@/lib/mapYears';
import { dateFromLocalDateKey, isPlannedTrip } from '@/lib/tripStatus';
import type { MapStopDto, TravelMap } from '@travel-budget/contracts';
import { validCoordinate } from '@travel-budget/companion';

type TripRow = {
  _id: Types.ObjectId;
  name?: string;
  destinationLocation?: Location | null;
  startDate?: Date | null;
  endDate?: Date | null;
};
export interface VisitRecord {
  tripId: string;
  dayNumber: number;
  source: 'day' | 'activity';
  lat: number;
  lon: number;
}
/** Only this member's evidence for one canonical id and one departure status.
 * Unknown points are individual review items, never coordinate buckets. */
export interface VisitedPlace {
  tripIds: string[];
  planned: boolean;
  lat: number;
  lon: number;
  name: string;
  names?: LocalizedNames;
  countryCode?: string;
  place?: Location['place'];
  placeReview?: Location['placeReview'];
  reviewInfo?: Location['reviewInfo'];
  reviewTarget?: string;
  records: VisitRecord[];
  weight: number;
}
type AggRow = Omit<VisitedPlace, 'tripIds' | 'records'> & {
  tripIds: Types.ObjectId[];
  records?: VisitRecord[];
  point?: Location;
  dayId?: Types.ObjectId;
  revision?: number;
  position?: number;
};
/** 與 trip DTO 的 `start_date` 同格式（UTC 日期字串），讓伺服器與前端用同一套日曆日判斷。 */
function dateOnly(date: Date | null | undefined): string | null {
  return date ? date.toISOString().slice(0, 10) : null;
}

// Group by departure status and optionally by trip, using only this member's travel IDs.
async function read(
  actor: string,
  options: { year?: number | null; today?: string },
  byTrip: boolean
) {
  await dbConnect();

  const year = options.year ?? null;
  const trips = await Trip.find({ 'members.user': actor })
    .select(byTrip ? '_id name destinationLocation startDate endDate' : '_id startDate endDate')
    .lean<TripRow[]>();
  if (trips.length === 0) return { trips: [], places: [], planned: new Set<string>() };

  // 年份篩選：只保留起訖日與該年（1/1–12/31）重疊的旅程。
  const selected = trips.filter((t) => mapInYear(t.startDate, t.endDate, year));
  if (selected.length === 0) return { trips: [], places: [], planned: new Set<string>() };

  const tripIds = selected.map((t) => t._id);
  // 格式不合（或舊版前端沒帶）才退回伺服器時間。
  const now = (options.today && dateFromLocalDateKey(options.today)) || new Date();
  const plannedTripIds = selected
    .filter((t) => isPlannedTrip(dateOnly(t.startDate), dateOnly(t.endDate), now))
    .map((t) => t._id);

  const pipeline: PipelineStage[] = byTrip
    ? [
        {
          $match: {
            trip: { $in: tripIds },
            'location.lat': { $type: 'number' },
            'location.lon': { $type: 'number' },
          },
        },
        { $addFields: { planned: { $in: ['$trip', plannedTripIds] } } },
        // The native contract still carries coordinate buckets and no private identities.
        {
          $group: {
            _id: {
              trip: '$trip',
              lat: { $round: ['$location.lat', 2] },
              lon: { $round: ['$location.lon', 2] },
              planned: '$planned',
            },
            weight: { $sum: 1 },
            tripIds: { $addToSet: '$trip' },
            planned: { $first: '$planned' },
            lat: { $first: '$location.lat' },
            lon: { $first: '$location.lon' },
            name: { $first: '$location.name' },
            names: { $first: '$location.names' },
            countryCode: { $first: '$location.country_code' },
          },
        },
      ]
    : [
        { $match: { trip: { $in: tripIds } } },
        { $addFields: { planned: { $in: ['$trip', plannedTripIds] } } },
        // Only picker evidence goes to the resolver. Never project notes,
        // confirmation codes, activity titles or text-only locations.
        {
          $project: {
            trip: 1,
            dayNumber: 1,
            revision: 1,
            planned: 1,
            pins: {
              $concatArrays: [
                [{ source: 'day', point: '$location' }],
                {
                  $map: {
                    input: { $ifNull: ['$activities', []] },
                    as: 'activity',
                    in: { source: 'activity', point: '$$activity.location' },
                  },
                },
              ],
            },
          },
        },
        { $unwind: { path: '$pins', includeArrayIndex: 'position' } },
        { $match: { 'pins.point': { $type: 'object' } } },
        {
          $group: {
            _id: {
              id: { $ifNull: ['$pins.point.place.id', { day: '$_id', position: '$position' }] },
              // The original backfill could have labelled several different
              // districts with one city id. Keep their proofs separate for
              // re-evaluation, before using $first on the group's location.
              recheck: {
                $cond: [
                  {
                    $and: [
                      '$pins.point.placeBackfill',
                      { $not: ['$pins.point.placeReconciliation'] },
                    ],
                  },
                  { day: '$_id', position: '$position' },
                  null,
                ],
              },
              planned: '$planned',
            },
            tripIds: { $addToSet: '$trip' },
            planned: { $first: '$planned' },
            point: { $first: '$pins.point' },
            dayId: { $first: '$_id' },
            revision: { $first: '$revision' },
            position: { $first: '$position' },
            records: {
              $push: {
                source: '$pins.source',
                tripId: { $toString: '$trip' },
                dayNumber: '$dayNumber',
                lat: '$pins.point.lat',
                lon: '$pins.point.lon',
              },
            },
            weight: { $sum: { $cond: [{ $eq: ['$pins.source', 'day'] }, 1, 0] } },
          },
        },
      ];
  const rows = await ItineraryDay.aggregate<AggRow>(pipeline);
  const places: VisitedPlace[] = rows.map((row) => {
    // Resolve each ungrouped pick independently before the common aggregation.
    // The raw address, provider fields and migration receipts stay on the server.
    const point = row.point;
    const result = point ? memberPlace(point) : undefined;
    const { lat, lon, name, names } = point ?? row;
    return {
      tripIds: row.tripIds.map(String),
      planned: row.planned,
      lat,
      lon,
      name: typeof name === 'string' ? name : '',
      ...(names && result?.placeReview !== 'invalid' ? { names } : {}),
      countryCode: result?.place?.countryCode ?? row.countryCode,
      weight: row.weight,
      records: row.records ?? [],
      ...result,
      ...(result?.placeReview &&
        row.dayId && {
          reviewTarget: [row.dayId, row.revision ?? 0, row.position].join(':'),
        }),
    };
  });
  return {
    trips: selected,
    places: byTrip ? places : combineResolved(places),
    planned: new Set(plannedTripIds.map(String)),
  };
}

// Pending targets stay separate. Coalesce independently resolved observations
// into the same wire shape as a fully migrated member map.
function combineResolved(rows: VisitedPlace[]) {
  const result: VisitedPlace[] = [];
  const seen = new Map<string, { row: VisitedPlace; ids: Set<string> }>();
  for (const row of rows) {
    if (!row.place) {
      result.push(row);
      continue;
    }
    const key = String(row.planned) + '/' + row.place.id;
    const current = seen.get(key);
    if (!current) {
      result.push(row);
      seen.set(key, { row, ids: new Set(row.tripIds) });
      continue;
    }
    for (const id of row.tripIds) {
      if (!current.ids.has(id)) current.row.tripIds.push(id);
      current.ids.add(id);
    }
    current.row.weight += row.weight;
    current.row.records.push(...row.records);
  }
  return result;
}

export async function readVisitedPlaces(
  actor: string,
  options: { year?: number | null; today?: string } = {}
) {
  return (await read(actor, options, false)).places;
}
// The app filters years locally. Keep itinerary counts per trip rather than
// attributing a multi-trip aggregate to every year that touches the location.
function stop(
  point: Pick<Location, 'lat' | 'lon' | 'name' | 'names'>,
  countryCode: string | undefined,
  days: number
): MapStopDto {
  const names: MapStopDto['names'] = {};
  for (const locale of ['zh', 'zh-CN', 'en', 'jp'] as const) {
    const label = point.names?.[locale];
    if (typeof label === 'string' && label.trim()) names[locale] = label;
  }
  return {
    lat: point.lat,
    lon: point.lon,
    name: point.name ?? '',
    days,
    ...(countryCode && /^[A-Z]{2}$/i.test(countryCode)
      ? { countryCode: countryCode.toUpperCase() }
      : {}),
    ...(Object.keys(names).length ? { names } : {}),
  };
}

export async function readMemberMap(actor: string, today: string): Promise<TravelMap> {
  const { trips, places, planned } = await read(actor, { today }, true);
  const days = new Map<string, MapStopDto[]>();
  for (const place of places) {
    if (!validCoordinate(place)) continue;
    const id = place.tripIds[0];
    const rows = days.get(id) ?? [];
    rows.push(stop(place, place.countryCode, place.weight));
    days.set(id, rows);
  }
  return {
    trips: trips.map((trip) => {
      const id = String(trip._id),
        p = trip.destinationLocation;
      const stops = days.get(id) ?? [];
      if (p && validCoordinate(p)) stops.unshift(stop(p, p.country_code, 0));
      return {
        id,
        name: trip.name ?? '',
        startDate: dateOnly(trip.startDate),
        endDate: dateOnly(trip.endDate),
        planned: planned.has(id),
        stops,
      };
    }),
  };
}
