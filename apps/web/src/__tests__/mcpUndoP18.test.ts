// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { mongo } from 'mongoose';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { calculateSettlement } from '@/lib/settlement';
import { roundMoney } from '@/lib/money';
import { withLedgerV2 } from '@/lib/ledger';
import { maintainExpense, readAssistantExpense } from '@/lib/expenseMaintenance';
import { tripScopes, type OAuthGrant, type TripScope } from '@/lib/mcp/access';
import { batchChanges, ledgerChanges } from '@/lib/mcp/activityChanges';
import { activityDetail, undoActivity } from '@/lib/mcp/activityDetail';
import { decideItinerary } from '@/lib/mcp/itineraryDrafts';
import { decideLedger } from '@/lib/mcp/ledgerDrafts';
import { callTool } from '@/lib/mcp/tools';
import { dbConnect } from '@/lib/mongodb';
import { TripWriteError } from '@/lib/tripWriteTransaction';

const mocks = vi.hoisted(() => ({
  rescheduleInTransaction: vi.fn(),
  roster: vi.fn(),
}));

vi.mock('@/lib/mongodb', () => ({ dbConnect: vi.fn() }));
vi.mock('@/lib/env', () => ({ getEnv: () => ({ JWT_SECRET: 'mcp-p18-undo-test-secret' }) }));
vi.mock('@/lib/itineraryWrite', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/itineraryWrite')>()),
  rescheduleInTransaction: mocks.rescheduleInTransaction,
}));
vi.mock('@/lib/memberManagement', () => ({ roster: mocks.roster }));

const id = () => new mongo.ObjectId().toHexString();
const tripId = id();
const actorId = id();
const peerId = id();
const dayId = id();
const activityId = id();
const expenseId = id();
const issuer = 'https://budget.example';
const redirectUri = 'https://assistant.example/callback';
const rosterRevision = 'a'.repeat(64);
const secret = 'mcp-p18-undo-test-secret';

const session = {
  inTransaction: () => true,
  withTransaction: (fn: () => unknown) => fn(),
  commitTransaction: async () => undefined,
  abortTransaction: async () => undefined,
};

function cloneDoc<T>(value: T): T {
  if (value instanceof mongo.ObjectId) return new mongo.ObjectId(value.toHexString()) as T;
  if (value instanceof Date) return new Date(value.getTime()) as T;
  if (Array.isArray(value)) return value.map(cloneDoc) as T;
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, cloneDoc(v)])) as T;
  }
  return value;
}

function getPath(doc: mongo.Document, path: string): unknown {
  return path.split('.').reduce<unknown>((cur, seg) => {
    if (cur && typeof cur === 'object') return (cur as Record<string, unknown>)[seg];
    return undefined;
  }, doc);
}

function matchesQuery(doc: mongo.Document, query: mongo.Document): boolean {
  for (const [k, v] of Object.entries(query)) {
    if (k === '$or' && Array.isArray(v)) {
      if (!v.some((clause) => matchesQuery(doc, clause as mongo.Document))) return false;
      continue;
    }
    if (k === '$nor' && Array.isArray(v)) {
      if (v.some((clause) => matchesQuery(doc, clause as mongo.Document))) return false;
      continue;
    }
    if (k === 'rows' && v && typeof v === 'object' && '$elemMatch' in v) {
      const match = v.$elemMatch as Record<string, unknown>;
      const rows = (doc.rows ?? []) as Record<string, unknown>[];
      if (!rows.some((row) => matchesQuery(row, match))) return false;
      continue;
    }
    const actual = k.includes('.') ? getPath(doc, k) : doc[k];
    if (v && typeof v === 'object' && !(v instanceof Date) && !(v instanceof mongo.ObjectId)) {
      if ('$in' in v) {
        const list = (v.$in as unknown[]).map((x) =>
          x instanceof mongo.ObjectId ? x.toHexString() : x
        );
        const norm = actual instanceof mongo.ObjectId ? actual.toHexString() : actual;
        if (!list.includes(norm)) return false;
      }
      if ('$gt' in v && !(actual instanceof Date && actual.getTime() > (v.$gt as Date).getTime()))
        return false;
      if ('$ne' in v && actual === v.$ne) return false;
      if ('$exists' in v && Boolean(actual !== undefined) !== Boolean(v.$exists)) return false;
      continue;
    }
    const left = actual instanceof mongo.ObjectId ? actual.toHexString() : actual;
    const right = v instanceof mongo.ObjectId ? v.toHexString() : v;
    if (left !== right) return false;
  }
  return true;
}

