// @vitest-environment node
import { randomUUID } from 'node:crypto';
import mongoose, { mongo } from 'mongoose';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { appendImportDay } from '@/lib/itineraryAppend';

const mocks = vi.hoisted(() => ({
  findOne: vi.fn(),
  findOneAndUpdate: vi.fn(),
  insertMany: vi.fn(),
  rebind: vi.fn(),
}));

vi.mock('@/models', () => ({
  ItineraryDay: {
    findOne: (...args: unknown[]) => mocks.findOne(...args),
    findOneAndUpdate: (...args: unknown[]) => mocks.findOneAndUpdate(...args),
    insertMany: (...args: unknown[]) => mocks.insertMany(...args),
  },
}));

vi.mock('@/lib/photoItineraryTransaction', () => ({
  rebindAutoPhotosInTransaction: (...args: unknown[]) => mocks.rebind(...args),
}));

const db = {} as mongoose.mongo.Db;
const session = {} as mongoose.mongo.ClientSession;
const tripId = new mongo.ObjectId().toHexString();
const parent = { startDate: new Date('2027-01-10'), endDate: new Date('2027-01-14') };

function leanQuery<T>(value: T) {
  return { select: () => ({ lean: async () => value }) };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.rebind.mockResolvedValue(undefined);
});

describe('appendImportDay', () => {
  it('creates a new day with appliedImportKeys and rebinds auto photos', async () => {
    mocks.findOne.mockReturnValueOnce(leanQuery(null));
    mocks.insertMany.mockResolvedValueOnce([{}]);

    const result = await appendImportDay(
      db,
      {
        tripId,
        operationId: randomUUID(),
        startDate: '2027-01-10',
        endDate: '2027-01-14',
        session,
        day: {
          date: '2027-01-11',
          title: 'Day 2',
          activities: [{ title: 'Museum', type: 'sightseeing', time: '10:00' }],
        },
      },
      parent
    );

    expect(result).toEqual({ date: '2027-01-11', status: 'success', addedActivities: 1 });
    expect(mocks.insertMany).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          trip: tripId,
          dayNumber: 2,
          title: 'Day 2',
          appliedImportKeys: [expect.stringMatching(/^[a-f0-9]{64}$/)],
        }),
      ],
      { session }
    );
    expect(mocks.rebind).toHaveBeenCalledOnce();
  });

  it('appends to an existing day with revision increment and deduplicates repeated operationId', async () => {
    const operationId = randomUUID();
    const existingId = new mongo.ObjectId();

    mocks.findOne
      .mockReturnValueOnce(leanQuery({ _id: existingId }))
      .mockReturnValueOnce(leanQuery({ _id: existingId, appliedImportKeys: [], activities: [] }));
    mocks.findOneAndUpdate.mockReturnValueOnce({ lean: async () => ({ _id: existingId }) });

    const first = await appendImportDay(
      db,
      {
        tripId,
        operationId,
        startDate: '2027-01-10',
        endDate: '2027-01-14',
        session,
        day: {
          date: '2027-01-10',
          activities: [{ title: 'Arrival', type: 'flight' }],
        },
      },
      parent
    );
    expect(first).toEqual({ date: '2027-01-10', status: 'success', addedActivities: 1 });
    const addedKey = (
      mocks.findOneAndUpdate.mock.calls[0][1] as { $addToSet: { appliedImportKeys: string } }
    ).$addToSet.appliedImportKeys;

    mocks.findOne
      .mockReturnValueOnce(leanQuery({ _id: existingId }))
      .mockReturnValueOnce(
        leanQuery({ _id: existingId, appliedImportKeys: [addedKey], activities: [{}] })
      );

    const repeated = await appendImportDay(
      db,
      {
        tripId,
        operationId,
        startDate: '2027-01-10',
        endDate: '2027-01-14',
        session,
        day: {
          date: '2027-01-10',
          activities: [{ title: 'Arrival', type: 'flight' }],
        },
      },
      parent
    );
    expect(repeated).toEqual({
      date: '2027-01-10',
      status: 'already_imported',
      addedActivities: 0,
    });
    expect(mocks.findOneAndUpdate).toHaveBeenCalledTimes(1);
    expect(mocks.rebind).toHaveBeenCalledTimes(1);
  });

  it('rejects ACTIVITY_LIMIT, DATE_OUTSIDE_TRIP, and MISSING_DAY_TITLE without rebinding photos', async () => {
    const existingId = new mongo.ObjectId();
    mocks.findOne
      .mockReturnValueOnce(leanQuery({ _id: existingId }))
      .mockReturnValueOnce(
        leanQuery({ _id: existingId, appliedImportKeys: [], activities: Array(15).fill({}) })
      );

    const limitResult = await appendImportDay(
      db,
      {
        tripId,
        operationId: randomUUID(),
        startDate: '2027-01-10',
        endDate: '2027-01-14',
        session,
        day: { date: '2027-01-10', activities: [{ title: 'Extra', type: 'other' }] },
      },
      parent
    );
    expect(limitResult).toEqual({
      date: '2027-01-10',
      status: 'failed',
      addedActivities: 0,
      errorCode: 'ACTIVITY_LIMIT',
    });

    const outsideResult = await appendImportDay(
      db,
      {
        tripId,
        operationId: randomUUID(),
        startDate: '2027-01-10',
        endDate: '2027-01-14',
        session,
        day: { date: '2027-01-15', title: 'Late', activities: [{ title: 'A', type: 'other' }] },
      },
      parent
    );
    expect(outsideResult).toEqual({
      date: '2027-01-15',
      status: 'failed',
      addedActivities: 0,
      errorCode: 'DATE_OUTSIDE_TRIP',
    });

    mocks.findOne.mockReturnValueOnce(leanQuery(null));
    const missingTitleResult = await appendImportDay(
      db,
      {
        tripId,
        operationId: randomUUID(),
        startDate: '2027-01-10',
        endDate: '2027-01-14',
        session,
        day: { date: '2027-01-12', title: '   ', activities: [{ title: 'A', type: 'other' }] },
      },
      parent
    );
    expect(missingTitleResult).toEqual({
      date: '2027-01-12',
      status: 'failed',
      addedActivities: 0,
      errorCode: 'MISSING_DAY_TITLE',
    });
    expect(mocks.rebind).not.toHaveBeenCalled();
  });
});
