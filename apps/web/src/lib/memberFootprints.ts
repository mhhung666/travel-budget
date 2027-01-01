import type { Types } from 'mongoose';
import { dbConnect } from '@/lib/mongodb';
import { Trip, ItineraryDay } from '@/models';
import type { LocalizedNames, Location } from '@/types';
import { memberPlace } from './places/project';
import { pickedAreaId } from './places/areaSearch';
import {
  dayPassages,
  flightProjection,
  type FlightEvidence,
  type Passage,
} from './places/flightPassages';
import { mapInYear } from '@/lib/mapYears';
import { dayNumberForDate } from '@/lib/itineraryDayTarget';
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
  passage?: Passage;
  areaId?: string;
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
type NativeRow = Omit<VisitedPlace, 'tripIds' | 'records'> & { tripIds: Types.ObjectId[] };
type WebDay = {
  _id: Types.ObjectId;
  trip: Types.ObjectId;
  dayNumber: number;
  revision?: number;
  planned: boolean;
  pins: (FlightEvidence & { source: VisitRecord['source']; point?: Location | null })[];
};

async function webPlaces(trips: TripRow[], plannedTripIds: Types.ObjectId[]) {
  // Days can be sparse. The last pin in the query is not necessarily the last trip day.
  const finalDays = new Map<string, number>();
  for (const trip of trips) {
    const start = dateOnly(trip.startDate);
    const end = dateOnly(trip.endDate);
    if (start && end && end > start) finalDays.set(String(trip._id), dayNumberForDate(start, end));
  }
  // Preserve positions for confirmation tokens, including unpinned activities.
  // Resolve each pick before grouping so two picks of one city can carry
  // different travel evidence, or be independently reconciled to districts.
  const days = await ItineraryDay.aggregate<WebDay>([
    {
      $match: {
        trip: { $in: trips.map((t) => t._id) },
        $or: [{ location: { $type: 'object' } }, { 'activities.location': { $type: 'object' } }],
      },
    },
    { $addFields: { planned: { $in: ['$trip', plannedTripIds] } } },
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
                in: { source: 'activity', point: '$$activity.location', ...flightProjection },
              },
            },
          ],
        },
      },
    },
  ]);
  const places: VisitedPlace[] = [];
  for (const day of days) {
    const tripId = String(day.trip);
    const pins = day.pins.map((pin) => {
      const { point } = pin;
      const result =
        point && typeof point === 'object' && !Array.isArray(point)
          ? memberPlace(point)
          : undefined;
      return { ...pin, result };
    });
    const finalDay = finalDays.get(tripId);
    const classify = dayPassages(pins, finalDay !== undefined && day.dayNumber === finalDay);
    for (const [position, { source, point, result }] of pins.entries()) {
      if (!point || !result) continue;
      const { lat, lon, name, names } = point;
      const passage = result.place && classify(position, result.place);
      const areaId = pickedAreaId(
        point,
        result.place ? result.place.countryCode : result.reviewInfo.countryCode
      );
      places.push({
        tripIds: [tripId],
        planned: day.planned,
        lat,
        lon,
        name: typeof name === 'string' ? name : '',
        ...(names && result.placeReview !== 'invalid' ? { names } : {}),
        countryCode: result.place?.countryCode,
        weight: source === 'day' && (!passage || result.place?.type === 'airport') ? 1 : 0,
        records: [
          {
            tripId,
            source,
            dayNumber: day.dayNumber,
            lat,
            lon,
            ...(passage && { passage }),
            ...(areaId && { areaId }),
          },
        ],
        ...result,
        ...(result.placeReview && {
          reviewTarget: [day._id, day.revision ?? 0, position].join(':'),
        }),
      });
    }
  }
  return combineResolved(places);
}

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

  // 格式不合（或舊版前端沒帶）才退回伺服器時間。
  const now = (options.today && dateFromLocalDateKey(options.today)) || new Date();
  const plannedTripIds = selected
    .filter((t) => isPlannedTrip(dateOnly(t.startDate), dateOnly(t.endDate), now))
    .map((t) => t._id);

  const planned = new Set(plannedTripIds.map(String));
  if (!byTrip)
    return { trips: selected, planned, places: await webPlaces(selected, plannedTripIds) };

  const rows = await ItineraryDay.aggregate<NativeRow>([
    {
      $match: {
        trip: { $in: selected.map((t) => t._id) },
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
  ]);
  const places: VisitedPlace[] = rows.map((row) => ({
    tripIds: row.tripIds.map(String),
    planned: row.planned,
    lat: row.lat,
    lon: row.lon,
    name: typeof row.name === 'string' ? row.name : '',
    ...(row.names ? { names: row.names } : {}),
    countryCode: row.countryCode,
    weight: row.weight,
    records: [],
  }));
  return { trips: selected, places, planned };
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
