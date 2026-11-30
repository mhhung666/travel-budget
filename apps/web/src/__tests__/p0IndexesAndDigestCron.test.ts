// @vitest-environment node
import { NextRequest } from 'next/server';
import { mongo } from 'mongoose';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getEnv: vi.fn(),
  getResendConfig: vi.fn(),
  dbConnect: vi.fn(),
  findExpenses: vi.fn(),
  findTrips: vi.fn(),
  findUsers: vi.fn(),
  buildDigestEmail: vi.fn(),
  sendEmailBatch: vi.fn(),
  loggerError: vi.fn(),
}));

vi.mock('@/lib/env', () => ({
  getEnv: mocks.getEnv,
  getResendConfig: mocks.getResendConfig,
}));
vi.mock('@/lib/mongodb', () => ({ dbConnect: mocks.dbConnect }));
vi.mock('@/models', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/models')>();
  return {
    ...actual,
    Expense: Object.assign(actual.Expense, {
      find: () => ({
        select: () => ({
          populate: () => ({
            lean: mocks.findExpenses,
          }),
        }),
      }),
    }),
    Trip: Object.assign(actual.Trip, {
      find: () => ({
        select: () => ({
          lean: mocks.findTrips,
        }),
      }),
    }),
    User: Object.assign(actual.User, {
      find: () => ({
        select: () => ({
          lean: mocks.findUsers,
        }),
      }),
    }),
  };
});
vi.mock('@/lib/emailTemplates', () => ({ buildExpenseDigestEmail: mocks.buildDigestEmail }));
vi.mock('@/lib/email', () => ({ sendEmailBatch: mocks.sendEmailBatch }));
vi.mock('@/lib/logger', () => ({ logger: { error: mocks.loggerError } }));

import { Expense, Payment } from '@/models';
import { clearTripChildren, TRIP_CHILD_COLLECTIONS } from '@/lib/tripDeletion';
import { GET as runDigestCron } from '@/app/api/cron/expense-digest/route';
import {
  up,
  down,
  P0_INDEXES,
} from '../../migrations/20261130163000-p0-ledger-and-receipt-indexes.js';

function fakeMigrationDb({ preexisting = false }: { preexisting?: boolean } = {}) {
  const collections = new Set<string>(['expenses', 'payments']);
  const indexes = new Map<string, Array<Record<string, unknown>>>();
  const ledger = new Map<string, Record<string, unknown>>();
  const createdCollections: string[] = [];
  const createdIndexes: string[] = [];
  const droppedIndexes: string[] = [];

  for (const item of P0_INDEXES) {
    if (!indexes.has(item.collection)) {
      indexes.set(item.collection, [{ name: '_id_', key: { _id: 1 } }]);
    }
    if (preexisting) {
      collections.add(item.collection);
      indexes.get(item.collection)!.push({ name: item.name, key: item.key });
    }
  }

  const db = {
    listCollections: ({ name }: { name: string }) => ({
      hasNext: async () => collections.has(name),
    }),
    createCollection: async (name: string) => {
      collections.add(name);
      createdCollections.push(name);
      if (!indexes.has(name)) indexes.set(name, [{ name: '_id_', key: { _id: 1 } }]);
    },
    collection: (name: string) => {
      if (name === 'index_migration_ownership') {
        return {
          updateOne: async (
            { _id }: { _id: string },
            update: { $setOnInsert: Record<string, unknown> }
          ) => {
            if (!ledger.has(_id)) ledger.set(_id, update.$setOnInsert);
          },
          findOne: async ({ _id }: { _id: string }) => ledger.get(_id),
          deleteOne: async ({ _id }: { _id: string }) => ledger.delete(_id),
        };
      }
      return {
        listIndexes: () => ({ toArray: async () => indexes.get(name) ?? [] }),
        createIndex: async (key: Record<string, number>, options: { name: string }) => {
          if (!indexes.has(name)) indexes.set(name, [{ name: '_id_', key: { _id: 1 } }]);
          indexes.get(name)!.push({ key, ...options });
          createdIndexes.push(`${name}:${options.name}`);
        },
        dropIndex: async (indexName: string) => {
          droppedIndexes.push(`${name}:${indexName}`);
          indexes.set(
            name,
            (indexes.get(name) ?? []).filter((idx) => idx.name !== indexName)
          );
        },
      };
    },
  };

  return { db, collections, createdCollections, createdIndexes, droppedIndexes, ledger };
}

