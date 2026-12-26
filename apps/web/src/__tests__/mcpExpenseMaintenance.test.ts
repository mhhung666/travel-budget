// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { mongo } from 'mongoose';
import { expect, it, vi } from 'vitest';
import { maintainExpense, readAssistantExpense } from '@/lib/expenseMaintenance';
import { withLedgerV2 } from '@/lib/ledger';
import { prepareProposal } from '@/lib/mcp/expenseChanges';

// Exercise the shared expense service with a local collection double. The replica-set
// suite separately checks rollback and concurrent writers.
it('keeps hidden fields private but includes them in revision checks and closes each receipt once', async () => {
  const actor = new mongo.ObjectId(),
    trip = new mongo.ObjectId(),
    expense = new mongo.ObjectId();
  const actorId = actor.toString(),
    tripId = trip.toString(),
    expenseId = expense.toString();
  const parent = {
    _id: trip,
    baseCurrency: 'JPY',
    members: [{ user: actor }],
    currencySettings: { defaultCurrency: 'USD' },
  };
  const raw = {
    _id: expense,
    trip,
    payer: actor,
    amount: 300,
    originalAmount: 10,
    currency: 'USD',
    exchangeRate: 30,
    baseCurrency: 'JPY',
    splits: [{ user: actor, shareAmount: 300 }],
    description: 'Taxi',
    category: 'transportation',
    date: new Date('2026-12-21'),
    attachments: [{ key: 'PRIVATE' }],
    tags: ['PRIVATE'],
    itineraryDays: [new mongo.ObjectId()],
  };
  const session = { withTransaction: (work: () => unknown) => work() };
  const receipts = new Map<string, mongo.Document>();
  const updateOne = vi.fn((_filter: unknown, change: mongo.Document) =>
    Object.assign(raw, change.$set)
  );
  const log = vi.fn();
  const db = {
    client: { withSession: (fn: (s: typeof session) => unknown) => fn(session) },
    collection: (name: string) => {
      switch (name) {
        case 'trips':
          return { findOne: () => parent, findOneAndUpdate: () => parent };
        case 'users':
          return { find: () => ({ toArray: () => [{ _id: actor, displayName: 'A' }] }) };
        case 'expenses':
          return {
            findOne: (filter: mongo.Document) =>
              filter._id?.equals(expense) && filter.trip?.equals(trip) ? raw : null,
            updateOne,
          };
        case 'activitylogs':
          return { insertOne: log };
        case 'mutationrequests':
          return {
            findOne: (q: mongo.Document) => receipts.get(q._id),
            insertOne: (doc: mongo.Document) => receipts.set(doc._id, doc),
          };
        default:
          return { findOne: () => null };
      }
    },
  } as unknown as mongo.Db;
  const secret = 'local-test-secret';
  const read = () =>
    withLedgerV2(() => readAssistantExpense(db, actorId, tripId, expenseId, secret));
  const before = (await read())!;
  expect(JSON.stringify(before)).not.toMatch(
    /PRIVATE|attachments|tags|itineraryDays|currencySettings|capabilities/
  );
  expect(before.expense.itineraryDayIds).toEqual([raw.itineraryDays[0].toString()]);
  const finish = vi.fn(async (options: () => { session: unknown }) => {
    expect(options()).toEqual({
      session,
      signal: expect.any(AbortSignal),
      maxTimeMS: expect.any(Number),
    });
  });
  function run(revision: string) {
    const change = prepareProposal(
      {
        tripId,
        expenseId,
        requestId: randomUUID(),
        baseCurrency: 'JPY',
        expectedRevision: revision,
        changes: { mode: 'basic', description: 'Train' },
      },
      [],
      randomUUID()
    );
    if (!change || !('operation' in change) || change.operation === 'expense.attach_receipts')
      throw new Error('Invalid proposal');
    return () =>
      withLedgerV2(() =>
        maintainExpense(
          db,
          actorId,
          tripId,
          expenseId,
          change.operation,
          change.input,
          secret,
          vi.fn(),
          finish
        )
      );
  }
  raw.attachments[0].key = 'PRIVATE-CHANGED';
  const stale = run(before.revision);
  await expect(stale()).rejects.toMatchObject({ code: 'RESOURCE_CHANGED' });
  await expect(stale()).rejects.toMatchObject({ code: 'RESOURCE_CHANGED' });
  expect(finish).toHaveBeenCalledExactlyOnceWith(expect.any(Function), false);
  expect(updateOne).not.toHaveBeenCalled();
  const current = (await read())!;
  const apply = run(current.revision);
  const result = await apply();
  expect(await apply()).toEqual(result);
  expect(updateOne).toHaveBeenCalledTimes(1);
  expect(updateOne.mock.calls[0][1]).toEqual({ $set: { description: 'Train' } });
  expect(log).toHaveBeenCalledTimes(1);
  expect(finish).toHaveBeenCalledTimes(2);
  expect(finish).toHaveBeenLastCalledWith(
    expect.any(Function),
    true,
    expect.objectContaining({
      revision: expect.any(String),
      before: expect.objectContaining({ description: 'Taxi' }),
    })
  );
  expect(receipts.size).toBe(2);
});
