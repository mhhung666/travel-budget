import { mongo } from 'mongoose';

// Driver 7.8 disabled timeoutMS (GHSA-77w5-j825-v4qm). Create a fresh signal for
// each operation, never when constructing a long-lived queue or a push worker.
export function mongoOperationLimits(ms: number) {
  return { maxTimeMS: ms, signal: AbortSignal.timeout(ms) };
}

export type TransactionOperation = {
  session: mongo.ClientSession;
  maxTimeMS: number;
  signal: AbortSignal;
};

export type TransactionOptions = () => TransactionOperation;

/**
 * Keep the driver's transaction, rollback and commit retry protocol. Retries
 * share the original deadline. Never return a late callback result for commit.
 * The driver only accepts a separate server-side limit for commit itself.
 */
export function withMongoTransaction<T>(
  session: mongo.ClientSession,
  work: (session: mongo.ClientSession, operation: TransactionOptions) => Promise<T>,
  { budgetMS, ...options }: mongo.TransactionOptions & { budgetMS: number }
): Promise<T> {
  const deadline = performance.now() + budgetMS;
  const signal = AbortSignal.timeout(budgetMS);
  const remaining = () => {
    const ms = Math.ceil(deadline - performance.now());
    if (ms <= 0 || signal.aborted)
      throw new mongo.MongoOperationTimeoutError('Transaction deadline exceeded');
    return ms;
  };
  const operation = () => ({ session, maxTimeMS: remaining(), signal });

  return session.withTransaction(
    async () => {
      remaining();
      const result = await work(session, operation);
      remaining();
      return result;
    },
    { ...options, maxCommitTimeMS: budgetMS }
  );
}