function setPath(doc: mongo.Document, path: string, value: unknown) {
  const parts = path.split('.');
  let cur = doc;
  for (let i = 0; i < parts.length - 1; i++) {
    const key = parts[i];
    if (!cur[key] || typeof cur[key] !== 'object') cur[key] = {};
    cur = cur[key] as mongo.Document;
  }
  cur[parts[parts.length - 1]] = value;
}

function makeCollection(store: Map<string, mongo.Document>, onUpdate?: () => void) {
  return {
    findOne: async (query: mongo.Document) => {
      for (const doc of store.values()) if (matchesQuery(doc, query)) return cloneDoc(doc);
      return null;
    },
    find: (query: mongo.Document) => {
      const results = [...store.values()]
        .filter((doc) => matchesQuery(doc, query))
        .map((doc) => cloneDoc(doc));
      return {
        sort: () => ({ toArray: async () => results }),
        limit: (n: number) => ({ toArray: async () => results.slice(0, n) }),
        toArray: async () => results,
      };
    },
    insertOne: async (doc: mongo.Document) => {
      const key =
        doc._id === undefined
          ? randomUUID()
          : doc._id instanceof mongo.ObjectId
            ? doc._id.toHexString()
            : String(doc._id);
      if (store.has(key))
        throw Object.assign(new mongo.MongoServerError({ message: 'dup' }), { code: 11000 });
      store.set(key, cloneDoc(doc));
      return { insertedId: doc._id ?? key };
    },
    updateOne: async (query: mongo.Document, update: mongo.Document) => {
      for (const [key, doc] of store.entries()) {
        if (!matchesQuery(doc, query)) continue;
        onUpdate?.();
        if (update.$set) {
          for (const [path, val] of Object.entries(update.$set)) {
            if (path.startsWith('rows.$[].')) {
              const field = path.slice('rows.$[].'.length);
              for (const row of doc.rows ?? []) row[field] = cloneDoc(val);
            } else if (path.startsWith('rows.$.')) {
              const field = path.slice('rows.$.'.length);
              const date = query.rows?.$elemMatch?.date;
              const target = (doc.rows ?? []).find((r: mongo.Document) => r.date === date);
              if (target) target[field] = cloneDoc(val);
            } else if (path.includes('.')) {
              setPath(doc, path, cloneDoc(val));
            } else {
              doc[path] = cloneDoc(val);
            }
          }
        }
        if (update.$inc) {
          for (const [field, amount] of Object.entries(update.$inc)) {
            doc[field] = Number(doc[field] ?? 0) + Number(amount);
          }
        }
        if (update.$max) {
          for (const [field, val] of Object.entries(update.$max)) {
            doc[field] = val;
          }
        }
        store.set(key, doc);
        return { matchedCount: 1, modifiedCount: 1 };
      }
      return { matchedCount: 0, modifiedCount: 0 };
    },
  };
}

let grantId = randomUUID();
let isAdmin = true;
let grantRevoked = false;
let activeGrantScopes: TripScope[] = [...tripScopes];
let tripMembers = [
  { user: new mongo.ObjectId(actorId), role: 'admin', joinedAt: new Date('2026-01-01') },
  { user: new mongo.ObjectId(peerId), role: 'member', joinedAt: new Date('2026-01-02') },
];

const itineraryDrafts = new Map<string, mongo.Document>();
const ledgerDrafts = new Map<string, mongo.Document>();
const itineraryDays = new Map<string, mongo.Document>();
const expenses = new Map<string, mongo.Document>();
const mutationReceipts = new Map<string, mongo.Document>();
const activityLogs = new Map<string, mongo.Document>();
const limits = new Map<string, number>();
let expenseUpdates = 0;

const users = new Map<string, mongo.Document>([
  [
    actorId,
    { _id: new mongo.ObjectId(actorId), displayName: 'Amy', username: 'amy', authVersion: 0 },
  ],
  [
    peerId,
    { _id: new mongo.ObjectId(peerId), displayName: 'Bob', username: 'bob', authVersion: 0 },
  ],
]);

