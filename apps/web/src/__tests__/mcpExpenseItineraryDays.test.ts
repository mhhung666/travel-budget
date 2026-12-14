// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { mongo } from 'mongoose';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { withLedgerV2 } from '@/lib/ledger';
import { withTripWriteInDatabase } from '@/lib/tripWriteTransaction';
import { maintainExpense, readAssistantExpense } from '@/lib/expenseMaintenance';
import { readExpenseSearch } from '@/lib/expenseSearch';
import { computeTripStats } from '@/lib/tripStats';
import { activityDetail, undoActivity } from '@/lib/mcp/activityDetail';
import { decideLedger, ledgerReview } from '@/lib/mcp/ledgerDrafts';
import { callTool } from '@/lib/mcp/tools';
import type { OAuthGrant } from '@/lib/mcp/access';
import type { CreateExpenseInput } from '@/lib/validation';

const mocks = vi.hoisted(() => ({
  db: null as unknown as mongo.Db,
  createExpense: vi.fn(),
}));

vi.mock('@/lib/mongodb', () => ({
  dbConnect: vi.fn(async () => ({ connection: { db: mocks.db } })),
}));

vi.mock('@/lib/expenseCreate', async (orig) => {
  const actual = await orig<typeof import('@/lib/expenseCreate')>();
  return {
    ...actual,
    createExpenseForActor: mocks.createExpense,
  };
});

function cloneDoc<T>(value: T): T {
  if (value === null || typeof value !== 'object') return value;
  if (value instanceof Date) return new Date(value.getTime()) as T;
  if (value instanceof mongo.ObjectId) return new mongo.ObjectId(value.toHexString()) as T;
  if (Array.isArray(value)) return value.map((item) => cloneDoc(item)) as T;
  const copy: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) copy[key] = cloneDoc(entry);
  return copy as T;
}

function getPathValues(doc: unknown, parts: string[]): unknown[] {
  if (parts.length === 0) return [doc];
  if (doc === null || doc === undefined || typeof doc !== 'object') return [];
  if (Array.isArray(doc)) {
    return doc.flatMap((item) => getPathValues(item, parts));
  }
  const [head, ...rest] = parts;
  const next = (doc as Record<string, unknown>)[head];
  if (rest.length === 0) return next === undefined ? [] : [next];
  return getPathValues(next, rest);
}

function getPath(doc: Record<string, unknown>, path: string): unknown {
  const vals = getPathValues(doc, path.split('.'));
  return vals.length <= 1 ? vals[0] : vals;
}

function setPath(doc: Record<string, unknown>, path: string, value: unknown) {
  const parts = path.split('.');
  let cur = doc;
  for (let i = 0; i < parts.length - 1; i++) {
    const key = parts[i];
    if (!cur[key] || typeof cur[key] !== 'object') cur[key] = {};
    cur = cur[key] as Record<string, unknown>;
  }
  cur[parts[parts.length - 1]] = value;
}

function sameValue(a: unknown, b: unknown): boolean {
  if (a instanceof mongo.ObjectId && b instanceof mongo.ObjectId) return a.equals(b);
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
  return a === b;
}

function matches(doc: Record<string, unknown>, filter: Record<string, unknown>): boolean {
  for (const [key, expected] of Object.entries(filter)) {
    if (key === '$or') {
      if (!(expected as Record<string, unknown>[]).some((sub) => matches(doc, sub))) return false;
      continue;
    }
    if (key === '$and') {
      if (!(expected as Record<string, unknown>[]).every((sub) => matches(doc, sub))) return false;
      continue;
    }
    const values = getPathValues(doc, key.split('.'));
    const actual = values.length <= 1 ? values[0] : values;
    if (
      expected &&
      typeof expected === 'object' &&
      !(expected instanceof Date) &&
      !(expected instanceof mongo.ObjectId)
    ) {
      const ops = expected as Record<string, unknown>;
      if ('$elemMatch' in ops) {
        const sub = ops.$elemMatch as Record<string, unknown>;
        const arr = Array.isArray(actual) ? actual : [];
        if (
          !arr.some(
            (item) =>
              item && typeof item === 'object' && matches(item as Record<string, unknown>, sub)
          )
        )
          return false;
        continue;
      }
      if ('$in' in ops) {
        const list = ops.$in as unknown[];
        const flat = values.flatMap((v) => (Array.isArray(v) ? v : [v]));
        if (!flat.some((a) => list.some((b) => sameValue(a, b)))) return false;
        continue;
      }
      if ('$gt' in ops) {
        const rhs = ops.$gt as Date | number;
        const lhs = actual instanceof Date ? actual.getTime() : (actual as number);
        const cmp = rhs instanceof Date ? rhs.getTime() : rhs;
        if (!(lhs > cmp)) return false;
        continue;
      }
      if ('$ne' in ops) {
        const flat = values.flatMap((v) => (Array.isArray(v) ? v : [v]));
        if (flat.some((v) => sameValue(v, ops.$ne))) return false;
        continue;
      }
      if ('$exists' in ops) {
        const exists = values.length > 0;
        if (exists !== ops.$exists) return false;
        continue;
      }
    }
    const flat = values.flatMap((v) => (Array.isArray(v) ? v : [v]));
    if (
      !flat.some((v) => sameValue(v, expected)) &&
      !(values.length === 0 && expected === undefined)
    )
      return false;
  }
  return true;
}

