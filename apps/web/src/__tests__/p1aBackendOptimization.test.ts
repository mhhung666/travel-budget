// @vitest-environment node
import { randomUUID } from 'node:crypto';
import mongoose, { mongo } from 'mongoose';
import { NextRequest } from 'next/server';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  sessionFromRequest: vi.fn(),
  validateChildren: vi.fn(),
  readSnapshot: vi.fn(),
  writeFence: vi.fn(),
  connect: vi.fn(),
}));

vi.mock('@/lib/env', () => ({
  getEnv: () => ({
    MONGODB_URI: 'mongodb://127.0.0.1:27017/travel-budget-p1a-test',
    JWT_SECRET: 'p1a-unit-tests-only-secret-at-least-32-chars',
  }),
}));

vi.mock('@/lib/auth', async (original) => ({
  ...(await original<typeof import('@/lib/auth')>()),
  getSessionFromRequest: mocks.sessionFromRequest,
}));

vi.mock('@/lib/ledger', async (original) => ({
  ...(await original<typeof import('@/lib/ledger')>()),
  validateLedgerChildren: mocks.validateChildren,
}));

vi.mock('@/lib/tripWriteTransaction', async (original) => ({
  ...(await original<typeof import('@/lib/tripWriteTransaction')>()),
  withTripReadInDatabase: mocks.readSnapshot,
  withTripWriteInDatabase: mocks.writeFence,
}));

import proxy from '@/proxy';
import { MONGO_POOL_OPTIONS, dbConnect } from '@/lib/mongodb';
import { currentLedger, withLedgerV2 } from '@/lib/ledger';
import { requireTripMember } from '@/lib/mobile/access';
import { MUTATION_REQUESTS, readTripMutation } from '@/lib/tripEntry';
import { readWebSettingsReceipt } from '@/lib/webSettingsWrite';

const USER_ID = '507f191e810c19729de860ea';
const TRIP_ID = '507f1f77bcf86cd799439011';

const previousDb = Object.getOwnPropertyDescriptor(mongoose.connection, 'db');
const tripFindOne = vi.fn();

Object.defineProperty(mongoose.connection, 'db', {
  configurable: true,
  value: {
    collection: (name: string) => {
      if (name === 'trips') return { findOne: tripFindOne };
      throw new Error(`Unexpected collection access: ${name}`);
    },
  },
});

afterAll(() => {
  if (previousDb) Object.defineProperty(mongoose.connection, 'db', previousDb);
  else Reflect.deleteProperty(mongoose.connection, 'db');
});

beforeEach(() => {
  vi.clearAllMocks();
});

describe('proxy route short-circuiting', () => {
  it.each([
    '/',
    '/map',
    '/map/share/abc12345',
    '/wrapped/share/abc12345/2026',
    `/trips/${TRIP_ID}`,
    `/trips/${TRIP_ID}/expenses`,
    '/join/abc12345',
  ])('skips session DB lookup on non-gated path %s', async (pathname) => {
    const response = await proxy(new NextRequest(`https://example.com${pathname}`));
    expect(response.status).toBe(200);
    expect(mocks.sessionFromRequest).not.toHaveBeenCalled();
  });

  it('redirects logged-in users away from /login and logged-out users away from /trips', async () => {
    mocks.sessionFromRequest.mockResolvedValueOnce({
      userId: USER_ID,
      username: 'amy',
      expiresAt: new Date(Date.now() + 60_000),
    });
    const authRedirect = await proxy(new NextRequest('https://example.com/login'));
    expect(authRedirect.status).toBe(307);
    expect(authRedirect.headers.get('location')).toBe('https://example.com/trips');

    mocks.sessionFromRequest.mockResolvedValueOnce(null);
    const protectedRedirect = await proxy(new NextRequest('https://example.com/trips'));
    expect(protectedRedirect.status).toBe(307);
    expect(protectedRedirect.headers.get('location')).toBe('https://example.com/login');
    expect(mocks.sessionFromRequest).toHaveBeenCalledTimes(2);
  });
});