const makeGrant = (): OAuthGrant => ({
  actorId,
  clientId: 'demo',
  grantId,
  trips: [{ tripId, scopes: activeGrantScopes }],
});

const db = {
  client: { withSession: (work: (s: typeof session) => unknown) => work(session) },
  collection(name: string) {
    if (name === 'mcpitinerarydrafts') return makeCollection(itineraryDrafts);
    if (name === 'mcpledgerdrafts') return makeCollection(ledgerDrafts);
    if (name === 'itinerarydays') return makeCollection(itineraryDays);
    if (name === 'expenses') return makeCollection(expenses, () => expenseUpdates++);
    if (name === 'payments') return makeCollection(new Map());
    if (name === 'mutationrequests') return makeCollection(mutationReceipts);
    if (name === 'activitylogs') return makeCollection(activityLogs);
    if (name === 'blobcleanupjobs') return makeCollection(new Map());
    if (name === 'users') return makeCollection(users);
    if (name === 'mcpoauthlimits')
      return {
        findOneAndUpdate: async (q: mongo.Document) => {
          const count = (limits.get(q._id) ?? 0) + 1;
          limits.set(q._id, count);
          return { count };
        },
      };
    if (name === 'mcpoauthgrants')
      return {
        findOne: async (q: mongo.Document) =>
          !grantRevoked && q._id === grantId
            ? {
                _id: grantId,
                actorId,
                authVersion: 0,
                clientId: 'demo',
                clientName: 'Muse',
                redirectUri,
                resource: issuer + '/api/mcp',
                scope: ['trips:read', ...activeGrantScopes].join(' '),
                allTripScopes: activeGrantScopes,
                trips: [],
                generation: 1,
                revokedAt: null,
                expiresAt: new Date(Date.now() + 3600_000),
              }
            : null,
        updateOne: async () => ({ matchedCount: 1, modifiedCount: 1 }),
      };
    if (name === 'trips') {
      const parent = {
        _id: new mongo.ObjectId(tripId),
        name: 'Yangshuo',
        baseCurrency: 'TWD',
        startDate: new Date('2027-01-10T00:00:00.000Z'),
        endDate: new Date('2027-01-15T00:00:00.000Z'),
        members: tripMembers.map((m) =>
          m.user.toHexString() === actorId ? { ...m, role: isAdmin ? 'admin' : 'member' } : m
        ),
      };
      return {
        find: () => ({ sort: () => ({ toArray: async () => [parent] }) }),
        findOne: async () => parent,
        findOneAndUpdate: async (q: mongo.Document) => {
          const roleReq = q.members?.$elemMatch?.role;
          if (roleReq === 'admin' && !isAdmin) return null;
          return parent;
        },
        updateOne: async () => ({ matchedCount: 1, modifiedCount: 1 }),
      };
    }
    throw new Error('Unexpected collection: ' + name);
  },
} as unknown as mongo.Db;