function createMemoryDb() {
  const tables = new Map<string, Record<string, unknown>[]>();
  const rowsOf = (name: string) => {
    let rows = tables.get(name);
    if (!rows) {
      rows = [];
      tables.set(name, rows);
    }
    return rows;
  };
  const session = {
    commitTransaction: async () => {},
    abortTransaction: async () => {},
    withTransaction: async <T>(work: () => Promise<T>) => {
      const snapshot = new Map<string, Record<string, unknown>[]>();
      for (const [k, v] of tables)
        snapshot.set(
          k,
          v.map((doc) => cloneDoc(doc))
        );
      try {
        return await work();
      } catch (err) {
        tables.clear();
        for (const [k, v] of snapshot) tables.set(k, v);
        throw err;
      }
    },
  };

  const makeCollection = (name: string) => ({
    findOne: async (filter: Record<string, unknown> = {}) => {
      const hit = rowsOf(name).find((doc) => matches(doc, filter));
      return hit ? cloneDoc(hit) : null;
    },
    findOneAndUpdate: async (
      filter: Record<string, unknown>,
      update: Record<string, unknown>,
      options?: { upsert?: boolean; returnDocument?: string }
    ) => {
      const rows = rowsOf(name);
      const idx = rows.findIndex((doc) => matches(doc, filter));
      if (idx === -1) {
        if (!options?.upsert) return null;
        const next: Record<string, unknown> = { ...cloneDoc(filter) };
        if (update.$set) Object.assign(next, cloneDoc(update.$set as Record<string, unknown>));
        if (update.$setOnInsert)
          Object.assign(next, cloneDoc(update.$setOnInsert as Record<string, unknown>));
        if (update.$inc) {
          for (const [k, v] of Object.entries(update.$inc as Record<string, number>)) {
            next[k] = ((next[k] as number | undefined) ?? 0) + v;
          }
        }
        rows.push(next);
        return cloneDoc(next);
      }
      const doc = rows[idx];
      if (update.$set) {
        for (const [k, v] of Object.entries(update.$set as Record<string, unknown>))
          setPath(doc, k, cloneDoc(v));
      }
      if (update.$inc) {
        for (const [k, v] of Object.entries(update.$inc as Record<string, number>))
          setPath(doc, k, ((getPath(doc, k) as number | undefined) ?? 0) + v);
      }
      return cloneDoc(doc);
    },
    find: (filter: Record<string, unknown> = {}) => {
      let result = rowsOf(name)
        .filter((doc) => matches(doc, filter))
        .map((doc) => cloneDoc(doc));
      const cursor = {
        sort: (spec: Record<string, number>) => {
          const entries = Object.entries(spec);
          result = [...result].sort((a, b) => {
            for (const [field, dir] of entries) {
              const av = getPath(a, field);
              const bv = getPath(b, field);
              const an =
                av instanceof Date
                  ? av.getTime()
                  : av instanceof mongo.ObjectId
                    ? av.toHexString()
                    : ((av as number | string) ?? '');
              const bn =
                bv instanceof Date
                  ? bv.getTime()
                  : bv instanceof mongo.ObjectId
                    ? bv.toHexString()
                    : ((bv as number | string) ?? '');
              if (an < bn) return -dir;
              if (an > bn) return dir;
            }
            return 0;
          });
          return cursor;
        },
        limit: (n: number) => {
          result = result.slice(0, n);
          return cursor;
        },
        toArray: async () => result,
      };
      return cursor;
    },
    countDocuments: async (filter: Record<string, unknown> = {}) =>
      rowsOf(name).filter((doc) => matches(doc, filter)).length,
    insertOne: async (doc: Record<string, unknown>) => {
      const rows = rowsOf(name);
      const copy = cloneDoc(doc);
      if (copy._id === undefined) copy._id = new mongo.ObjectId();
      if (rows.some((r) => sameValue(r._id, copy._id))) {
        const err = new Error('E11000 duplicate key') as Error & { code: number };
        err.code = 11000;
        throw err;
      }
      rows.push(copy);
      return { insertedId: copy._id };
    },
    updateOne: async (filter: Record<string, unknown>, update: Record<string, unknown>) => {
      const doc = rowsOf(name).find((d) => matches(d, filter));
      if (!doc) return { matchedCount: 0, modifiedCount: 0 };
      if (update.$set) {
        for (const [k, v] of Object.entries(update.$set as Record<string, unknown>))
          setPath(doc, k, cloneDoc(v));
      }
      if (update.$inc) {
        for (const [k, v] of Object.entries(update.$inc as Record<string, number>))
          setPath(doc, k, ((getPath(doc, k) as number | undefined) ?? 0) + v);
      }
      return { matchedCount: 1, modifiedCount: 1 };
    },
    deleteOne: async (filter: Record<string, unknown>) => {
      const rows = rowsOf(name);
      const idx = rows.findIndex((d) => matches(d, filter));
      if (idx === -1) return { deletedCount: 0 };
      rows.splice(idx, 1);
      return { deletedCount: 1 };
    },
    deleteMany: async (filter: Record<string, unknown>) => {
      const rows = rowsOf(name);
      const kept = rows.filter((d) => !matches(d, filter));
      const deletedCount = rows.length - kept.length;
      tables.set(name, kept);
      return { deletedCount };
    },
  });

  const db = {
    client: { withSession: async <T>(fn: (s: typeof session) => Promise<T>) => fn(session) },
    collection: (name: string) => makeCollection(name),
    _tables: tables,
  } as unknown as mongo.Db & { _tables: Map<string, Record<string, unknown>[]> };

  return { db, session };
}