describe('MongoDB connection pool bounds', () => {
  it('configures serverless pool size and idle socket timeout on mongoose.connect', async () => {
    expect(MONGO_POOL_OPTIONS).toEqual({
      bufferCommands: false,
      maxPoolSize: 10,
      maxIdleTimeMS: 60_000,
      serverSelectionTimeoutMS: 20_000,
      waitQueueTimeoutMS: 20_000,
      socketTimeoutMS: 20_000,
    });
    const globalForMongoose = globalThis as typeof globalThis & {
      _mongoose?: { conn: typeof mongoose | null; promise: Promise<typeof mongoose> | null };
    };
    const previousCache = globalForMongoose._mongoose
      ? { ...globalForMongoose._mongoose }
      : undefined;
    const spy = vi.spyOn(mongoose, 'connect').mockResolvedValueOnce(mongoose);
    try {
      if (globalForMongoose._mongoose) {
        globalForMongoose._mongoose.conn = null;
        globalForMongoose._mongoose.promise = null;
      }
      await dbConnect();
      expect(spy).toHaveBeenCalledWith(
        'mongodb://127.0.0.1:27017/travel-budget-p1a-test',
        MONGO_POOL_OPTIONS
      );
    } finally {
      spy.mockRestore();
      if (globalForMongoose._mongoose && previousCache) {
        globalForMongoose._mongoose.conn = previousCache.conn;
        globalForMongoose._mongoose.promise = previousCache.promise;
      }
    }
  });
});

