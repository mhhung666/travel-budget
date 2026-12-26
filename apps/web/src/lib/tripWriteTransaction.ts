import mongoose, { mongo } from 'mongoose';
import { dbConnect } from './mongodb';
import { authorizeLedger, validateLedgerChildren } from './ledger';
import { withMongoTransaction, type TransactionOperation } from './mongoDeadline';

export type TripTransactionOptions = TransactionOperation;

export class TripWriteError extends Error {
  constructor(public readonly code: 'FORBIDDEN' | 'NOT_FOUND' | 'VALIDATION_ERROR' | 'CONFLICT') {
    super(code);
  }
}

/** Retry only database work. Resolve external uploads before entering; deliver effects afterwards. */
export async function withTripWrite<T>(
  tripId: string,
  actorId: string,
  write: (session: mongo.ClientSession, options: () => TripTransactionOptions) => Promise<T>,
  role?: 'admin'
): Promise<T> {
  await dbConnect();
  const db = mongoose.connection.db!;
  return withTripWriteInDatabase(db, tripId, actorId, write, role);
}

/** Same fence and transaction for raw DB services and model-backed Web writers. */
export async function withTripWriteInDatabase<T>(
  db: mongo.Db,
  tripId: string,
  actorId: string,
  write: (session: mongo.ClientSession, options: () => TripTransactionOptions) => Promise<T>,
  role?: 'admin'
): Promise<T> {
  return db.client.withSession((session) =>
    withMongoTransaction(
      session,
      async (session, options) => {
        const parent = await db.collection('trips').findOneAndUpdate(
          {
            _id: new mongo.ObjectId(tripId),
            members: {
              $elemMatch: { user: new mongo.ObjectId(actorId), ...(role ? { role } : {}) },
            },
            expenseDeliveryDeleting: { $ne: true },
          },
          { $inc: { expenseDeliveryFence: 1 } },
          options()
        );
        if (!parent) throw new TripWriteError('FORBIDDEN');
        authorizeLedger(parent);
        await validateLedgerChildren(db, parent, session, options);
        return write(session, options);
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

/** Membership and financial context from one consistent snapshot, without a write fence. */
export async function withTripReadInDatabase<T>(
  db: mongo.Db,
  tripId: string,
  actorId: string,
  read: (session: mongo.ClientSession, options: () => TripTransactionOptions) => Promise<T>
): Promise<T> {
  return db.client.withSession((session) =>
    withMongoTransaction(
      session,
      async (session, options) => {
        const parent = await db.collection('trips').findOne(
          {
            _id: new mongo.ObjectId(tripId),
            'members.user': new mongo.ObjectId(actorId),
            expenseDeliveryDeleting: { $ne: true },
          },
          options()
        );
        if (!parent) throw new TripWriteError('FORBIDDEN');
        authorizeLedger(parent);
        await validateLedgerChildren(db, parent, session, options);
        return read(session, options);
      },
      {
        readConcern: { level: 'snapshot' },
        readPreference: 'primary',
        budgetMS: 20_000,
      }
    )
  );
}