describe('P19 expense itinerary-day linking across MCP reads, writes, drafts, undo, and stats', () => {
  const secret = 'test-secret-012345678901234567890123456789';
  const actorObj = new mongo.ObjectId();
  const member2Obj = new mongo.ObjectId();
  const member3Obj = new mongo.ObjectId();
  const tripObj = new mongo.ObjectId();
  const otherTripObj = new mongo.ObjectId();
  const day1Obj = new mongo.ObjectId();
  const day2Obj = new mongo.ObjectId();
  const day3Obj = new mongo.ObjectId();
  const otherTripDayObj = new mongo.ObjectId();
  const deletedDayObj = new mongo.ObjectId();
  const expense1Obj = new mongo.ObjectId();
  const expense2Obj = new mongo.ObjectId();

  const actorId = actorObj.toString();
  const member2Id = member2Obj.toString();
  const member3Id = member3Obj.toString();
  const tripId = tripObj.toString();
  const day1Id = day1Obj.toString();
  const day2Id = day2Obj.toString();
  const day3Id = day3Obj.toString();
  const otherTripDayId = otherTripDayObj.toString();
  const deletedDayId = deletedDayObj.toString();
  const expense1Id = expense1Obj.toString();
  const expense2Id = expense2Obj.toString();

  let db: mongo.Db & { _tables: Map<string, Record<string, unknown>[]> };
  let grant: OAuthGrant;
  const origSecret = process.env.JWT_SECRET;
  const origMongo = process.env.MONGODB_URI;
  const origAppUrl = process.env.APP_URL;
  const origClients = process.env.MCP_OAUTH_CLIENTS;

  beforeEach(async () => {
    process.env.JWT_SECRET = secret;
    process.env.MONGODB_URI = 'mongodb://localhost/test';
    process.env.APP_URL = 'https://trip.example.com';
    process.env.MCP_OAUTH_CLIENTS = JSON.stringify([
      { id: 'client_p19', name: 'Muse', redirectUris: ['https://muse.example.com/cb'] },
    ]);
    const mem = createMemoryDb();
    db = mem.db;
    mocks.db = db;
    mocks.createExpense.mockReset();

    const grantId = 'g_' + 'a'.repeat(43);
    const clientId = 'client_p19';
    const scopes = [
      'members:read',
      'itinerary:read',
      'expenses:read',
      'expenses:draft',
      'expenses:edit',
      'expenses:write',
    ] as const;

    grant = {
      actorId,
      clientId,
      grantId,
      trips: [{ tripId, scopes: [...scopes] }],
    };

    await db.collection<{ _id: string } & Record<string, unknown>>('mcpoauthgrants').insertOne({
      _id: grantId,
      actorId,
      clientId,
      clientName: 'Muse',
      redirectUri: 'https://muse.example.com/cb',
      resource: 'https://trip.example.com/api/mcp',
      scope: ['trips:read', ...scopes].join(' '),
      generation: 1,
      authVersion: 1,
      revokedAt: null,
      trips: [{ tripId, scopes: [...scopes] }],
      expiresAt: new Date(Date.now() + 86400000),
    });
    await db.collection('users').insertOne({
      _id: actorObj,
      displayName: 'Alice',
      isVirtual: false,
      authVersion: 1,
    });
    await db
      .collection('users')
      .insertOne({ _id: member2Obj, displayName: 'Bob', isVirtual: false });
    await db
      .collection('users')
      .insertOne({ _id: member3Obj, displayName: 'Carol', isVirtual: true });
    await db.collection('trips').insertOne({
      _id: tripObj,
      name: 'Yangshuo',
      baseCurrency: 'TWD',
      startDate: new Date('2026-07-01T00:00:00.000Z'),
      endDate: new Date('2026-07-03T00:00:00.000Z'),
      members: [
        { user: actorObj, role: 'admin', joinedAt: new Date('2026-01-01') },
        { user: member2Obj, role: 'member', joinedAt: new Date('2026-01-02') },
        { user: member3Obj, role: 'member', joinedAt: new Date('2026-01-03') },
      ],
    });
    await db.collection('trips').insertOne({
      _id: otherTripObj,
      name: 'Other Trip',
      baseCurrency: 'TWD',
      members: [{ user: actorObj, role: 'admin', joinedAt: new Date('2026-01-01') }],
    });
    await db.collection('itinerarydays').insertOne({
      _id: day1Obj,
      trip: tripObj,
      dayNumber: 1,
      title: '抵達陽朔',
    });
    await db.collection('itinerarydays').insertOne({
      _id: day2Obj,
      trip: tripObj,
      dayNumber: 2,
      title: '遇龍河漂流',
    });
    await db.collection('itinerarydays').insertOne({
      _id: day3Obj,
      trip: tripObj,
      dayNumber: 3,
      title: '返程',
    });
    await db.collection('itinerarydays').insertOne({
      _id: otherTripDayObj,
      trip: otherTripObj,
      dayNumber: 1,
      title: '別團第一天',
    });
    await db.collection('expenses').insertOne({
      _id: expense1Obj,
      trip: tripObj,
      payer: actorObj,
      amount: 1000,
      originalAmount: 1000,
      currency: 'TWD',
      exchangeRate: 1,
      baseCurrency: 'TWD',
      description: 'Hotel 3 Nights',
      category: 'accommodation',
      date: new Date('2026-07-01T00:00:00.000Z'),
      createdAt: new Date('2026-07-01T10:00:00.000Z'),
      splits: [
        { user: actorObj, shareAmount: 333.34 },
        { user: member2Obj, shareAmount: 333.33 },
        { user: member3Obj, shareAmount: 333.33 },
      ],
      itineraryDays: [day1Obj, day2Obj, day3Obj],
      attachments: [{ key: 'PRIVATE_KEY' }],
      tags: ['PRIVATE_TAG'],
    });
    await db.collection('expenses').insertOne({
      _id: expense2Obj,
      trip: tripObj,
      payer: member2Obj,
      amount: 300,
      originalAmount: 300,
      currency: 'TWD',
      exchangeRate: 1,
      baseCurrency: 'TWD',
      description: 'Day 2 Lunch',
      category: 'food',
      date: new Date('2026-07-02T00:00:00.000Z'),
      createdAt: new Date('2026-07-02T12:00:00.000Z'),
      splits: [
        { user: actorObj, shareAmount: 100 },
        { user: member2Obj, shareAmount: 100 },
        { user: member3Obj, shareAmount: 100 },
      ],
      itineraryDays: [day2Obj],
    });
  });

  afterEach(() => {
    process.env.JWT_SECRET = origSecret;
    process.env.MONGODB_URI = origMongo;
    process.env.APP_URL = origAppUrl;
    process.env.MCP_OAUTH_CLIENTS = origClients;
  });

  const isToolError = (res: Awaited<ReturnType<typeof callTool>>) =>
    !!res && 'isError' in res && res.isError === true;

  it('returns itineraryDayIds in list_expenses & get_expense, filters by itineraryDayId, and rejects cross-trip/deleted day filters', async () => {
    const all = await callTool(grant, 'list_expenses', { tripId });
    expect(isToolError(all)).toBe(false);
    const allData = all?.structuredContent as unknown as {
      count: number;
      total: number;
      items: { id: string; itineraryDayIds: string[] }[];
    };
    expect(allData.count).toBe(2);
    expect(allData.total).toBe(1300);
    expect(allData.items.find((i) => i.id === expense1Id)?.itineraryDayIds).toEqual([
      day1Id,
      day2Id,
      day3Id,
    ]);
    expect(allData.items.find((i) => i.id === expense2Id)?.itineraryDayIds).toEqual([day2Id]);

    const day2Only = await callTool(grant, 'list_expenses', { tripId, itineraryDayId: day2Id });
    expect(isToolError(day2Only)).toBe(false);
    const day2Data = day2Only?.structuredContent as unknown as {
      count: number;
      total: number;
      items: { id: string }[];
    };
    expect(day2Data.count).toBe(2);
    expect(day2Data.total).toBe(1300);

    const day1Only = await callTool(grant, 'list_expenses', { tripId, itineraryDayId: day1Id });
    const day1Data = day1Only?.structuredContent as unknown as {
      count: number;
      total: number;
      items: { id: string; itineraryDayIds: string[] }[];
    };
    expect(day1Data.count).toBe(1);
    expect(day1Data.total).toBe(1000);
    expect(day1Data.items[0].id).toBe(expense1Id);

    const crossTrip = await callTool(grant, 'list_expenses', {
      tripId,
      itineraryDayId: otherTripDayId,
    });
    expect(isToolError(crossTrip)).toBe(true);
    expect(crossTrip?.structuredContent).toMatchObject({ error: 'ITINERARY_DAY_NOT_FOUND' });

    const deleted = await callTool(grant, 'list_expenses', {
      tripId,
      itineraryDayId: deletedDayId,
    });
    expect(isToolError(deleted)).toBe(true);
    expect(deleted?.structuredContent).toMatchObject({ error: 'ITINERARY_DAY_NOT_FOUND' });

    const detail = await callTool(grant, 'get_expense', { tripId, expenseId: expense1Id });
    expect(isToolError(detail)).toBe(false);
    expect(detail?.structuredContent).toMatchObject({
      expense: { id: expense1Id, itineraryDayIds: [day1Id, day2Id, day3Id] },
    });
    expect(JSON.stringify(detail?.structuredContent)).not.toMatch(/PRIVATE_KEY|PRIVATE_TAG/);
  });

  it('supports itineraryDayIds in propose_expense, Web review, create_expense, and batch expenses, rejecting cross-trip/deleted/duplicate IDs', async () => {
    const membersRes = await callTool(grant, 'list_members', { tripId });
    expect(isToolError(membersRes)).toBe(false);
    const rosterRevision = (membersRes?.structuredContent as { revision: string }).revision;

    const baseExpense = {
      tripId,
      baseCurrency: 'TWD',
      expectedRevision: rosterRevision,
      payerId: actorId,
      description: 'Bamboo Raft',
      category: 'entertainment' as const,
      date: '2026-07-02',
      amount: 600,
      currency: 'TWD',
      exchangeRate: 1,
      memberIds: [actorId, member2Id, member3Id],
      split: { mode: 'equal' as const },
    };

    // Reject cross-trip day
    const badCross = await callTool(grant, 'propose_expense', {
      ...baseExpense,
      requestId: randomUUID(),
      itineraryDayIds: [day1Id, otherTripDayId],
    });
    expect(isToolError(badCross)).toBe(true);
    expect(badCross?.structuredContent).toMatchObject({ error: 'ITINERARY_DAY_NOT_FOUND' });

    // Reject deleted day
    const badDeleted = await callTool(grant, 'create_expense', {
      ...baseExpense,
      requestId: randomUUID(),
      itineraryDayIds: [deletedDayId],
    });
    expect(isToolError(badDeleted)).toBe(true);
    expect(badDeleted?.structuredContent).toMatchObject({ error: 'ITINERARY_DAY_NOT_FOUND' });

    // Reject duplicate day IDs
    const badDup = await callTool(grant, 'propose_expense', {
      ...baseExpense,
      requestId: randomUUID(),
      itineraryDayIds: [day1Id, day1Id],
    });
    expect(isToolError(badDup)).toBe(true);
    expect(badDup?.structuredContent).toMatchObject({ error: 'INVALID_ARGUMENTS' });

    // Valid draft -> Web review -> commit forwards itinerary_day_ids & records audit
    const capturedInputs: CreateExpenseInput[] = [];
    mocks.createExpense.mockImplementation(
      async (
        cmd: { input: CreateExpenseInput },
        _after: unknown,
        onReceipt?: (s: mongo.ClientSession, committed: boolean) => Promise<void>
      ) => {
        capturedInputs.push(cmd.input);
        await withTripWriteInDatabase(db, tripId, actorId, async (s) => {
          await onReceipt?.(s, true);
        });
        return { replayed: false, data: { id: new mongo.ObjectId().toString() } };
      }
    );

    const draftRes = await callTool(grant, 'propose_expense', {
      ...baseExpense,
      requestId: randomUUID(),
      itineraryDayIds: [day1Id, day2Id],
    });
    expect(isToolError(draftRes)).toBe(false);
    const draftData = draftRes?.structuredContent as unknown as {
      draftId: string;
      preview: { itineraryDayIds: string[] };
    };
    expect(draftData.preview.itineraryDayIds).toEqual([day1Id, day2Id]);

    const review = await ledgerReview(db, actorId, draftData.draftId);
    expect(review?.itineraryDays).toEqual([
      { id: day1Id, dayNumber: 1, title: '抵達陽朔' },
      { id: day2Id, dayNumber: 2, title: '遇龍河漂流' },
    ]);

    const form = new FormData();
    form.set('decision', 'apply');
    // Even if the submitted form omits the IDs, the draft's links are authoritative.
    form.set(
      'proposal',
      JSON.stringify({
        payerId: actorId,
        description: 'Bamboo Raft Edited',
        category: 'entertainment',
        date: '2026-07-02',
        amount: 600,
        currency: 'TWD',
        exchangeRate: 1,
        memberIds: [actorId, member2Id, member3Id],
        split: { mode: 'equal' },
      })
    );
    const decided = await decideLedger(
      db,
      { actorId, tripId, id: draftData.draftId, operationId: review!.operationId },
      form,
      vi.fn()
    );
    expect(decided).toBe('applied');
    expect(capturedInputs[0].itinerary_day_ids).toEqual([day1Id, day2Id]);

    const detail = await activityDetail(db, actorId, { source: 'ledger', id: draftData.draftId });
    expect(detail?.changes).toContainEqual({
      field: 'itineraryDays',
      before: null,
      after: 'Day 1 · 抵達陽朔, Day 2 · 遇龍河漂流',
    });

    // Batch create_expenses: 1 valid item with itineraryDayIds + 1 invalid cross-trip day
    const batchRes = await callTool(
      grant,
      'create_expenses',
      {
        tripId,
        baseCurrency: 'TWD',
        expectedRevision: rosterRevision,
        expenses: [
          {
            requestId: randomUUID(),
            payerId: actorId,
            description: 'Dinner',
            category: 'food',
            date: '2026-07-02',
            amount: 300,
            currency: 'TWD',
            exchangeRate: 1,
            memberIds: [actorId, member2Id],
            split: { mode: 'equal' },
            itineraryDayIds: [day2Id],
          },
          {
            requestId: randomUUID(),
            payerId: actorId,
            description: 'Bad Day',
            category: 'food',
            date: '2026-07-02',
            amount: 100,
            currency: 'TWD',
            exchangeRate: 1,
            memberIds: [actorId],
            split: { mode: 'equal' },
            itineraryDayIds: [otherTripDayId],
          },
        ],
      },
      vi.fn()
    );
    expect(isToolError(batchRes)).toBe(false);
    const batchData = batchRes?.structuredContent as unknown as {
      status: string;
      results: { status: string; error?: string }[];
    };
    expect(batchData.status).toBe('partial');
    expect(batchData.results[0].status).toBe('applied');
    expect(batchData.results[1]).toMatchObject({
      status: 'failed',
      error: 'ITINERARY_DAY_NOT_FOUND',
    });
    expect(capturedInputs[1].itinerary_day_ids).toEqual([day2Id]);
  });

  it('preserves links when omitted, replaces links, unlinks with [], supports Web review & P18 undo, and rejects deleted days', async () => {
    const read1 = async () =>
      (await withLedgerV2(() => readAssistantExpense(db, actorId, tripId, expense1Id, secret)))!;

    // 1. Basic update omitting itineraryDayIds preserves [day1, day2, day3]
    const initial = await read1();
    const keepRes = await callTool(
      grant,
      'update_expense',
      {
        tripId,
        expenseId: expense1Id,
        requestId: randomUUID(),
        baseCurrency: 'TWD',
        expectedRevision: initial.revision,
        changes: { mode: 'basic', description: 'Hotel 3 Nights Renamed' },
      },
      vi.fn()
    );
    expect(keepRes?.structuredContent).toMatchObject({ status: 'applied' });
    const afterKeep = await read1();
    expect(afterKeep.expense.description).toBe('Hotel 3 Nights Renamed');
    expect(afterKeep.expense.itineraryDayIds).toEqual([day1Id, day2Id, day3Id]);
    expect(afterKeep.expense.splits.map((s) => s.shareAmount)).toEqual([333.34, 333.33, 333.33]);

    // 2. Basic day-only draft -> Web review with proposal '{}' -> replaces with [day1, day2] -> P18 undo restores [day1, day2, day3]
    const relinkDraft = await callTool(grant, 'propose_expense_update', {
      tripId,
      expenseId: expense1Id,
      requestId: randomUUID(),
      baseCurrency: 'TWD',
      expectedRevision: afterKeep.revision,
      changes: { mode: 'basic', itineraryDayIds: [day1Id, day2Id] },
    });
    expect(isToolError(relinkDraft)).toBe(false);
    const relinkId = (relinkDraft?.structuredContent as unknown as { draftId: string }).draftId;
    const relinkReview = await ledgerReview(db, actorId, relinkId);
    expect(relinkReview?.beforeItineraryDays.map((d) => d.id)).toEqual([day1Id, day2Id, day3Id]);
    expect(relinkReview?.itineraryDays.map((d) => d.id)).toEqual([day1Id, day2Id]);

    const basicForm = new FormData();
    basicForm.set('decision', 'apply');
    basicForm.set('proposal', '{}');
    expect(
      await decideLedger(
        db,
        { actorId, tripId, id: relinkId, operationId: relinkReview!.operationId },
        basicForm,
        vi.fn()
      )
    ).toBe('applied');

    const afterRelink = await read1();
    expect(afterRelink.expense.itineraryDayIds).toEqual([day1Id, day2Id]);
    expect(afterRelink.expense.splits.map((s) => s.shareAmount)).toEqual([333.34, 333.33, 333.33]);

    const relinkActivity = await activityDetail(db, actorId, { source: 'ledger', id: relinkId });
    expect(relinkActivity?.canUndo).toBe(true);
    expect(relinkActivity?.changes).toEqual([
      {
        field: 'itineraryDays',
        before: 'Day 1 · 抵達陽朔, Day 2 · 遇龍河漂流, Day 3 · 返程',
        after: 'Day 1 · 抵達陽朔, Day 2 · 遇龍河漂流',
      },
    ]);

    await undoActivity(db, actorId, { source: 'ledger', id: relinkId });
    const afterUndoRelink = await read1();
    expect(afterUndoRelink.expense.itineraryDayIds).toEqual([day1Id, day2Id, day3Id]);

    // 3. Direct basic unlink with [] -> clears links -> P18 undo fails with VALIDATION_ERROR if a previously linked day is deleted
    const unlinkRes = await callTool(
      grant,
      'update_expense',
      {
        tripId,
        expenseId: expense1Id,
        requestId: randomUUID(),
        baseCurrency: 'TWD',
        expectedRevision: afterUndoRelink.revision,
        changes: { mode: 'basic', itineraryDayIds: [] },
      },
      vi.fn()
    );
    expect(unlinkRes?.structuredContent).toMatchObject({ status: 'applied' });
    const afterUnlink = await read1();
    expect(afterUnlink.expense.itineraryDayIds).toEqual([]);

    // Find the direct draft ID for unlink
    const unlinkDraftRow = (
      await db
        .collection('mcpledgerdrafts')
        .find({ direct: true, status: 'applied' })
        .sort({ decidedAt: -1 })
        .toArray()
    )[0];
    expect(unlinkDraftRow).toBeTruthy();

    // Delete day3 so undo of unlinking [day1, day2, day3] must reject
    await db.collection('itinerarydays').deleteOne({ _id: day3Obj });
    await expect(
      undoActivity(db, actorId, { source: 'ledger', id: String(unlinkDraftRow._id) })
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect((await read1()).expense.itineraryDayIds).toEqual([]);

    // 4. Split update with itineraryDayIds replaces both splits & days; omitting itineraryDayIds preserves days
    const afterSplit = await callTool(
      grant,
      'update_expense',
      {
        tripId,
        expenseId: expense1Id,
        requestId: randomUUID(),
        baseCurrency: 'TWD',
        expectedRevision: afterUnlink.revision,
        changes: {
          mode: 'split',
          payerId: member2Id,
          description: 'Hotel 2 Nights',
          category: 'accommodation',
          date: '2026-07-01',
          amount: 800,
          currency: 'TWD',
          exchangeRate: 1,
          memberIds: [actorId, member2Id],
          split: { mode: 'equal' },
          itineraryDayIds: [day1Id, day2Id],
        },
      },
      vi.fn()
    );
    expect(afterSplit?.structuredContent).toMatchObject({ status: 'applied' });
    const postSplit = await read1();
    expect(postSplit.expense.amount).toBe(800);
    expect(postSplit.expense.itineraryDayIds).toEqual([day1Id, day2Id]);

    // Split update omitting itineraryDayIds preserves [day1, day2]
    const splitKeepDays = await callTool(
      grant,
      'update_expense',
      {
        tripId,
        expenseId: expense1Id,
        requestId: randomUUID(),
        baseCurrency: 'TWD',
        expectedRevision: postSplit.revision,
        changes: {
          mode: 'split',
          payerId: actorId,
          description: 'Hotel 2 Nights Kept Days',
          category: 'accommodation',
          date: '2026-07-01',
          amount: 800,
          currency: 'TWD',
          exchangeRate: 1,
          memberIds: [actorId, member2Id],
          split: { mode: 'equal' },
        },
      },
      vi.fn()
    );
    expect(splitKeepDays?.structuredContent).toMatchObject({ status: 'applied' });
    const postSplitKeep = await read1();
    expect(postSplitKeep.expense.itineraryDayIds).toEqual([day1Id, day2Id]);

    // 5. Transaction-level guard in maintainExpense rejects cross-trip / deleted days
    await expect(
      withLedgerV2(() =>
        maintainExpense(
          db,
          actorId,
          tripId,
          expense1Id,
          'expense.update',
          {
            client_request_id: randomUUID(),
            expected_revision: postSplitKeep.revision,
            base_currency: 'TWD',
            mode: 'basic',
            changes: {},
          },
          secret,
          vi.fn(),
          undefined,
          { itineraryDayIds: [otherTripDayId] }
        )
      )
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('rejects an unreviewed unlink in a split form and keeps the original draft usable', async () => {
    const read = () =>
      withLedgerV2(() => readAssistantExpense(db, actorId, tripId, expense1Id, secret));
    const initial = await read();
    const split = {
      payerId: actorId,
      description: 'Updated hotel',
      category: 'accommodation',
      date: '2026-07-01',
      amount: 1000,
      currency: 'TWD',
      exchangeRate: 1,
      memberIds: [actorId, member2Id, member3Id],
      split: { mode: 'equal' },
    };
    const result = await callTool(grant, 'propose_expense_update', {
      tripId,
      expenseId: expense1Id,
      requestId: randomUUID(),
      baseCurrency: 'TWD',
      expectedRevision: initial!.revision,
      changes: { mode: 'split', ...split },
    });
    const id = (result?.structuredContent as { draftId: string }).draftId;
    const review = await ledgerReview(db, actorId, id);
    const identity = { actorId, tripId, id, operationId: review!.operationId };
    const form = new FormData();
    form.set('decision', 'apply');
    form.set('proposal', JSON.stringify({ ...split, itineraryDayIds: [] }));
    expect(await decideLedger(db, identity, form, vi.fn())).toBe('invalid');
    expect((await read())!.revision).toBe(initial!.revision);
    form.set('proposal', JSON.stringify(split));
    expect(await decideLedger(db, identity, form, vi.fn())).toBe('applied');
    expect((await read())!.expense).toMatchObject({
      description: split.description,
      itineraryDayIds: [day1Id, day2Id, day3Id],
    });
  });

  it('shows and undoes a day reorder because the first day receives the rounding remainder', async () => {
    const read = () =>
      withLedgerV2(() => readAssistantExpense(db, actorId, tripId, expense1Id, secret));
    const initial = await read();
    const reordered = [day3Id, day2Id, day1Id];
    const result = await callTool(grant, 'propose_expense_update', {
      tripId,
      expenseId: expense1Id,
      requestId: randomUUID(),
      baseCurrency: 'TWD',
      expectedRevision: initial!.revision,
      changes: { mode: 'basic', itineraryDayIds: reordered },
    });
    const id = (result?.structuredContent as { draftId: string }).draftId;
    const review = await ledgerReview(db, actorId, id);
    expect(review?.beforeItineraryDays.map((d) => d.id)).toEqual(initial!.expense.itineraryDayIds);
    expect(review?.itineraryDays.map((d) => d.id)).toEqual(reordered);
    const form = new FormData();
    form.set('decision', 'apply');
    form.set('proposal', '{}');
    const identity = { actorId, tripId, id, operationId: review!.operationId };
    expect(await decideLedger(db, identity, form, vi.fn())).toBe('applied');
    expect((await read())!.expense.itineraryDayIds).toEqual(reordered);
    const target = { source: 'ledger' as const, id };
    expect(await activityDetail(db, actorId, target)).toMatchObject({
      canUndo: true,
      changes: [
        {
          field: 'itineraryDays',
          before: 'Day 1 · 抵達陽朔, Day 2 · 遇龍河漂流, Day 3 · 返程',
          after: 'Day 3 · 返程, Day 2 · 遇龍河漂流, Day 1 · 抵達陽朔',
        },
      ],
    });
    await undoActivity(db, actorId, target);
    expect((await read())!.expense).toEqual(initial!.expense);
  });

  it('never double-counts multi-day linked expenses in trip stats, daily spend, search totals, or splits', async () => {
    const search = await withLedgerV2(() =>
      readExpenseSearch(db, actorId, tripId, { keyword: '' }, { includeItineraryDayIds: true })
    );
    // 1000 (linked to 3 days) + 300 (linked to 1 day) = 1300, NOT 3300
    expect(search.summary.count).toBe(2);
    expect(search.summary.total).toBe(1300);
    // Alice's share: 333.34 + 100 = 433.34
    expect(search.summary.mySpent).toBe(433.34);

    const stats = computeTripStats(
      [
        {
          id: expense1Id,
          category: 'accommodation',
          date: '2026-07-01',
          description: 'Hotel 3 Nights',
          amount: 1000,
          payerId: actorId,
          payerName: 'Alice',
          splits: [
            { userId: actorId, shareAmount: 333.34 },
            { userId: member2Id, shareAmount: 333.33 },
            { userId: member3Id, shareAmount: 333.33 },
          ],
          itineraryDayIds: [day1Id, day2Id, day3Id],
        },
        {
          id: expense2Id,
          category: 'food',
          date: '2026-07-02',
          description: 'Day 2 Lunch',
          amount: 300,
          payerId: member2Id,
          payerName: 'Bob',
          splits: [
            { userId: actorId, shareAmount: 100 },
            { userId: member2Id, shareAmount: 100 },
            { userId: member3Id, shareAmount: 100 },
          ],
          itineraryDayIds: [day2Id],
        },
      ],
      [
        { userId: actorId, name: 'Alice' },
        { userId: member2Id, name: 'Bob' },
        { userId: member3Id, name: 'Carol' },
      ],
      { startDate: '2026-07-01', endDate: '2026-07-03' },
      [
        { id: day1Id, dayNumber: 1, title: '抵達陽朔' },
        { id: day2Id, dayNumber: 2, title: '遇龍河漂流' },
        { id: day3Id, dayNumber: 3, title: '返程' },
      ]
    );

    expect(stats.totalAmount).toBe(1300);
    expect(stats.totalExpenses).toBe(2);
    // Daily spend allocates 1000 across 3 days (333.34, 333.33, 333.33) + 300 on Day 2 = 1300 total
    const dailyTotal = stats.dailySpend.reduce((sum, d) => sum + d.total, 0);
    expect(Math.round(dailyTotal * 100) / 100).toBe(1300);
    expect(stats.dailySpend.map((d) => ({ day: d.dayNumber, total: d.total }))).toEqual([
      { day: 1, total: 333.34 },
      { day: 2, total: 633.33 },
      { day: 3, total: 333.33 },
    ]);
    // Member shares remain exact and unaffected by multi-day linking
    expect(stats.memberSpends.map((m) => ({ name: m.name, share: m.share }))).toEqual([
      { name: 'Alice', share: 433.34 },
      { name: 'Bob', share: 433.33 },
      { name: 'Carol', share: 433.33 },
    ]);
  });
});
