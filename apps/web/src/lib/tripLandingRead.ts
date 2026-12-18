import mongoose from 'mongoose';
import { Trip as TripModel } from '@/models';
import { readChecklists } from '@/lib/checklistRead';
import { dbConnect } from '@/lib/mongodb';
import { getMemberTrip } from '@/lib/permissions';
import { toTripDto, type TripDtoInput } from '@/lib/dto';
import { readTripShell, type LeanTripShell } from '@/lib/tripShellRead';
import { readItinerary } from '@/lib/itineraryRead';
import { readSettlement } from '@/lib/settlementRead';
import { readWebPaymentContext } from '@/lib/paymentWrite';
import { getEnv } from '@/lib/env';
import { authorizeLedger, validateLedgerChildren } from './ledger';
import type { TripLanding } from '@/types/tripLanding';

const projection =
  'name description startDate endDate destinationLocation hashCode createdAt currencySettings';
type LandingTrip = TripDtoInput & LeanTripShell;

/** A bounded landing payload: no expense rows, photos, tags or member profiles. */
export async function readTripLanding(
  id: string,
  viewerId?: string,
  viewerDate?: string
): Promise<TripLanding | null> {
  let trip: LandingTrip | null;
  if (viewerId) {
    const result = await getMemberTrip<LandingTrip>(viewerId, id, `${projection} legacyBudget`);
    trip = result?.trip ?? null;
    if (!trip) return null;
    authorizeLedger(trip);
  } else {
    // The public capability is exclusively a short share code, never an ObjectId.
    if (!/^[a-z0-9]{6,10}$/.test(id)) return null;
    await dbConnect();
    trip = await TripModel.findOne({ hashCode: id })
      .select(`${projection} members.user baseCurrency`)
      .lean<LandingTrip | null>();
    if (!trip) return null;
    authorizeLedger(trip);
    await validateLedgerChildren(mongoose.connection.db!, {
      ...trip,
      _id: new mongoose.mongo.ObjectId(trip._id.toString()),
    });
  }
  const tripId = trip._id.toString();
  const dto = toTripDto(trip, viewerId);
  const today =
    viewerDate && /^\d{4}-\d{2}-\d{2}$/.test(viewerDate)
      ? viewerDate
      : new Date().toISOString().slice(0, 10);
  const phase =
    dto.start_date && today < dto.start_date
      ? 'preTrip'
      : dto.end_date && today > dto.end_date
        ? 'postTrip'
        : dto.start_date
          ? 'ongoing'
          : 'preTrip';
  const [shell, itinerary, checklists, settlement] = await Promise.all([
    readTripShell(trip, viewerId, today),
    readItinerary(tripId, !!viewerId),
    phase === 'preTrip' ? readChecklists(tripId) : Promise.resolve(null),
    // The landing bootstraps the settlement tab's cache. Its member payload must
    // include the exact revision and transfer IDs that a subsequent confirmation uses.
    phase === 'postTrip'
      ? viewerId
        ? readWebPaymentContext(mongoose.connection.db!, viewerId, tripId, getEnv().JWT_SECRET)
        : readSettlement(
            tripId,
            trip.members.map((member) => member.user.toString()),
            trip
          )
      : Promise.resolve(null),
  ]);
  return { trip: dto, shell, itinerary, checklists, settlement };
}
