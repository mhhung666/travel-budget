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

export async function mobileTickets(user: string, trip: string, ...file: [] | [string, string]) {
  await requireTripMember(user, trip, { validateChildren: false });
  try {
    const db = mongoose.connection.db!;
    return file.length
      ? await ticketView(db, user, trip, file[0], file[1])
      : await ticketWallet(db, user, trip);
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
