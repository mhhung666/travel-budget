// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mongo } from 'mongoose';
import { withTripReadInDatabase, withTripWriteInDatabase } from '@/lib/tripWriteTransaction';
import { mongoOperationLimits, type TransactionOperation } from '@/lib/mongoDeadline';

const h = vi.hoisted(() => ({
  clock: 0,
  operations: [] as TransactionOperation[],
  validate: vi.fn(),
}));
vi.mock('@/lib/mongodb', () => ({ dbConnect: vi.fn() }));
vi.mock('@/lib/ledger', () => ({ authorizeLedger: vi.fn(), validateLedgerChildren: h.validate }));
const id = 'a'.repeat(24);
beforeEach(() => {
  vi.resetAllMocks();
  h.clock = 0;
  h.operations = [];
  vi.spyOn(performance, 'now').mockImplementation(() => h.clock);
  h.validate.mockImplementation(async (_db, _parent, _session, options) => {
    h.operations.push(options());
    h.clock += 3000;
    h.operations.push(options());
    h.clock += 2000;
  });
});
afterEach(() => vi.restoreAllMocks());

function database() {
  const commit = vi.fn();
  const session = {
    withTransaction: vi.fn(async (fn: () => Promise<unknown>, _options: unknown) => {
      const result = await fn();
      commit();
      return result;
    }),
  };
  const findOne = vi.fn(async (_filter, options) => {
    h.operations.push(options);
    h.clock += 2000;
    return { _id: new mongo.ObjectId(id), members: [] };
  });
  const db = {
    client: { withSession: async (fn: (s: unknown) => unknown) => fn(session) },
    collection: () => ({
      findOne,
      findOneAndUpdate: (filter: unknown, _update: unknown, options: TransactionOperation) =>
        findOne(filter, options),
    }),
  } as unknown as mongo.Db;
  return { db, session, findOne, commit };
}

it('shares one deadline across authorization, ledger probes, find and getMore, with a server limit on commit', async () => {
  const { db, session, commit } = database();
  const result = await withTripReadInDatabase(db, id, id, async (_session, options) => {
    h.operations.push(options());
    h.clock += 1000;
    return 'complete';
  });
  expect(result).toBe('complete');
  expect(commit).toHaveBeenCalledTimes(1);
  expect(h.operations.map((o) => o.maxTimeMS)).toEqual([20000, 18000, 15000, 13000]);
  expect(h.operations[0].signal).toBeInstanceOf(AbortSignal);
  for (const op of h.operations) {
    expect(op.signal).toBe(h.operations[0].signal);
    expect(op.session).toBe(session);
  }
  expect(session.withTransaction.mock.calls[0][1]).toEqual({
    readConcern: { level: 'snapshot' },
    readPreference: 'primary',
    maxCommitTimeMS: 20000,
  });
});

it.each([withTripReadInDatabase, withTripWriteInDatabase])(
  'rejects a late result before handing it to the driver for commit',
  async (run) => {
    const { db, commit } = database();
    await expect(
      run(db, id, id, async () => {
        h.clock = 20001;
        return 'too late';
      })
    ).rejects.toBeInstanceOf(mongo.MongoOperationTimeoutError);
    expect(commit).not.toHaveBeenCalled();
  }
);

it('retrying the snapshot reuses the deadline and cancellation signal', async () => {
  const { db, session } = database();
  session.withTransaction.mockImplementationOnce(async (fn) => {
    await expect(fn()).rejects.toThrow('retry');
    return fn();
  });
  let attempt = 0;
  await withTripReadInDatabase(db, id, id, async (_session, options) => {
    h.operations.push(options());
    if (!attempt++) {
      h.clock += 1000;
      throw new mongo.MongoServerError({ message: 'retry' });
    }
    return 'complete';
  });
  expect(h.operations.map((o) => o.maxTimeMS)).toEqual([
    20000, 18000, 15000, 13000, 12000, 10000, 7000, 5000,
  ]);
  expect(new Set(h.operations.map((o) => o.signal)).size).toBe(1);
});

it('does not send another operation if the retry starts beyond the original deadline', async () => {
  const { db, session, findOne } = database();
  session.withTransaction.mockImplementationOnce(async (fn) => {
    await expect(fn()).rejects.toThrow('retry');
    h.clock = 20000;
    return fn();
  });
  await expect(
    withTripReadInDatabase(db, id, id, async () => {
      throw new mongo.MongoServerError({ message: 'retry' });
    })
  ).rejects.toBeInstanceOf(mongo.MongoOperationTimeoutError);
  expect(findOne).toHaveBeenCalledTimes(1);
});

it('gives independent delivery operations fresh cancellation signals', () => {
  const timeout = vi.spyOn(AbortSignal, 'timeout');
  const first = mongoOperationLimits(2_000);
  const second = mongoOperationLimits(2_000);
  expect(timeout).toHaveBeenCalledTimes(2);
  expect(timeout).toHaveBeenCalledWith(2_000);
  expect(first.maxTimeMS).toBe(2_000);
  expect(first.signal).not.toBe(second.signal);
});
