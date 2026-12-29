import mongoose, { mongo } from 'mongoose';
import { dbConnect } from './mongodb';
import { withMongoTransaction, type TransactionOptions } from './mongoDeadline';

// Deletion checks for trips and removes personal records in its own snapshot.
// A read here would let both operations commit. As in virtual-member claims,
// write the same users so one transaction retries against the newer state.
export async function lockRealAccounts(
  db: mongo.Db,
  ids: readonly string[],
  options: TransactionOptions
) {
  const users = [...new Set(ids)].map((id) => new mongo.ObjectId(id));
  if (!users.length) return true;
  const locked = await db
    .collection('users')
    .updateMany(
      { _id: { $in: users }, isVirtual: { $ne: true } },
      { $inc: { expenseDeliveryFence: 1 } },
      options()
    );
  return locked.matchedCount === users.length;
}

class AccountUnavailable extends Error {}

/** Personal inserts and upserts. Do not deliver external effects inside the retryable callback. */
export async function withAccountWrite<T>(
  ids: readonly string[],
  write: (options: TransactionOptions) => Promise<T>
): Promise<T | null> {
  await dbConnect();
  const db = mongoose.connection.db!;
  try {
    return await db.client.withSession((session) =>
      withMongoTransaction(
        session,
        async (_, options) => {
          if (!(await lockRealAccounts(db, ids, options))) throw new AccountUnavailable();
          return write(options);
        },
        {
          readConcern: { level: 'snapshot' },
          writeConcern: { w: 'majority' },
          readPreference: 'primary',
          budgetMS: 10_000,
        }
      )
    );
  } catch (error) {
    if (error instanceof AccountUnavailable) return null;
    throw error;
  }
}
