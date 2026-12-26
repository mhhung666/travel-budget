import { mongo } from 'mongoose';
import { withMongoTransaction, type TransactionOptions } from './mongoDeadline';

export class TripDeletionError extends Error {}

export const TRIP_CHILD_COLLECTIONS = [
  'expenses',
  'expensecreaterequests',
  'itinerarydays',
  'itinerarymutationrequests',
  'payments',
  'checklists',
  'notifications',
  'activitylogs',
  'comments',
  'notes',
  'photos',
  'photouploadjobs',
] as const;

/** Sequential inside transactions; also used by the delayed cleanup sweep for late writers. */
export async function clearTripChildren(
  db: mongo.Db,
  trip: mongo.ObjectId,
  options?: TransactionOptions
) {
  for (const name of TRIP_CHILD_COLLECTIONS)
    await db.collection(name).deleteMany({ trip }, options?.());
  for (const name of ['flightrecords', 'stayrecords'])
    await db.collection(name).updateMany({ trip }, { $set: { trip: null } }, options?.());
  const tripId = trip.toHexString();
  await db.collection('receiptwrites').deleteMany({ trip: tripId }, options?.());
  // Clean up any legacy Web AI quota rows within their TTL.
  await db
    .collection('aiimportusages')
    .deleteMany({ scope: 'trip', scopeKey: tripId }, options?.());
}

export async function deleteTripAtomically(db: mongo.Db, tripId: string, actorId: string) {
  const trip = new mongo.ObjectId(tripId);
  const actor = new mongo.ObjectId(actorId);
  await db.client.withSession((session) =>
    withMongoTransaction(
      session,
      async (_, options) => {
        const parent = await db
          .collection('trips')
          .findOneAndUpdate(
            { _id: trip, members: { $elemMatch: { user: actor, role: 'admin' } } },
            { $set: { expenseDeliveryDeleting: true }, $inc: { expenseDeliveryFence: 1 } },
            options()
          );
        if (!parent) throw new TripDeletionError('FORBIDDEN');
        await deleteTripInTransaction(db, options, trip);
      },
      {
        readConcern: { level: 'snapshot' },
        writeConcern: { w: 'majority' },
        readPreference: 'primary',
        budgetMS: 20_000,
      }
    )
  );
}

export async function deleteTripInTransaction(
  db: mongo.Db,
  options: TransactionOptions,
  trip: mongo.ObjectId
) {
  // The job survives the parent. No external storage operation runs before commit.
  await db.collection('tripcleanupjobs').updateOne(
    { _id: trip },
    {
      $setOnInsert: {
        createdAt: new Date(),
        availableAt: new Date(),
        attempts: 0,
        prefixIndex: 0,
      },
    },
    { ...options(), upsert: true }
  );
  await clearTripChildren(db, trip, options);
  await db.collection('trips').deleteOne({ _id: trip }, options());
}