describe('P0 ledger/receipt index migration and trip deletion cascade', () => {
  it('creates missing receipt collections and indexes idempotently and rolls back only owned indexes', async () => {
    const state = fakeMigrationDb();
    await up(state.db as never);
    await up(state.db as never);

    expect(state.createdCollections.sort()).toEqual([
      'avatarwrites',
      'itinerarymutationrequests',
      'receiptwrites',
    ]);
    expect(state.createdIndexes).toHaveLength(P0_INDEXES.length);

    await down(state.db as never);
    await down(state.db as never);
    expect(state.droppedIndexes).toHaveLength(P0_INDEXES.length);
    expect(state.ledger.size).toBe(0);
    // Durable collections remain intact on rollback.
    expect(state.collections.has('receiptwrites')).toBe(true);
    expect(state.collections.has('itinerarymutationrequests')).toBe(true);
    expect(state.collections.has('avatarwrites')).toBe(true);
  });

  it('preserves pre-existing indexes on rollback', async () => {
    const state = fakeMigrationDb({ preexisting: true });
    state.collections.add('avatarwrites');
    await up(state.db as never);
    await down(state.db as never);
    expect(state.createdIndexes).toHaveLength(0);
    expect(state.droppedIndexes).toHaveLength(0);
  });

  it('keeps Expense and Payment Mongoose schemas aligned with { trip: 1, baseCurrency: 1 }', () => {
    for (const schema of [Expense.schema, Payment.schema]) {
      const match = (schema.indexes() as Array<[Record<string, unknown>, unknown]>).find(
        ([key]) => JSON.stringify(key) === JSON.stringify({ trip: 1, baseCurrency: 1 })
      );
      expect(match).toBeDefined();
    }
  });

  it('cascades trip deletion to itinerarymutationrequests and string-keyed receiptwrites', async () => {
    const deleted: Array<{ name: string; filter: unknown }> = [];
    const updated: Array<{ name: string; filter: unknown }> = [];
    const fakeDb = {
      collection: (name: string) => ({
        deleteMany: async (filter: unknown) => {
          deleted.push({ name, filter });
        },
        updateMany: async (filter: unknown) => {
          updated.push({ name, filter });
        },
      }),
    } as unknown as mongo.Db;
    const trip = new mongo.ObjectId('507f191e810c19729de860ea');

    expect(TRIP_CHILD_COLLECTIONS).toContain('itinerarymutationrequests');
    await clearTripChildren(fakeDb, trip);

    expect(deleted).toContainEqual({
      name: 'itinerarymutationrequests',
      filter: { trip },
    });
    expect(deleted).toContainEqual({
      name: 'receiptwrites',
      filter: { trip: trip.toHexString() },
    });
    expect(updated).toHaveLength(2);
  });
});

describe('GET /api/cron/expense-digest hardening', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getEnv.mockReturnValue({ CRON_SECRET: 'top-secret-cron-token' });
    mocks.getResendConfig.mockReturnValue({ appUrl: 'https://travel.example.com' });
    mocks.dbConnect.mockResolvedValue(undefined);
    mocks.buildDigestEmail.mockResolvedValue({ subject: 'Digest', html: '<p>Digest</p>' });
    mocks.sendEmailBatch.mockResolvedValue(1);
  });

  it('rejects missing or mismatched bearer secrets', async () => {
    const missing = await runDigestCron(
      new NextRequest('http://localhost/api/cron/expense-digest')
    );
    expect(missing.status).toBe(401);

    const wrongLength = await runDigestCron(
      new NextRequest('http://localhost/api/cron/expense-digest', {
        headers: { authorization: 'Bearer short' },
      })
    );
    expect(wrongLength.status).toBe(401);

    const sameLengthWrong = await runDigestCron(
      new NextRequest('http://localhost/api/cron/expense-digest', {
        headers: { authorization: 'Bearer top-secret-cron-tokex' },
      })
    );
    expect(sameLengthWrong.status).toBe(401);
  });

  it('isolates a single trip with mismatched ledger currency and still sends digests for valid trips', async () => {
    mocks.findExpenses.mockResolvedValue([
      {
        trip: 'trip-corrupt',
        baseCurrency: 'JPY',
        amount: 500,
        description: 'Broken currency row',
        createdBy: 'alice',
        payer: { displayName: 'Alice' },
      },
      {
        trip: 'trip-healthy',
        baseCurrency: 'USD',
        amount: 40,
        description: 'Taxi',
        createdBy: 'alice',
        payer: { displayName: 'Alice' },
      },
    ]);
    mocks.findTrips.mockResolvedValue([
      {
        _id: 'trip-corrupt',
        baseCurrency: 'USD',
        name: 'Corrupt Trip',
        hashCode: 'c1',
        members: [{ user: 'alice' }, { user: 'bob' }],
      },
      {
        _id: 'trip-healthy',
        baseCurrency: 'USD',
        name: 'Healthy Trip',
        hashCode: 'h1',
        members: [{ user: 'alice' }, { user: 'bob' }],
      },
    ]);
    mocks.findUsers.mockResolvedValue([
      { _id: 'bob', email: 'bob@example.com', notifyByEmail: true, locale: 'en', isVirtual: false },
    ]);

    const response = await runDigestCron(
      new NextRequest('http://localhost/api/cron/expense-digest', {
        headers: { authorization: 'Bearer top-secret-cron-token' },
      })
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      success: true,
      usersNotified: 1,
      emailsSent: 1,
    });
    expect(mocks.loggerError).toHaveBeenCalledWith(
      'Skipping trip with invalid ledger currency in expense digest',
      expect.objectContaining({ tripId: 'trip-corrupt', errorCode: 'LEDGER_DATA_INVALID' })
    );
    expect(mocks.sendEmailBatch).toHaveBeenCalledOnce();
  });
});
