import type { mongo } from 'mongoose';
import { withMongoTransaction, type TransactionOptions } from '@/lib/mongoDeadline';
import { TripWriteError } from '@/lib/tripWriteTransaction';

// A duplicate key or lost acknowledgement can both mean the request already exists.
// Recover only the caller's exact key. The caller must still compare the submitted payload.
async function insertOnce<T>(
  candidate: T,
  insert: (value: T) => Promise<unknown>,
  load: () => Promise<T | null>
): Promise<T> {
  try {
    await insert(candidate);
    return candidate;
  } catch (error) {
    const stored = await load();
    if (stored) return stored;
    throw error;
  }
}

export type RequestGuard<T> = {
  insert: (
    candidate: T,
    write: (value: T, options: TransactionOptions) => Promise<unknown>
  ) => Promise<T>;
  reload: () => Promise<T | null>;
};

/**
 * After the initial miss, a quota check, preview or duplicate insert can race
 * with both a concurrent writer and revocation. Reload only the same scoped
 * key, recheck live consent, then use the usual payload and mode checks.
 */
export function requestGuard<T, R>(
  db: mongo.Db,
  load: () => Promise<T | null>,
  authorize: (options?: TransactionOptions) => Promise<{ expiresAt: Date } | null>,
  respond: (row: T) => Promise<R>
) {
  const check = async (options?: TransactionOptions) => {
    if (!(await authorize(options))) throw new TripWriteError('FORBIDDEN');
  };
  const reload = async () => {
    const row = await load();
    if (row) await check();
    return row;
  };
  const recover = async (error: string) => {
    const row = await reload();
    return row ? respond(row) : { error };
  };
  // The grant fence and unique request must commit together. Any retry uses
  // the original candidate and deadline. Do not sign URLs or access R2 here.
  const insert: RequestGuard<T>['insert'] = (candidate, write) =>
    insertOnce(
      candidate,
      (value) =>
        db.client.withSession((session) =>
          withMongoTransaction(
            session,
            async (_, options) => {
              // A duplicate fails here before taking the grant lock. A denied
              // grant rolls back the uncommitted record and any reservations.
              await write(value, options);
              await check(options);
            },
            {
              readConcern: { level: 'snapshot' },
              writeConcern: { w: 'majority' },
              readPreference: 'primary',
              budgetMS: 20_000,
            }
          )
        ),
      reload
    );
  return { insert, reload, recover };
}