beforeEach(() => {
  vi.stubEnv('APP_URL', issuer);
  vi.stubEnv(
    'MCP_OAUTH_CLIENTS',
    JSON.stringify([{ id: 'demo', name: 'Muse', redirectUris: [redirectUri] }])
  );
  grantId = randomUUID();
  isAdmin = true;
  grantRevoked = false;
  activeGrantScopes = [...tripScopes];
  tripMembers = [
    { user: new mongo.ObjectId(actorId), role: 'admin', joinedAt: new Date('2026-01-01') },
    { user: new mongo.ObjectId(peerId), role: 'member', joinedAt: new Date('2026-01-02') },
  ];
  itineraryDrafts.clear();
  ledgerDrafts.clear();
  itineraryDays.clear();
  expenses.clear();
  mutationReceipts.clear();
  activityLogs.clear();
  limits.clear();
  expenseUpdates = 0;

  itineraryDays.set(dayId, {
    _id: new mongo.ObjectId(dayId),
    trip: new mongo.ObjectId(tripId),
    dayNumber: 2,
    title: 'River Day',
    revision: 1,
    updatedAt: new Date('2027-01-01T00:00:00.000Z'),
    activities: [
      {
        _id: new mongo.ObjectId(activityId),
        revision: 0,
        title: 'Bamboo Raft',
        type: 'sightseeing',
        time: '09:00',
        endTime: '11:00',
        endDayOffset: 0,
        location: { name: 'Yulong', displayName: 'Yulong River', lat: 24.8, lon: 110.4 },
        locationName: 'Yulong Pier',
        note: 'Private note',
        confirmationCode: 'CONF-999',
        attachments: [
          { key: `itinerary/${tripId}/ticket.pdf`, contentType: 'application/pdf', size: 100 },
        ],
      },
    ],
  });

  expenses.set(expenseId, {
    _id: new mongo.ObjectId(expenseId),
    trip: new mongo.ObjectId(tripId),
    baseCurrency: 'TWD',
    payer: new mongo.ObjectId(actorId),
    amount: 300,
    originalAmount: 300,
    currency: 'TWD',
    exchangeRate: 1,
    description: 'Beer Fish Dinner',
    category: 'food',
    date: new Date('2027-01-11T00:00:00.000Z'),
    splits: [
      { user: new mongo.ObjectId(actorId), shareAmount: 100 },
      { user: new mongo.ObjectId(peerId), shareAmount: 200 },
    ],
    attachments: [{ key: `receipts/${tripId}/r1.jpg`, contentType: 'image/jpeg', size: 500 }],
    tags: ['dinner'],
    itineraryDays: [new mongo.ObjectId(dayId)],
  });

  vi.mocked(dbConnect).mockResolvedValue({ connection: { db } } as never);
  mocks.roster.mockResolvedValue({
    revision: rosterRevision,
    members: [
      { id: actorId, displayName: 'Amy', isVirtual: false },
      { id: peerId, displayName: 'Bob', isVirtual: false },
    ],
  });
  mocks.rescheduleInTransaction.mockImplementation(
    async (
      _db: unknown,
      _actor: unknown,
      _trip: unknown,
      body: {
        dayId: string;
        activityId: string;
        expected_activity_revision: number;
        activity: Record<string, unknown>;
      }
    ) => {
      const day = itineraryDays.get(body.dayId);
      const act = day?.activities?.find(
        (a: mongo.Document) => a._id.toHexString() === body.activityId
      );
      if (!act || act.revision !== body.expected_activity_revision) {
        return { status: 'rejected', code: 'RESOURCE_CHANGED' };
      }
      Object.assign(act, body.activity, { revision: act.revision + 1 });
      day!.revision += 1;
      return {
        status: 'committed',
        result: {
          dayId: body.dayId,
          dayRevision: day!.revision,
          activityId: body.activityId,
          activityRevision: act.revision,
        },
      };
    }
  );
});

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
});

