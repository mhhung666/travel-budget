import { mongo } from 'mongoose';
import { withMongoTransaction, type TransactionOptions } from './mongoDeadline';

export class NotePlanningError extends Error {
  constructor(
    public readonly code: 'FORBIDDEN' | 'NOT_FOUND' | 'VALIDATION_ERROR' | 'ACTIVITY_LIMIT'
  ) {
    super(code);
  }
}

/** The callback may retry: only transactional database writes belong here. */
export async function withNotePlanningTransaction<T>(
  db: mongo.Db,
  tripId: string,
  actorId: string,
  update: (session: mongo.ClientSession, options: TransactionOptions) => Promise<T>
): Promise<T> {
  const trip = new mongo.ObjectId(tripId);
  return db.client.withSession((session) =>
    withMongoTransaction(
      session,
      async (_, options) => {
        const parent = await db.collection('trips').findOneAndUpdate(
          {
            _id: trip,
            members: { $elemMatch: { user: new mongo.ObjectId(actorId) } },
            expenseDeliveryDeleting: { $ne: true },
          },
          { $inc: { expenseDeliveryFence: 1 } },
          options()
        );
        if (!parent) throw new NotePlanningError('FORBIDDEN');
        return update(session, options);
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
