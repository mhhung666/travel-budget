import mongoose from 'mongoose';
import { authorizeLedger, validateLedgerChildren } from '@/lib/ledger';
import { dbConnect } from '@/lib/mongodb';
import { ApiError } from './http';
import { idSchema } from './contract';

export interface RequireTripMemberOptions {
  /**
   * Set `false` when the caller immediately enters `withTripReadInDatabase` or
   * `withTripWriteInDatabase`, which repeats membership and child-unit validation
   * inside its snapshot transaction.
   */
  validateChildren?: boolean;
}

/**
 * Authorizes a bearer user for one trip and returns the trip ObjectId.
 * Native `/api/v2` accepts member ObjectIds only: share codes never fall back to public data, and
 * malformed ids, missing trips and non-members are indistinguishable (404).
 */
export async function requireTripMember(
  userId: string,
  tripId: string,
  options?: RequireTripMemberOptions
): Promise<string> {
  if (!idSchema.safeParse(tripId).success || !idSchema.safeParse(userId).success)
    throw new ApiError(404, 'NOT_FOUND');
  await dbConnect();
  const db = mongoose.connection.db!;
  const tripObjectId = new mongoose.mongo.ObjectId(tripId);
  const trip = await db.collection('trips').findOne(
    {
      _id: tripObjectId,
      'members.user': new mongoose.mongo.ObjectId(userId),
      expenseDeliveryDeleting: { $ne: true },
    },
    { projection: { baseCurrency: 1, 'members.budget': 1 } }
  );
  if (!trip) throw new ApiError(404, 'NOT_FOUND');
  authorizeLedger(trip);
  if (options?.validateChildren !== false) {
    await validateLedgerChildren(db, { ...trip, _id: tripObjectId });
  }
  return tripObjectId.toHexString();
}
