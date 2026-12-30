import type { Types, PipelineStage } from 'mongoose';
import { dbConnect } from '@/lib/mongodb';
import { Trip, ItineraryDay } from '@/models';
import type { LocalizedNames, Location } from '@/types';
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
/** 旅行地圖熱點的一個地點：座標 + 造訪次數。多語地名保留，供前端依語系顯示。 */
export interface VisitedPlace {
  /** Member-only reverse lookup. Never used by the public route. */
  tripIds: string[];
  lat: number;
  lon: number;
  name: string;
  names?: LocalizedNames;
  countryCode?: string;
  /** 此座標出現在行程日的次數。 */
  weight: number;
  /** Day numbers are only meaningful within a single trip on the member map. */
  dayNumbers?: number[];
  /** 來自尚未出發（或未排日期）的旅程；同一座標已出發與計畫中各自一列。 */
  planned: boolean;
}

type AggRow = {
  tripIds: Types.ObjectId[];
  lat: number;
  lon: number;
  name?: string;
  names?: LocalizedNames;
  countryCode?: string;
  weight: number;
  dayNumbers?: number[];
  planned: boolean;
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

  const pipeline: PipelineStage[] = [
    {
      $match: {
        trip: { $in: tripIds },
        'location.lat': { $type: 'number' },
        'location.lon': { $type: 'number' },
      },
    },
    { $addFields: { planned: { $in: ['$trip', plannedTripIds] } } },
    {
      $group: {
        _id: {
          lat: { $round: ['$location.lat', 2] },
          lon: { $round: ['$location.lon', 2] },
          planned: '$planned',
          ...(byTrip ? { trip: '$trip' } : {}),
        },
        weight: { $sum: 1 },
        tripIds: { $addToSet: '$trip' },
        ...(byTrip ? {} : { dayNumbers: { $addToSet: '$dayNumber' } }),
        planned: { $first: '$planned' },
        lat: { $first: '$location.lat' },
        lon: { $first: '$location.lon' },
        name: { $first: '$location.name' },
        names: { $first: '$location.names' },
        countryCode: { $first: '$location.country_code' },
      },
    },
    { $project: { _id: 0 } },
  ];

  const rows = await ItineraryDay.aggregate<AggRow>(pipeline);

  const places: VisitedPlace[] = rows.map((r) => ({
    lat: r.lat,
    lon: r.lon,
    name: r.name || '',
    names: r.names,
    countryCode: r.countryCode,
    weight: r.weight,
    ...(r.tripIds.length === 1 && r.dayNumbers ? { dayNumbers: r.dayNumbers } : {}),
    tripIds: r.tripIds.map(String),
    planned: r.planned,
  }));

  return { trips: selected, places, planned: new Set(plannedTripIds.map(String)) };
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