describe('requireTripMember single-pass authorization', () => {
  it('queries trips once with projection and validates children once by default', async () => {
    const spy = vi.spyOn(mongoose, 'connect').mockResolvedValue(mongoose);
    tripFindOne.mockResolvedValueOnce({
      _id: new mongo.ObjectId(TRIP_ID),
      baseCurrency: 'JPY',
      members: [{ budget: { baseCurrency: 'JPY', total: 5000 } }],
    });
    try {
      await withLedgerV2(async () => {
        const resolved = await requireTripMember(USER_ID, TRIP_ID);
        expect(resolved).toBe(TRIP_ID);
        expect(currentLedger().baseCurrency).toBe('JPY');
      });
      expect(tripFindOne).toHaveBeenCalledExactlyOnceWith(
        {
          _id: new mongo.ObjectId(TRIP_ID),
          'members.user': new mongo.ObjectId(USER_ID),
          expenseDeliveryDeleting: { $ne: true },
        },
        { projection: { baseCurrency: 1, 'members.budget': 1 } }
      );
      expect(mocks.validateChildren).toHaveBeenCalledOnce();
    } finally {
      spy.mockRestore();
    }
  });

  it('skips child probes when caller enters a snapshot transaction ({ validateChildren: false })', async () => {
    const spy = vi.spyOn(mongoose, 'connect').mockResolvedValue(mongoose);
    tripFindOne.mockResolvedValueOnce({
      _id: new mongo.ObjectId(TRIP_ID),
      baseCurrency: 'USD',
    });
    try {
      await withLedgerV2(async () => {
        const resolved = await requireTripMember(USER_ID, TRIP_ID, { validateChildren: false });
        expect(resolved).toBe(TRIP_ID);
        expect(currentLedger().baseCurrency).toBe('USD');
      });
      expect(tripFindOne).toHaveBeenCalledOnce();
      expect(mocks.validateChildren).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });

  it('rejects malformed IDs and non-members with 404 without leaking existence', async () => {
    await expect(requireTripMember(USER_ID, 'abc12345')).rejects.toMatchObject({
      status: 404,
      code: 'NOT_FOUND',
    });
    await expect(requireTripMember('not-an-oid', TRIP_ID)).rejects.toMatchObject({
      status: 404,
      code: 'NOT_FOUND',
    });
    expect(tripFindOne).not.toHaveBeenCalled();
  });
});

describe('read-only receipt lookups without write fences', () => {
  it('readTripMutation uses findOne inside a read-only snapshot transaction (no findOneAndUpdate)', async () => {
    const uuid = randomUUID();
    const receiptFindOne = vi.fn().mockResolvedValueOnce({
      _id: `${USER_ID}:${uuid}`,
      fingerprint: 'hash',
      contractVersion: 2,
      ledger: { baseCurrency: 'USD', moneyScale: 2 },
      terminal: {
        status: 'committed',
        operation: 'trip.update',
        resourceId: TRIP_ID,
        result: { tripId: TRIP_ID },
      },
      createdAt: new Date(),
    });
    const tripSnapshotFindOne = vi.fn().mockResolvedValueOnce({
      _id: new mongo.ObjectId(TRIP_ID),
      baseCurrency: 'USD',
    });
    const tripFindOneAndUpdate = vi.fn();
    let capturedTxOptions: unknown;
    const fakeSession = {} as mongo.ClientSession;
    const db = {
      client: {
        withSession: async (cb: (s: mongo.ClientSession) => Promise<unknown>) => cb(fakeSession),
      },
      collection: (name: string) => {
        if (name === MUTATION_REQUESTS) return { findOne: receiptFindOne };
        if (name === 'trips')
          return { findOne: tripSnapshotFindOne, findOneAndUpdate: tripFindOneAndUpdate };
        throw new Error(`Unexpected collection: ${name}`);
      },
    } as unknown as mongo.Db;
    fakeSession.withTransaction = (async (fn: () => Promise<unknown>, opts: unknown) => {
      capturedTxOptions = opts;
      return fn();
    }) as unknown as mongo.ClientSession['withTransaction'];

    const terminal = await withLedgerV2(() => readTripMutation(db, USER_ID, uuid));
    expect(terminal).toMatchObject({ status: 'committed', operation: 'trip.update' });
    expect(tripSnapshotFindOne).toHaveBeenCalledOnce();
    const receiptOptions = receiptFindOne.mock.calls[0][1];
    expect(receiptOptions.session).toBe(fakeSession);
    expect(receiptOptions.signal).toBeInstanceOf(AbortSignal);
    expect(tripSnapshotFindOne).toHaveBeenCalledWith(
      {
        _id: new mongo.ObjectId(TRIP_ID),
        'members.user': new mongo.ObjectId(USER_ID),
        expenseDeliveryDeleting: { $ne: true },
      },
      {
        session: fakeSession,
        signal: receiptOptions.signal,
        maxTimeMS: expect.any(Number),
      }
    );
    expect(tripSnapshotFindOne.mock.calls[0][1].maxTimeMS).toBeLessThanOrEqual(
      receiptOptions.maxTimeMS
    );
    expect(tripFindOneAndUpdate).not.toHaveBeenCalled();
    expect(capturedTxOptions).toEqual({
      readConcern: { level: 'snapshot' },
      readPreference: 'primary',
      maxCommitTimeMS: 20_000,
    });
  });

  it('readWebSettingsReceipt uses withTripReadInDatabase instead of withTripWriteInDatabase', async () => {
    const uuid = randomUUID();
    const receiptFindOne = vi.fn().mockResolvedValueOnce({
      _id: `${USER_ID}:${uuid}`,
      webSettingsKind: 'budget',
      contractVersion: 2,
      ledger: { baseCurrency: 'TWD', moneyScale: 2 },
      trip: new mongo.ObjectId(TRIP_ID),
      terminal: {
        status: 'committed',
        operation: 'budget.set',
        result: { tripId: TRIP_ID, updated: true, ledger: { baseCurrency: 'TWD', moneyScale: 2 } },
      },
    });
    mocks.readSnapshot.mockImplementationOnce(async (_db, _trip, _actor, cb) => cb({}));
    const db = {
      collection: () => ({ findOne: receiptFindOne }),
    } as unknown as mongo.Db;

    const terminal = await withLedgerV2(() => readWebSettingsReceipt(db, USER_ID, uuid));
    expect(terminal).toMatchObject({ status: 'committed', operation: 'budget.set' });
    expect(mocks.readSnapshot).toHaveBeenCalledOnce();
    expect(mocks.writeFence).not.toHaveBeenCalled();
  });
});
