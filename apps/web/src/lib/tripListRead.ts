import mongoose from 'mongoose';
import { ledgerOf, validateLedgerChildrenBatch } from './ledger';
import { dbConnect } from '@/lib/mongodb';
import { Trip as TripModel, type TripDoc } from '@/models';
import { toTripDto } from '@/lib/dto';
import { readTripListSummaries } from '@/lib/tripListSummary';
import { storedPlaceMetadata } from '@/lib/places/resolve';
import { primaryArea } from '@/lib/places/transport';
import type { Location, TripWithMembers } from '@/types';

type LeanTrip = TripDoc & { _id: { toString(): string }; createdAt: Date };

// Read only the already authorized trips without a destination, in index
// order. Never send day coordinates, activities or picker metadata to a card.
async function readItineraryAreas(tripIds: string[]) {
  const areas = new Map<string, NonNullable<TripWithMembers['itinerary_area']>>();
  if (!tripIds.length) return areas;
  const days = mongoose.connection
    .db!.collection<{ trip: mongoose.Types.ObjectId; dayNumber: number; location: Location }>(
      'itinerarydays'
    )
    .find(
      {
        trip: { $in: tripIds.map((id) => new mongoose.Types.ObjectId(id)) },
        'location.name': { $type: 'string' },
      },
      { projection: { _id: 0, trip: 1, dayNumber: 1, location: 1 } }
    )
    .sort({ trip: 1, dayNumber: 1 });
  for await (const { trip, location, dayNumber } of days) {
    const key = trip.toString();
    if (areas.has(key)) continue;
    const { place } = storedPlaceMetadata(location);
    const area = place?.type === 'district' ? place.city : primaryArea(place) ? place : undefined;
    if (area) areas.set(key, { day_number: dayNumber, name: area.name, names: area.names });
  }
  return areas;
}

/** Member-only list used by both Web and mobile adapters. */
export async function readMemberTrips(
  viewerId: string,
  { includeItineraryArea = false } = {}
): Promise<TripWithMembers[]> {
  await dbConnect();
  const trips = await TripModel.find({ 'members.user': viewerId })
    .sort({ createdAt: -1 })
    .lean<LeanTrip[]>();

  await validateLedgerChildrenBatch(
    mongoose.connection.db!,
    trips.map((trip) => ({
      ...trip,
      _id: new mongoose.mongo.ObjectId(trip._id.toString()),
    }))
  );
  // 依旅行日期（startDate）新到舊排序，沒有日期的旅程放最後。
  // DB 已先按 createdAt 由新到舊，stable sort 讓同日期 / 皆無日期者維持此序。
  trips.sort((a, b) => {
    const ta = a.startDate ? new Date(a.startDate).getTime() : null;
    const tb = b.startDate ? new Date(b.startDate).getTime() : null;
    if (ta === null && tb === null) return 0;
    if (ta === null) return 1; // a 無日期 → 排後面
    if (tb === null) return -1; // b 無日期 → 排後面
    return tb - ta; // 新到舊
  });

  // 卡片狀態摘要（我的花費／結算餘額）：整批兩次查詢，不隨旅行數增加往返次數。
  const [summaries, areas] = await Promise.all([
    readTripListSummaries(
      trips.map((trip) => trip._id.toString()),
      viewerId
    ),
    readItineraryAreas(
      includeItineraryArea
        ? trips.filter((trip) => !trip.destinationLocation).map((trip) => trip._id.toString())
        : []
    ),
  ]);
  const formattedTrips: TripWithMembers[] = trips.map((trip) => {
    const summary = summaries.get(trip._id.toString());
    const area = areas.get(trip._id.toString());
    return {
      ...toTripDto(trip, viewerId),
      ...(area && { itinerary_area: area }),
      ledger: ledgerOf(trip),
      member_count: trip.members.length,
      role:
        trip.members.find((member) => member.user.toString() === viewerId)?.role === 'admin'
          ? 'admin'
          : 'member',
      my_spent: summary?.mySpent ?? 0,
      my_balance: summary?.myBalance ?? 0,
    };
  });

  return formattedTrips;
}