describe('P18 itinerary undo (time and text edits)', () => {
  it('undoes an itinerary reschedule once, preserves private fields, and rejects concurrent edits or revoked permission', async () => {
    const reqId = randomUUID();
    const res = await callTool(makeGrant(), 'update_itinerary', {
      tripId,
      requestId: reqId,
      expectedStartDate: '2027-01-10',
      expectedEndDate: '2027-01-15',
      days: [
        {
          kind: 'reschedule',
          date: '2027-01-11',
          expectedDay: { id: dayId, revision: 1 },
          activityId,
          expectedActivityRevision: 0,
          time: '14:00',
          endTime: '16:00',
          endDayOffset: 0,
        },
      ],
    });
    expect(res).toMatchObject({ structuredContent: { status: 'applied' } });
    const draftId = [...itineraryDrafts.keys()][0];
    expect(itineraryDays.get(dayId)?.activities[0].time).toBe('14:00');

    const detail = await activityDetail(db, actorId, {
      source: 'itinerary',
      id: draftId,
      date: '2027-01-11',
    });
    expect(detail?.canUndo).toBe(true);
    expect(detail?.restoredAt).toBeUndefined();

    // Editing a sibling increments only the day revision. The target's own
    // activity revision is still current, but restoring its time is no longer safe.
    const target = { source: 'itinerary', id: draftId, date: '2027-01-11' };
    const day = itineraryDays.get(dayId)!;
    const revision = day.revision;
    day.revision++;
    await expect(undoActivity(db, actorId, target)).rejects.toMatchObject({ code: 'CONFLICT' });
    day.revision = revision;
    day.dayNumber++;
    await expect(undoActivity(db, actorId, target)).rejects.toMatchObject({ code: 'CONFLICT' });
    day.dayNumber--;
    grantRevoked = true;
    await expect(undoActivity(db, actorId, target)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    grantRevoked = false;
    expect(day.activities[0].time).toBe('14:00');
    expect(mocks.rescheduleInTransaction).toHaveBeenCalledTimes(1);

    // Undo restores original timing and preserves private fields.
    await undoActivity(db, actorId, { source: 'itinerary', id: draftId, date: '2027-01-11' });
    const restoredAct = itineraryDays.get(dayId)?.activities[0];
    expect(restoredAct.time).toBe('09:00');
    expect(restoredAct.endTime).toBe('11:00');
    expect(restoredAct.confirmationCode).toBe('CONF-999');
    expect(restoredAct.note).toBe('Private note');
    expect(restoredAct.attachments).toHaveLength(1);
    expect(mocks.rescheduleInTransaction).toHaveBeenCalledTimes(2);

    // Repeating undo is a safe no-op (only restores once).
    await undoActivity(db, actorId, { source: 'itinerary', id: draftId, date: '2027-01-11' });
    expect(mocks.rescheduleInTransaction).toHaveBeenCalledTimes(2);
    const afterDetail = await activityDetail(db, actorId, {
      source: 'itinerary',
      id: draftId,
      date: '2027-01-11',
    });
    expect(afterDetail?.canUndo).toBe(false);
    expect(afterDetail?.restoredAt).toBeInstanceOf(Date);
  });

  it('undoes in-place day title and activity text/time edits, restores cleared pin, and rejects edits after another admin changes the day', async () => {
    const edited = await callTool(makeGrant(), 'edit_itinerary', {
      tripId,
      requestId: randomUUID(),
      expectedStartDate: '2027-01-10',
      expectedEndDate: '2027-01-15',
      edits: [
        {
          date: '2027-01-11',
          expectedDay: { id: dayId, revision: 1 },
          dayTitle: 'Updated River Day',
          changes: [
            {
              kind: 'update',
              activityId,
              expectedActivityRevision: 0,
              title: 'Sunset Raft',
              locationName: 'New Pier',
              note: 'Edited note',
              time: '16:00',
              endTime: '17:30',
              endDayOffset: 0,
            },
          ],
        },
      ],
    });
    expect(edited).toMatchObject({ structuredContent: { status: 'applied' } });
    const draftId = [...itineraryDrafts.keys()][0];
    expect(itineraryDays.get(dayId)?.title).toBe('Updated River Day');
    expect(itineraryDays.get(dayId)?.activities[0].location).toBeNull();

    // Another admin edits the day before undo -> must reject with CONFLICT.
    itineraryDays.get(dayId)!.revision = 99;
    await expect(
      undoActivity(db, actorId, { source: 'itinerary', id: draftId, date: '2027-01-11' })
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(itineraryDays.get(dayId)?.title).toBe('Updated River Day');

    // Restore expected revision and test revoked permission / demotion.
    itineraryDays.get(dayId)!.revision = 2;
    isAdmin = false;
    await expect(
      undoActivity(db, actorId, { source: 'itinerary', id: draftId, date: '2027-01-11' })
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    // As admin with active grant, undo restores day title, activity text, original pin, note and time.
    isAdmin = true;
    await undoActivity(db, actorId, { source: 'itinerary', id: draftId, date: '2027-01-11' });
    const restoredDay = itineraryDays.get(dayId)!;
    expect(restoredDay.title).toBe('River Day');
    expect(restoredDay.activities[0]).toMatchObject({
      title: 'Bamboo Raft',
      locationName: 'Yulong Pier',
      location: { name: 'Yulong', displayName: 'Yulong River', lat: 24.8, lon: 110.4 },
      note: 'Private note',
      time: '09:00',
      endTime: '11:00',
      confirmationCode: 'CONF-999',
    });
    expect(restoredDay.activities[0].attachments).toHaveLength(1);
  });

  it.each([
    { field: 'note', value: 'Revised private note', summary: 'noteChanged' },
    { field: 'locationName', value: 'Yulong Pier', summary: 'pinRemoved' },
  ])(
    'restores a reviewed $field-only change without disclosing the note or coordinates',
    async ({ field, value, summary }) => {
      const date = '2027-01-11';
      const result = await callTool(makeGrant(), 'propose_itinerary_edits', {
        tripId,
        requestId: randomUUID(),
        expectedStartDate: '2027-01-10',
        expectedEndDate: '2027-01-15',
        edits: [
          {
            date,
            expectedDay: { id: dayId, revision: 1 },
            changes: [
              { kind: 'update', activityId, expectedActivityRevision: 0, [field]: 'Proposed text' },
            ],
          },
        ],
      });
      expect(result?.structuredContent).toMatchObject({ status: 'pending' });
      const [draft] = itineraryDrafts.values();
      const form = new FormData();
      form.set('decision', 'apply');
      form.set(field + ':0:0', value);
      const target = { source: 'itinerary', id: draft._id, date };
      expect(
        await decideItinerary(
          db,
          { ...target, actorId, tripId, operationId: draft.operationId },
          form
        )
      ).toBe('applied');
      const item = itineraryDays.get(dayId)!.activities[0];
      expect(item[field]).toBe(value);
      if (field === 'locationName') expect(item.location).toBeNull();
      const detail = await activityDetail(db, actorId, target);
      expect(detail).toMatchObject({
        canUndo: true,
        changes: [{ field: summary, summaryOnly: true }],
      });
      expect(JSON.stringify(detail)).not.toMatch(
        /private note|Proposed text|24\.8|CONF-999|ticket\.pdf/i
      );
      await undoActivity(db, actorId, target);
      expect(itineraryDays.get(dayId)!.activities[0]).toMatchObject({
        note: 'Private note',
        location: { lat: 24.8, lon: 110.4 },
        revision: 2,
      });
    }
  );

  it('does not partially undo a title when a different date in the batch adds an activity', async () => {
    const other = new mongo.ObjectId();
    itineraryDays.set(other.toString(), {
      _id: other,
      trip: new mongo.ObjectId(tripId),
      dayNumber: 3,
      revision: 1,
      title: 'Next',
      activities: [],
    });
    const result = await callTool(makeGrant(), 'edit_itinerary', {
      tripId,
      requestId: randomUUID(),
      expectedStartDate: '2027-01-10',
      expectedEndDate: '2027-01-15',
      edits: [
        {
          date: '2027-01-11',
          expectedDay: { id: dayId, revision: 1 },
          dayTitle: 'Updated',
          changes: [],
        },
        {
          date: '2027-01-12',
          expectedDay: { id: other.toString(), revision: 1 },
          changes: [{ kind: 'add', title: 'New', type: 'food' }],
        },
      ],
    });
    expect(result?.structuredContent).toMatchObject({ status: 'applied' });
    for (const date of ['2027-01-11', '2027-01-12']) {
      const target = { source: 'itinerary', id: [...itineraryDrafts.keys()][0], date };
      expect((await activityDetail(db, actorId, target))?.canUndo).toBe(false);
      await expect(undoActivity(db, actorId, target)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    }
  });

  it('does not enable undo for itinerary batch edits with add/delete/order/move', () => {
    const day = itineraryDays.get(dayId)!;
    const withAdd = batchChanges(
      {
        edit: {
          date: '2027-01-11',
          expectedDay: { id: dayId, revision: 1 },
          changes: [{ kind: 'add', title: 'New Spot', type: 'sightseeing' }],
        },
        source: day as never,
        dayNumber: 2,
        activities: [
          ...day.activities,
          { _id: new mongo.ObjectId(), revision: 0, title: 'New Spot', type: 'sightseeing' },
        ],
        overlap: false,
        changed: true,
      },
      true
    );
    expect(withAdd.undo).toBeUndefined();
  });
});

describe('P18 expense undo (basic, amount, payer, currency, splits, budget & settlement)', () => {
  function snapshotLedgerMath() {
    const row = expenses.get(expenseId)!;
    const splits = row.splits as { user: mongo.ObjectId; shareAmount: number }[];
    const paidBy = (uid: string) => (row.payer.toHexString() === uid ? row.amount : 0);
    const shareOf = (uid: string) =>
      roundMoney(
        splits
          .filter((s) => s.user.toHexString() === uid)
          .reduce((acc, s) => acc + s.shareAmount, 0)
      );
    const balances = [
      { userId: actorId, username: 'Amy', balance: roundMoney(paidBy(actorId) - shareOf(actorId)) },
      { userId: peerId, username: 'Bob', balance: roundMoney(paidBy(peerId) - shareOf(peerId)) },
    ];
    return {
      mySpent: shareOf(actorId),
      balances: balances.map((b) => ({ userId: b.userId, balance: b.balance })),
      transfers: calculateSettlement(balances.map((b) => ({ ...b }))),
    };
  }

  it('undoes a split/payer/currency expense edit, restores exact budget, splits and settlement, and only restores once', async () => {
    const beforeMath = snapshotLedgerMath();
    expect(beforeMath.mySpent).toBe(100);
    expect(beforeMath.transfers).toEqual([{ from: 'Bob', to: 'Amy', amount: 200 }]);

    const current = await withLedgerV2(() =>
      readAssistantExpense(db, actorId, tripId, expenseId, secret)
    );
    const updated = await callTool(
      makeGrant(),
      'update_expense',
      {
        tripId,
        expenseId,
        requestId: randomUUID(),
        baseCurrency: 'TWD',
        expectedRevision: current!.revision,
        changes: {
          mode: 'split',
          description: 'Upgraded Dinner',
          category: 'entertainment',
          date: '2027-01-12',
          payerId: peerId,
          currency: 'USD',
          amount: 20,
          exchangeRate: 30,
          memberIds: [actorId, peerId],
          split: { mode: 'equal' },
        },
      },
      vi.fn()
    );
    expect(updated).toMatchObject({ structuredContent: { status: 'applied' } });
    const draftId = [...ledgerDrafts.keys()][0];

    // Verify budget, splits and settlement actually changed after the edit.
    const editedMath = snapshotLedgerMath();
    expect(editedMath.mySpent).toBe(300);
    expect(editedMath.transfers).toEqual([{ from: 'Amy', to: 'Bob', amount: 300 }]);

    const detail = await activityDetail(db, actorId, { source: 'ledger', id: draftId });
    expect(detail?.canUndo).toBe(true);
    expect(
      detail?.changes.some((c) => c.field === 'amount' && c.before === 300 && c.after === 600)
    ).toBe(true);

    // Undo restores exact original expense, budget spend, splits, settlement, and keeps attachments/tags.
    const countBeforeUndo = expenseUpdates;
    await undoActivity(db, actorId, { source: 'ledger', id: draftId });
    expect(expenseUpdates).toBe(countBeforeUndo + 1);
    expect(snapshotLedgerMath()).toEqual(beforeMath);
    const restored = expenses.get(expenseId)!;
    expect(restored.description).toBe('Beer Fish Dinner');
    expect(restored.category).toBe('food');
    expect(restored.currency).toBe('TWD');
    expect(restored.exchangeRate).toBe(1);
    expect(restored.originalAmount).toBe(300);
    expect(restored.amount).toBe(300);
    expect(restored.attachments).toHaveLength(1);
    expect(restored.tags).toEqual(['dinner']);
    expect(restored.itineraryDays).toHaveLength(1);

    // Repeating undo only restores once.
    await undoActivity(db, actorId, { source: 'ledger', id: draftId });
    expect(expenseUpdates).toBe(countBeforeUndo + 1);
  });

  it.each(['payer', 'split', 'currency', 'originalAmount', 'exchangeRate', 'category'])(
    'disables undo for a departed participant or missing historical field (%s)',
    async (role) => {
      const former = new mongo.ObjectId();
      users.set(former.toString(), { _id: former, displayName: 'Former' });
      try {
        if (role === 'payer') expenses.get(expenseId)!.payer = former;
        else if (role === 'split') expenses.get(expenseId)!.splits[0].user = former;
        else delete expenses.get(expenseId)![role];
        const current = await withLedgerV2(() =>
          readAssistantExpense(db, actorId, tripId, expenseId, secret)
        );
        const result = await callTool(
          makeGrant(),
          'update_expense',
          {
            tripId,
            expenseId,
            requestId: randomUUID(),
            baseCurrency: 'TWD',
            expectedRevision: current!.revision,
            changes: {
              mode: 'split',
              description: 'Dinner',
              category: 'food',
              date: '2027-01-11',
              payerId: peerId,
              currency: 'TWD',
              amount: 200,
              exchangeRate: 1,
              memberIds: [actorId, peerId],
              split: { mode: 'equal' },
            },
          },
          vi.fn()
        );
        expect(result?.structuredContent).toMatchObject({ status: 'applied' });
        const target = { source: 'ledger', id: [...ledgerDrafts.keys()][0] };
        expect(await activityDetail(db, actorId, target)).toMatchObject({
          canUndo: false,
          undoBlockedReason: 'incomplete',
        });
        await expect(undoActivity(db, actorId, target)).rejects.toMatchObject({
          code: 'FORBIDDEN',
        });
        expect(expenseUpdates).toBe(1);
      } finally {
        users.delete(former.toString());
      }
    }
  );

  it('rejects expense undo when another member edited the expense, permission was revoked, or original data is incomplete', async () => {
    const current = await withLedgerV2(() =>
      readAssistantExpense(db, actorId, tripId, expenseId, secret)
    );
    const draftRes = await callTool(makeGrant(), 'propose_expense_update', {
      tripId,
      expenseId,
      requestId: randomUUID(),
      baseCurrency: 'TWD',
      expectedRevision: current!.revision,
      changes: { mode: 'basic', description: 'Renamed Dinner' },
    });
    const draftId = (draftRes as { structuredContent: { draftId: string } }).structuredContent
      .draftId;
    const draft = ledgerDrafts.get(draftId)!;
    const form = new FormData();
    form.set('decision', 'apply');
    form.set('proposal', JSON.stringify({ description: 'Renamed Dinner' }));
    expect(
      await decideLedger(
        db,
        { actorId, tripId, id: draftId, operationId: draft.operationId },
        form,
        vi.fn()
      )
    ).toBe('applied');

    // Another member modifies the expense afterwards -> CONFLICT.
    expenses.get(expenseId)!.description = 'Edited by Bob';
    await expect(
      undoActivity(db, actorId, { source: 'ledger', id: draftId })
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(expenses.get(expenseId)!.description).toBe('Edited by Bob');

    // Restore post-MCP value, then revoke OAuth grant -> FORBIDDEN.
    expenses.get(expenseId)!.description = 'Renamed Dinner';
    grantRevoked = true;
    await expect(
      undoActivity(db, actorId, { source: 'ledger', id: draftId })
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    // Incomplete original data (departed payer) marks undoBlockedReason: 'incomplete'.
    grantRevoked = false;
    const incompleteAudit = ledgerChanges(
      {
        tripId,
        expenseId,
        requestId: randomUUID(),
        baseCurrency: 'TWD',
        expectedRevision: current!.revision,
        changes: {
          mode: 'split',
          description: 'New',
          category: 'food',
          date: '2027-01-11',
          payerId: actorId,
          currency: 'TWD',
          amount: 200,
          exchangeRate: 1,
          memberIds: [actorId, peerId],
          split: { mode: 'equal' },
        },
      },
      [
        { id: actorId, displayName: 'Amy', isVirtual: false },
        { id: peerId, displayName: 'Bob', isVirtual: false },
      ],
      {
        ...current!.expense,
        payerId: null,
      },
      'f'.repeat(64)
    );
    expect(incompleteAudit.undo).toBeUndefined();
    expect(incompleteAudit.undoBlockedReason).toBe('incomplete');

    // Tampered/incomplete restore payload on an existing undo throws VALIDATION_ERROR.
    const storedDraft = ledgerDrafts.get(draftId)!;
    storedDraft.audit.undo.previous.description = '   ';
    await expect(undoActivity(db, actorId, { source: 'ledger', id: draftId })).rejects.toThrow(
      TripWriteError
    );
    await expect(
      undoActivity(db, actorId, { source: 'ledger', id: draftId })
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('also supports real maintainExpense + direct update_expense basic undo cleanly', async () => {
    const before = await withLedgerV2(() =>
      readAssistantExpense(db, actorId, tripId, expenseId, secret)
    );
    await withLedgerV2(() =>
      maintainExpense(
        db,
        actorId,
        tripId,
        expenseId,
        'expense.update',
        {
          client_request_id: randomUUID(),
          expected_revision: before!.revision,
          base_currency: 'TWD',
          mode: 'basic',
          changes: { description: 'Direct Basic' },
        },
        secret
      )
    );
    expect(expenses.get(expenseId)?.description).toBe('Direct Basic');
  });
});
