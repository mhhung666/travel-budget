import { readActivityExpenses } from '@/lib/activityExpenses';
import { idSchema } from '@travel-budget/contracts';
import { getMemberTrip } from '@/lib/permissions';
import { readItinerary } from '@/lib/itineraryRead';
import { projectMobileItinerary } from '../itineraryProjection';
import { ApiError } from './http';
import mongoose from 'mongoose';
import { requireTripMember } from './access';
import { ticketWallet, ticketView } from '@/lib/ticketRead';
import { ReceiptReadError } from '@/lib/receiptRead';

export async function mobileTickets(
  user: string,
  trip: string,
  ...target: [] | [URL] | [string, string]
) {
  await requireTripMember(user, trip, { validateChildren: false });
  try {
    const db = mongoose.connection.db!;
    if (target.length === 2) return await ticketView(db, user, trip, target[0], target[1]);
    const wallet = await ticketWallet(db, user, trip);
    // A single unknown discriminator would make older apps reject the entire wallet.
    const kinds = new Set(
      target[0]?.searchParams.get('ticketKinds')?.split(',') ?? ['flight', 'hotel', 'car']
    );
    for (const item of wallet.items) {
      if (item.ticketDetails && !kinds.has(item.ticketDetails.kind)) delete item.ticketDetails;
    }
    return wallet;
  } catch (error) {
    if (error instanceof ReceiptReadError)
      throw new ApiError(error.code === 'ATTACHMENT_DATA_INVALID' ? 503 : 404, error.code);
    throw error;
  }
}

type TripDates = {
  _id: { toString(): string };
  members: { user: { toString(): string }; role?: 'admin' | 'member' | null }[];
  startDate?: Date | null;
  endDate?: Date | null;
};

/** Same reader/order/date rules as Web, with an explicit native read-only projection. */
export async function mobileItinerary(actorId: string, tripId: string) {
  if (!idSchema.safeParse(tripId).success) throw new ApiError(404, 'NOT_FOUND');
  const member = await getMemberTrip<TripDates>(actorId, tripId, '_id startDate endDate');
  if (!member) throw new ApiError(404, 'NOT_FOUND');
  const days = await readItinerary(member.membership.tripId, true);
  const result = projectMobileItinerary(member.membership.tripId, member.trip, days);
  if (days.length)
    result.activityExpenses = await readActivityExpenses(member.membership.tripId, actorId);
  return result;
}
