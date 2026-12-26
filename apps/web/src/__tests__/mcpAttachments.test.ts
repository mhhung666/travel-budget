// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { mongo } from 'mongoose';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dbConnect } from '@/lib/mongodb';
import { callTool, listTools } from '@/lib/mcp/tools';
import { tripScopes, type OAuthGrant, type TripScope } from '@/lib/mcp/access';
import {
  expireMcpAttachmentUploads,
  finalizeDraftUploads,
  matchesAttachmentMagicBytes,
  MCP_ATTACHMENT_UPLOADS,
} from '@/lib/mcp/attachments';
import { decideLedger, ledgerReview } from '@/lib/mcp/ledgerDrafts';
import { transformDraftCodes } from '@/lib/mcp/itineraryConfirmation';
import type { ItineraryProposal } from '@/lib/mcp/itineraryProposal';
import { decideItinerary, itineraryReview } from '@/lib/mcp/itineraryDrafts';
import { authorizationRequest, hash } from '@/lib/mcp/oauth/config';

const mocks = vi.hoisted(() => ({
  presignPut: vi.fn(),
  presignGet: vi.fn(),
  headObject: vi.fn(),
  getObjectHeadBytes: vi.fn(),
  assertBlobsAvailable: vi.fn(),
  retireUnreferencedBlobs: vi.fn(),
  createExpenseForActor: vi.fn(),
  attachExpenseReceipts: vi.fn(),
  readAssistantExpense: vi.fn(),
  roster: vi.fn(),
  appendImportDay: vi.fn(),
  writeEdits: vi.fn(),
  readItineraryAdmin: vi.fn(),
}));

vi.mock('@/lib/mongodb', () => ({ dbConnect: vi.fn() }));
vi.mock('@/lib/env', () => ({ getEnv: () => ({ JWT_SECRET: 'mcp-attach-test-secret' }) }));
vi.mock('@/lib/storage', () => ({
  presignPut: mocks.presignPut,
  presignGet: mocks.presignGet,
  headObject: mocks.headObject,
  getObjectHeadBytes: mocks.getObjectHeadBytes,
}));
vi.mock('@/lib/blobReferences', () => ({
  assertBlobsAvailable: mocks.assertBlobsAvailable,
  retireUnreferencedBlobs: mocks.retireUnreferencedBlobs,
}));
vi.mock('@/lib/expenseCreate', () => ({ createExpenseForActor: mocks.createExpenseForActor }));
vi.mock('@/lib/expenseMaintenance', () => ({
  attachExpenseReceipts: mocks.attachExpenseReceipts,
  readAssistantExpense: mocks.readAssistantExpense,
}));
vi.mock('@/lib/memberManagement', () => ({ roster: mocks.roster }));
vi.mock('@/lib/itineraryAppend', () => ({ appendImportDay: mocks.appendImportDay }));
vi.mock('@/lib/mcp/itineraryEditWrite', () => ({ writeEdits: mocks.writeEdits }));
vi.mock('@/lib/itineraryWrite', () => ({ readItineraryAdmin: mocks.readItineraryAdmin }));

const id = () => new mongo.ObjectId().toHexString();
const tripId = id();
const actorId = id();
const peerId = id();
const expenseId = id();
const dayId = id();
const activityId = id();
const rosterRevision = 'a'.repeat(64);
const expenseRevision = 'b'.repeat(64);
const issuer = 'https://budget.example';
const redirectUri = 'https://muse.ai/api/hatch/oauth/callback';

const JPEG_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const WEBP_BYTES = Buffer.from('RIFF\x00\x00\x00\x00WEBP', 'latin1');
const PDF_BYTES = Buffer.from('%PDF-1.7\n', 'ascii');

const session = {
  inTransaction: () => true,
  withTransaction: (fn: () => unknown) => fn(),
  commitTransaction: async () => undefined,
  abortTransaction: async () => undefined,
};

let isAdmin = true;
let activeGrantScopes: TripScope[] = [...tripScopes];
const uploadDocs = new Map<string, mongo.Document>();
const ledgerDrafts = new Map<string, mongo.Document>();
const itineraryDrafts = new Map<string, mongo.Document>();
const expenseDocs = new Map<string, mongo.Document>();
const itineraryDays = new Map<string, mongo.Document>();
const limits = new Map<string, number>();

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
      if (!rows.some((row) => Object.entries(match).every(([rk, rv]) => row[rk] === rv)))
        return false;
      continue;
    }
    if (k === 'activities.attachments.key') {
      const keys = (v as { $in: string[] }).$in;
      if (
        !doc.activities.some((a: mongo.Document) =>
          a.attachments?.some((file: mongo.Document) => keys.includes(file.key))
        )
      )
        return false;
      continue;
    }
    const actual = doc[k];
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
      if (
        '$lte' in v &&
        !(actual instanceof Date && actual.getTime() <= (v.$lte as Date).getTime())
      )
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

function cloneDoc<T>(value: T): T {
  if (value instanceof mongo.ObjectId) return new mongo.ObjectId(value.toHexString()) as T;
  if (value instanceof Date) return new Date(value.getTime()) as T;
  if (Array.isArray(value)) return value.map(cloneDoc) as T;
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, cloneDoc(v)])) as T;
  }
  return value;
}

function makeCollection(store: Map<string, mongo.Document>) {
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
        limit: (n: number) => ({ toArray: async () => results.slice(0, n) }),
        toArray: async () => results,
      };
    },
    insertOne: async (doc: mongo.Document) => {
      const key = doc._id instanceof mongo.ObjectId ? doc._id.toHexString() : String(doc._id);
      if (store.has(key))
        throw Object.assign(new mongo.MongoServerError({ message: 'dup' }), { code: 11000 });
      store.set(key, cloneDoc(doc));
      return { insertedId: doc._id };
    },
    updateOne: async (query: mongo.Document, update: mongo.Document) => {
      for (const [key, doc] of store.entries()) {
        if (!matchesQuery(doc, query)) continue;
        if (update.$set) {
          for (const [path, val] of Object.entries(update.$set)) {
            if (path.startsWith('rows.$[].')) {
              const field = path.slice('rows.$[].'.length);
              for (const row of doc.rows ?? []) row[field] = val;
            } else if (path.startsWith('rows.$.')) {
              const field = path.slice('rows.$.'.length);
              const date = query.rows?.$elemMatch?.date;
              const target = (doc.rows ?? []).find((r: mongo.Document) => r.date === date);
              if (target) target[field] = val;
            } else {
              doc[path] = val;
            }
          }
        }
        if (update.$push?.ticketReceipts)
          doc.ticketReceipts = [
            ...(doc.ticketReceipts ?? []),
            ...update.$push.ticketReceipts.$each,
          ];
        store.set(key, doc);
        return { matchedCount: 1, modifiedCount: 1 };
      }
      return { matchedCount: 0, modifiedCount: 0 };
    },
    updateMany: async (query: mongo.Document, update: mongo.Document) => {
      let modifiedCount = 0;
      for (const [key, doc] of store.entries()) {
        if (!matchesQuery(doc, query)) continue;
        if (update.$set) Object.assign(doc, update.$set);
        if (update.$unset) for (const field of Object.keys(update.$unset)) delete doc[field];
        store.set(key, doc);
        modifiedCount++;
      }
      return { matchedCount: modifiedCount, modifiedCount };
    },
  };
}

let grantId = randomUUID();
const makeGrant = (scopes: TripScope[] = activeGrantScopes): OAuthGrant => ({
  actorId,
  clientId: 'muse',
  grantId,
  trips: [{ tripId, scopes }],
});

const db = {
  client: { withSession: (work: (s: typeof session) => unknown) => work(session) },
  collection(name: string) {
    if (name === MCP_ATTACHMENT_UPLOADS) return makeCollection(uploadDocs);
    if (name === 'mcpledgerdrafts') return makeCollection(ledgerDrafts);
    if (name === 'mcpitinerarydrafts') return makeCollection(itineraryDrafts);
    if (name === 'expenses') return makeCollection(expenseDocs);
    if (name === 'payments') return makeCollection(new Map());
    if (name === 'itinerarydays') return makeCollection(itineraryDays);
    if (name === 'mcpoauthgrants')
      return {
        findOne: async (q: mongo.Document) =>
          q._id === grantId
            ? {
                _id: grantId,
                actorId,
                authVersion: 0,
                clientId: 'muse',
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
    if (name === 'mcpoauthlimits')
      return {
        findOneAndUpdate: async (q: mongo.Document) => {
          const count = (limits.get(q._id) ?? 0) + 1;
          limits.set(q._id, count);
          return { count };
        },
      };
    if (name === 'users')
      return { findOne: async () => ({ _id: new mongo.ObjectId(actorId), authVersion: 0 }) };
    if (name === 'trips') {
      const parent = {
        _id: new mongo.ObjectId(tripId),
        name: 'Yangshuo',
        baseCurrency: 'TWD',
        startDate: new Date('2027-01-10T00:00:00.000Z'),
        endDate: new Date('2027-01-15T00:00:00.000Z'),
        members: [{ user: new mongo.ObjectId(actorId), role: isAdmin ? 'admin' : 'member' }],
      };
      return {
        find: () => ({ sort: () => ({ toArray: async () => [parent] }) }),
        findOne: async () => parent,
        findOneAndUpdate: async () => parent,
        updateOne: async () => ({ matchedCount: 1, modifiedCount: 1 }),
      };
    }
    throw new Error('Unexpected collection: ' + name);
  },
} as unknown as mongo.Db;

beforeEach(() => {
  vi.stubEnv('APP_URL', issuer);
  grantId = randomUUID();
  isAdmin = true;
  activeGrantScopes = [...tripScopes];
  uploadDocs.clear();
  ledgerDrafts.clear();
  itineraryDrafts.clear();
  expenseDocs.clear();
  itineraryDays.clear();
  limits.clear();

  expenseDocs.set(expenseId, {
    _id: new mongo.ObjectId(expenseId),
    trip: new mongo.ObjectId(tripId),
    baseCurrency: 'TWD',
    attachments: [],
  });
  itineraryDays.set(dayId, {
    _id: new mongo.ObjectId(dayId),
    trip: new mongo.ObjectId(tripId),
    dayNumber: 2,
    title: 'Day 2',
    revision: 1,
    activities: [
      {
        _id: new mongo.ObjectId(activityId),
        revision: 0,
        title: 'Flight',
        type: 'flight',
        time: '09:00',
        endTime: null,
        endDayOffset: null,
        location: null,
        locationName: 'KWL',
        note: '',
        confirmationCode: 'PNR123',
        attachments: [],
      },
    ],
  });

  vi.mocked(dbConnect).mockResolvedValue({ connection: { db } } as never);
  mocks.presignPut.mockImplementation(async (_b: string, key: string) => `https://r2.test/${key}`);
  mocks.presignGet.mockImplementation(
    async (_b: string, key: string) => `https://r2.test/get/${key}`
  );
  mocks.headObject.mockResolvedValue({ size: 309000, contentType: 'image/jpeg' });
  mocks.getObjectHeadBytes.mockResolvedValue(JPEG_BYTES);
  mocks.assertBlobsAvailable.mockResolvedValue(undefined);
  mocks.retireUnreferencedBlobs.mockResolvedValue([]);
  mocks.roster.mockResolvedValue({
    revision: rosterRevision,
    members: [
      { id: actorId, displayName: 'Amy', isVirtual: false },
      { id: peerId, displayName: 'Bob', isVirtual: false },
    ],
  });
  mocks.readAssistantExpense.mockResolvedValue({
    tripId,
    ledger: { baseCurrency: 'TWD' },
    revision: expenseRevision,
    expense: {
      id: expenseId,
      description: 'Dinner',
      date: '2027-01-11',
      category: 'food',
      payerId: actorId,
      payerName: 'Amy',
      amount: 300,
      originalAmount: 300,
      currency: 'TWD',
      exchangeRate: 1,
      splits: [
        { userId: actorId, displayName: 'Amy', shareAmount: 150 },
        { userId: peerId, displayName: 'Bob', shareAmount: 150 },
      ],
    },
    members: [
      { id: actorId, displayName: 'Amy', isVirtual: false },
      { id: peerId, displayName: 'Bob', isVirtual: false },
    ],
  });
  mocks.createExpenseForActor.mockImplementation(
    async (
      _cmd: unknown,
      _after: unknown,
      onReceipt?: (options: () => { session: typeof session }, ok: boolean) => Promise<void>
    ) => {
      await onReceipt?.(() => ({ session }), true);
      return { replayed: false, data: { id: expenseId } };
    }
  );
  mocks.attachExpenseReceipts.mockImplementation(
    async (
      _db: unknown,
      _actor: unknown,
      _trip: unknown,
      _expense: unknown,
      _input: unknown,
      _secret: unknown,
      onReceipt?: (options: () => { session: typeof session }, ok: boolean) => Promise<void>
    ) => {
      await onReceipt?.(() => ({ session }), true);
      return { tripId, expenseId, revision: 'c'.repeat(64) };
    }
  );
  mocks.readItineraryAdmin.mockImplementation(
    async (
      _db: unknown,
      _actor: unknown,
      _trip: unknown,
      fn: (s: unknown, parent: mongo.Document, opts: () => object) => unknown
    ) =>
      fn(
        session,
        {
          _id: new mongo.ObjectId(tripId),
          startDate: new Date('2027-01-10T00:00:00.000Z'),
          endDate: new Date('2027-01-15T00:00:00.000Z'),
        },
        () => ({ session })
      )
  );
  mocks.appendImportDay.mockImplementation(async (_db, { day }) => {
    const id = new mongo.ObjectId();
    itineraryDays.set(id.toHexString(), {
      _id: id,
      trip: new mongo.ObjectId(tripId),
      dayNumber: Number(day.date.slice(-2)) - 9,
      revision: 0,
      title: day.title,
      activities: day.activities.map((a: mongo.Document) => ({
        ...a,
        _id: new mongo.ObjectId(),
        revision: 0,
      })),
    });
    return { status: 'success', date: day.date, addedActivities: day.activities.length };
  });
  mocks.writeEdits.mockImplementation(async (_db, _actorId, _input, plan) => {
    for (const day of plan.days)
      if (day.source)
        itineraryDays.set(day.source._id.toString(), {
          ...day.source,
          activities: day.activities,
          revision: day.source.revision + 1,
        });
  });
});

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
});

describe('magic-byte validation and OAuth scope ceiling', () => {
  it('validates allowed image and PDF signatures and rejects spoofed bytes', () => {
    expect(matchesAttachmentMagicBytes('image/jpeg', JPEG_BYTES)).toBe(true);
    expect(matchesAttachmentMagicBytes('image/png', PNG_BYTES)).toBe(true);
    expect(matchesAttachmentMagicBytes('image/webp', WEBP_BYTES)).toBe(true);
    expect(matchesAttachmentMagicBytes('application/pdf', PDF_BYTES)).toBe(true);
    expect(matchesAttachmentMagicBytes('image/jpeg', Buffer.from('<html>bad</html>'))).toBe(false);
    expect(matchesAttachmentMagicBytes('application/pdf', JPEG_BYTES)).toBe(false);
    expect(
      matchesAttachmentMagicBytes('application/pdf', Buffer.from([0xa5, 0x50, 0x44, 0x46, 0x2d]))
    ).toBe(false);
  });

  it('accepts all tripScopes including attachment scopes inside OAuth scope limit', () => {
    const req = authorizationRequest(
      {
        issuer,
        resource: issuer + '/api/mcp',
        clients: [{ id: 'muse', name: 'Meta Muse', redirectUris: [redirectUri] }],
      },
      {
        response_type: 'code',
        client_id: 'muse',
        redirect_uri: redirectUri,
        state: 's',
        resource: issuer + '/api/mcp',
        code_challenge_method: 'S256',
        code_challenge: hash('v'.repeat(50)),
        scope: ['trips:read', ...tripScopes, 'offline_access'].join(' '),
      }
    );
    expect(req?.requested).toContain('expenses:attach');
    expect(req?.requested).toContain('itinerary:attach');
  });
});

describe('prepare_attachment_upload', () => {
  it('issues immutable signed PUT headers, supports idempotent re-signing and enforces admin for itinerary', async () => {
    const requestId = randomUUID();
    const first = await callTool(makeGrant(), 'prepare_attachment_upload', {
      tripId,
      requestId,
      target: 'receipt',
      contentType: 'image/jpeg',
      size: 309000,
      fileName: 'dinner.jpg',
    });
    expect(first && 'structuredContent' in first).toBe(true);
    const data = (first as { structuredContent: Record<string, unknown> }).structuredContent;
    expect(data.uploadId).toMatch(/^u_[\w-]{43}$/);
    expect(data.upload).toMatchObject({
      method: 'PUT',
      headers: { 'Content-Type': 'image/jpeg', 'If-None-Match': '*' },
    });
    expect(mocks.presignPut).toHaveBeenCalledWith(
      'receipts',
      expect.stringMatching(new RegExp(`^receipts/${tripId}/.*\\.jpg$`)),
      'image/jpeg',
      { immutable: true }
    );

    // Identical retry returns same uploadId with a freshly signed URL.
    const retry = await callTool(makeGrant(), 'prepare_attachment_upload', {
      tripId,
      requestId,
      target: 'receipt',
      contentType: 'image/jpeg',
      size: 309000,
      fileName: 'dinner.jpg',
    });
    expect((retry as { structuredContent: { uploadId: string } }).structuredContent.uploadId).toBe(
      data.uploadId
    );

    // Different metadata on the same requestId is rejected.
    expect(
      await callTool(makeGrant(), 'prepare_attachment_upload', {
        tripId,
        requestId,
        target: 'receipt',
        contentType: 'image/jpeg',
        size: 1000,
      })
    ).toMatchObject({ structuredContent: { error: 'REQUEST_ID_REUSED' } });

    // Non-admin member cannot prepare itinerary ticket uploads.
    isAdmin = false;
    expect(
      await callTool(makeGrant(), 'prepare_attachment_upload', {
        tripId,
        requestId: randomUUID(),
        target: 'itinerary',
        contentType: 'application/pdf',
        size: 50000,
      })
    ).toMatchObject({ structuredContent: { error: 'NOT_FOUND' } });
  });

  it('never re-signs a legacy import as a PUT upload', async () => {
    const input = {
      tripId,
      requestId: randomUUID(),
      target: 'receipt',
      contentType: 'image/jpeg',
      size: 1024,
    };
    await callTool(makeGrant(), 'prepare_attachment_upload', input);
    const [row] = uploadDocs.values();
    row.imported = { ready: true };
    mocks.presignPut.mockClear();
    expect(await callTool(makeGrant(), 'prepare_attachment_upload', input)).toMatchObject({
      structuredContent: { error: 'REQUEST_ID_REUSED' },
    });
    expect(mocks.presignPut).not.toHaveBeenCalled();
  });

  it('rejects missing attach scope, unsupported type and oversized files', async () => {
    activeGrantScopes = ['members:read', 'expenses:draft'];
    const noAttach = makeGrant(activeGrantScopes);
    expect(listTools(noAttach).map((t) => t.name)).not.toContain('prepare_attachment_upload');
    expect(
      await callTool(noAttach, 'prepare_attachment_upload', {
        tripId,
        requestId: randomUUID(),
        target: 'receipt',
        contentType: 'image/jpeg',
        size: 1024,
      })
    ).toMatchObject({ structuredContent: { error: 'NOT_FOUND' } });

    activeGrantScopes = [...tripScopes];
    expect(
      await callTool(makeGrant(), 'prepare_attachment_upload', {
        tripId,
        requestId: randomUUID(),
        target: 'receipt',
        contentType: 'image/svg+xml',
        size: 1024,
      })
    ).toMatchObject({ structuredContent: { error: 'INVALID_ARGUMENTS' } });
    expect(
      await callTool(makeGrant(), 'prepare_attachment_upload', {
        tripId,
        requestId: randomUUID(),
        target: 'receipt',
        contentType: 'image/jpeg',
        size: 9 * 1024 * 1024,
      })
    ).toMatchObject({ structuredContent: { error: 'INVALID_ARGUMENTS' } });
  });
});

async function createUpload(
  target: 'receipt' | 'itinerary' = 'receipt',
  contentType = 'image/jpeg',
  size = 309000
) {
  const res = await callTool(makeGrant(), 'prepare_attachment_upload', {
    tripId,
    requestId: randomUUID(),
    target,
    contentType,
    size,
    fileName: target === 'receipt' ? 'receipt.jpg' : 'flight.pdf',
  });
  return (res as { structuredContent: { uploadId: string } }).structuredContent.uploadId;
}

describe('expense receipts (draft and direct write)', () => {
  function expenseWithReceipt(uploadId: string) {
    return {
      tripId,
      requestId: randomUUID(),
      expectedRevision: rosterRevision,
      baseCurrency: 'TWD',
      payerId: actorId,
      description: 'Yangshuo Beer Fish',
      category: 'food',
      date: '2027-01-11',
      amount: 300,
      currency: 'TWD',
      exchangeRate: 1,
      memberIds: [actorId, peerId],
      split: { mode: 'equal' },
      uploadIds: [uploadId],
    };
  }

  it('reserves a receipt for only one batch item and replays the original reservation', async () => {
    const uploadId = await createUpload();
    const { tripId, expectedRevision, baseCurrency, ...entry } = expenseWithReceipt(uploadId);
    const batch = {
      tripId,
      expectedRevision,
      baseCurrency,
      expenses: [entry, { ...entry, requestId: randomUUID() }],
    };
    const run = () => callTool(makeGrant(), 'propose_expenses', batch);
    const result = await run();
    expect(result?.structuredContent).toMatchObject({
      status: 'partial',
      results: [
        { status: 'pending', preview: { attachmentCount: 1 } },
        { status: 'failed', error: 'UPLOAD_ALREADY_USED' },
      ],
    });
    expect(await run()).toEqual(result);
    expect(ledgerDrafts.size).toBe(1);
    expect(uploadDocs.get(uploadId)?.status).toBe('reserved');
  });

  it('counts new items against the single-write quota while replays consume no slots', async () => {
    const {
      tripId,
      expectedRevision,
      baseCurrency,
      uploadIds: _uploadIds,
      ...entry
    } = expenseWithReceipt('unused');
    const expenses = Array.from({ length: 10 }, () => ({ ...entry, requestId: randomUUID() }));
    const run = () =>
      callTool(makeGrant(), 'propose_expenses', {
        tripId,
        expectedRevision,
        baseCurrency,
        expenses,
      });
    const first = await run();
    expect(first?.structuredContent).toMatchObject({ status: 'pending' });
    expect(await run()).toEqual(first);
    expect([...limits.values()]).toEqual([10]);
    const [key] = limits.keys();
    limits.set(key, 19);
    expenses[0].requestId = randomUUID();
    expenses[1].requestId = randomUUID();
    const result = await run();
    expect(result?.structuredContent).toMatchObject({
      status: 'partial',
      results: expect.arrayContaining([
        expect.objectContaining({ requestId: expenses[0].requestId, status: 'pending' }),
        expect.objectContaining({ requestId: expenses[1].requestId, error: 'RATE_LIMITED' }),
        expect.objectContaining({ requestId: expenses[2].requestId, status: 'pending' }),
      ]),
    });
    expect(ledgerDrafts.size).toBe(11);
  });

  it('keeps the winning reservation and replays simultaneous identical proposals', async () => {
    const uploadId = await createUpload();
    const proposal = expenseWithReceipt(uploadId);
    const submit = () => callTool(makeGrant(), 'propose_expense', proposal);
    const [first, retry] = await Promise.all([submit(), submit()]);
    expect(first).toMatchObject({ structuredContent: { status: 'pending' } });
    expect(retry).toEqual(first);
    expect(ledgerDrafts.size).toBe(1);
    const [draftId] = ledgerDrafts.keys();
    expect(uploadDocs.get(uploadId)).toMatchObject({ status: 'reserved', draftId });
    expect(uploadDocs.get(uploadId)?.purgeAt).toBeUndefined();
    expect(
      await callTool(makeGrant(), 'propose_expense', expenseWithReceipt(uploadId))
    ).toMatchObject({ structuredContent: { error: 'UPLOAD_ALREADY_USED' } });
    expect(ledgerDrafts.size).toBe(1);
  });

  it('leaves the losing upload unused when concurrent requests reuse an ID with different files', async () => {
    const ids = await Promise.all([createUpload(), createUpload()]);
    const proposal = expenseWithReceipt(ids[0]);
    const results = await Promise.all(
      ids.map((uploadId) =>
        callTool(makeGrant(), 'propose_expense', { ...proposal, uploadIds: [uploadId] })
      )
    );
    expect(results).toContainEqual(
      expect.objectContaining({
        structuredContent: expect.objectContaining({ error: 'REQUEST_ID_REUSED' }),
      })
    );
    expect(ledgerDrafts.size).toBe(1);
    const [draft] = ledgerDrafts.values();
    const winner = draft.attachments[0].uploadId;
    for (const id of ids)
      expect(uploadDocs.get(id)?.status).toBe(id === winner ? 'reserved' : 'pending');
  });

  it('rejects finalization after a draft loses its reservation', async () => {
    const uploadId = await createUpload();
    await callTool(makeGrant(), 'propose_expense', expenseWithReceipt(uploadId));
    const [draft] = ledgerDrafts.values();
    uploadDocs.get(uploadId)!.draftId = 'another-draft';
    await expect(
      finalizeDraftUploads(
        db,
        session as unknown as mongo.ClientSession,
        tripId,
        draft._id,
        draft.attachments,
        'committed'
      )
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(uploadDocs.get(uploadId)?.status).toBe('reserved');
  });

  it('proposes an expense with receipt, previews signed URL, commits on confirm, and retires on discard', async () => {
    const uploadId = await createUpload('receipt');
    const proposal = expenseWithReceipt(uploadId);
    const drafted = await callTool(makeGrant(), 'propose_expense', proposal);
    const body = (
      drafted as unknown as {
        structuredContent: { draftId: string; preview: { attachmentCount: number } };
      }
    ).structuredContent;
    expect(body.preview.attachmentCount).toBe(1);
    expect(uploadDocs.get(uploadId)?.status).toBe('reserved');

    // Reusing the same uploadId in a different draft is rejected.
    expect(
      await callTool(makeGrant(), 'propose_expense', { ...proposal, requestId: randomUUID() })
    ).toMatchObject({ structuredContent: { error: 'UPLOAD_ALREADY_USED' } });

    const review = await ledgerReview(db, actorId, body.draftId);
    expect(review?.attachments).toHaveLength(1);
    expect(review?.attachments[0].url).toMatch(/^https:\/\/r2\.test\/get\/receipts\//);

    const form = new FormData();
    form.set('decision', 'apply');
    form.set('proposal', JSON.stringify({ ...proposal, description: 'Beer Fish Edited' }));
    const outcome = await decideLedger(
      db,
      { actorId, tripId, id: body.draftId, operationId: review!.operationId },
      form,
      vi.fn()
    );
    expect(outcome).toBe('applied');
    expect(mocks.createExpenseForActor).toHaveBeenCalledWith(
      expect.objectContaining({
        input: expect.objectContaining({
          description: 'Beer Fish Edited',
          attachments: [expect.objectContaining({ content_type: 'image/jpeg', size: 309000 })],
        }),
      }),
      expect.any(Function),
      expect.any(Function)
    );
    expect(uploadDocs.get(uploadId)?.status).toBe('committed');

    // Discarding a draft retires the uploaded blob.
    const secondId = await createUpload('receipt');
    const secondDraft = (
      (await callTool(makeGrant(), 'propose_expense', {
        ...proposal,
        requestId: randomUUID(),
        uploadIds: [secondId],
      })) as { structuredContent: { draftId: string } }
    ).structuredContent;
    const secondReview = await ledgerReview(db, actorId, secondDraft.draftId);
    const discardForm = new FormData();
    discardForm.set('decision', 'discard');
    expect(
      await decideLedger(
        db,
        { actorId, tripId, id: secondDraft.draftId, operationId: secondReview!.operationId },
        discardForm,
        vi.fn()
      )
    ).toBe('discarded');
    expect(uploadDocs.get(secondId)?.status).toBe('retired');
    expect(uploadDocs.get(secondId)?.purgeAt).toBeInstanceOf(Date);
    mocks.presignGet.mockClear();
    expect((await ledgerReview(db, actorId, secondDraft.draftId))?.attachments).toEqual([]);
    expect(mocks.presignGet).not.toHaveBeenCalled();
    expect(mocks.retireUnreferencedBlobs).toHaveBeenCalledWith(
      db,
      session,
      tripId,
      [uploadDocs.get(secondId)!.key],
      expect.any(Function)
    );
  });

  it('rejects incomplete or spoofed uploads and supports direct create_expense and attach_expense_receipts', async () => {
    const badId = await createUpload('receipt');
    mocks.getObjectHeadBytes.mockResolvedValueOnce(Buffer.from('<html>not-jpeg</html>'));
    expect(
      await callTool(makeGrant(), 'create_expense', {
        tripId,
        requestId: randomUUID(),
        expectedRevision: rosterRevision,
        baseCurrency: 'TWD',
        payerId: actorId,
        description: 'Spoofed',
        category: 'food',
        date: '2027-01-11',
        amount: 100,
        currency: 'TWD',
        exchangeRate: 1,
        memberIds: [actorId, peerId],
        split: { mode: 'equal' },
        uploadIds: [badId],
      })
    ).toMatchObject({ structuredContent: { error: 'UPLOAD_INCOMPLETE' } });
    expect(uploadDocs.get(badId)?.status).toBe('pending');

    // Direct create_expense with receipt.
    const directId = await createUpload('receipt');
    const directReq = randomUUID();
    const directRes = await callTool(
      makeGrant(),
      'create_expense',
      {
        tripId,
        requestId: directReq,
        expectedRevision: rosterRevision,
        baseCurrency: 'TWD',
        payerId: actorId,
        description: 'Direct Coffee',
        category: 'food',
        date: '2027-01-11',
        amount: 120,
        currency: 'TWD',
        exchangeRate: 1,
        memberIds: [actorId, peerId],
        split: { mode: 'equal' },
        uploadIds: [directId],
      },
      vi.fn()
    );
    expect(directRes).toMatchObject({
      structuredContent: { tripId, requestId: directReq, status: 'applied' },
    });
    expect(uploadDocs.get(directId)?.status).toBe('committed');

    // Attach receipt to existing expense (direct + limit check).
    const attachId = await createUpload('receipt');
    const attachReq = randomUUID();
    const attached = await callTool(
      makeGrant(),
      'attach_expense_receipts',
      {
        tripId,
        requestId: attachReq,
        expenseId,
        baseCurrency: 'TWD',
        expectedRevision: expenseRevision,
        uploadIds: [attachId],
      },
      vi.fn()
    );
    expect(attached).toMatchObject({
      structuredContent: { tripId, requestId: attachReq, status: 'applied' },
    });
    expect(mocks.attachExpenseReceipts).toHaveBeenCalledTimes(1);
    expect(uploadDocs.get(attachId)?.status).toBe('committed');

    // Exceeding 10 receipts on an existing expense returns ATTACHMENT_LIMIT.
    expenseDocs.set(expenseId, {
      _id: new mongo.ObjectId(expenseId),
      trip: new mongo.ObjectId(tripId),
      baseCurrency: 'TWD',
      attachments: Array.from({ length: 10 }, (_, i) => ({ key: `receipts/${tripId}/${i}.jpg` })),
    });
    const extraId = await createUpload('receipt');
    expect(
      await callTool(makeGrant(), 'propose_expense_receipts', {
        tripId,
        requestId: randomUUID(),
        expenseId,
        baseCurrency: 'TWD',
        expectedRevision: expenseRevision,
        uploadIds: [extraId],
      })
    ).toMatchObject({ structuredContent: { error: 'ATTACHMENT_LIMIT' } });
  });
});

describe('itinerary attachments and expiry cleanup', () => {
  it('replays duplicate itinerary requests and only signs attachments for pending days', async () => {
    const ids = await Promise.all([createUpload('itinerary'), createUpload('itinerary')]);
    const proposal = {
      tripId,
      requestId: randomUUID(),
      expectedStartDate: '2027-01-10',
      expectedEndDate: '2027-01-15',
      days: ids.map((uploadId, i) => ({
        kind: 'append',
        date: '2027-01-1' + (2 + i),
        expectedDay: null,
        dayTitle: 'Hotel',
        activities: [
          { title: 'Resort', type: 'accommodation', time: '15:00', uploadIds: [uploadId] },
        ],
      })),
    };
    const submit = () => callTool(makeGrant(), 'propose_itinerary', proposal);
    const [first, retry] = await Promise.all([submit(), submit()]);
    expect(first).toMatchObject({ structuredContent: { status: 'pending' } });
    expect(retry).toEqual(first);
    expect(itineraryDrafts.size).toBe(1);
    const [draft] = itineraryDrafts.values();
    const form = new FormData();
    form.set('decision', 'discard');
    await decideItinerary(
      db,
      {
        actorId,
        tripId,
        id: draft._id,
        operationId: draft.operationId,
        date: proposal.days[0].date,
      },
      form
    );
    expect(uploadDocs.get(ids[0])?.status).toBe('retired');
    expect(uploadDocs.get(ids[1])?.status).toBe('reserved');
    const review = await itineraryReview(db, actorId, draft._id);
    expect(review?.attachments.map((a) => a.uploadId)).toEqual([ids[1]]);
    expect(mocks.presignGet).toHaveBeenCalledTimes(1);
    draft.expiresAt = new Date(0);
    expect((await itineraryReview(db, actorId, draft._id))?.attachments).toEqual([]);
    expect(mocks.presignGet).toHaveBeenCalledTimes(1);
  });

  it('attaches PDF tickets in batch itinerary edits and per-day appends, rejecting cross-target uploads', async () => {
    mocks.headObject.mockResolvedValue({ size: 50000, contentType: 'application/pdf' });
    mocks.getObjectHeadBytes.mockResolvedValue(PDF_BYTES);

    const ticketId = (
      (await callTool(makeGrant(), 'prepare_attachment_upload', {
        tripId,
        requestId: randomUUID(),
        target: 'itinerary',
        contentType: 'application/pdf',
        size: 50000,
        fileName: 'boarding-pass.pdf',
      })) as { structuredContent: { uploadId: string } }
    ).structuredContent.uploadId;

    // Receipt upload cannot be used on itinerary.
    const receiptId = (
      (await callTool(makeGrant(), 'prepare_attachment_upload', {
        tripId,
        requestId: randomUUID(),
        target: 'receipt',
        contentType: 'application/pdf',
        size: 50000,
      })) as { structuredContent: { uploadId: string } }
    ).structuredContent.uploadId;
    expect(
      await callTool(makeGrant(), 'propose_itinerary_edits', {
        tripId,
        requestId: randomUUID(),
        expectedStartDate: '2027-01-10',
        expectedEndDate: '2027-01-15',
        edits: [
          {
            date: '2027-01-11',
            expectedDay: { id: dayId, revision: 1 },
            changes: [
              {
                kind: 'update',
                activityId,
                expectedActivityRevision: 0,
                uploadIds: [receiptId],
              },
            ],
          },
        ],
      })
    ).toMatchObject({ structuredContent: { error: 'UPLOAD_NOT_FOUND' } });

    // Attach ticket PDF to an existing flight activity via direct edit_itinerary.
    const editReq = randomUUID();
    const edited = await callTool(makeGrant(), 'edit_itinerary', {
      tripId,
      requestId: editReq,
      expectedStartDate: '2027-01-10',
      expectedEndDate: '2027-01-15',
      edits: [
        {
          date: '2027-01-11',
          expectedDay: { id: dayId, revision: 1 },
          changes: [
            {
              kind: 'update',
              activityId,
              expectedActivityRevision: 0,
              uploadIds: [ticketId],
            },
          ],
        },
      ],
    });
    expect(edited).toMatchObject({
      structuredContent: {
        tripId,
        requestId: editReq,
        status: 'applied',
        ticketReceipts: [
          { uploadId: ticketId, activityId, attachmentId: expect.stringMatching(/^t_[\w-]{43}$/) },
        ],
      },
    });
    expect(mocks.writeEdits).toHaveBeenCalledTimes(1);
    const writtenPlan = mocks.writeEdits.mock.calls[0][3];
    expect(writtenPlan.days[0].activities[0].confirmationCode).toBe('PNR123');
    expect(writtenPlan.days[0].activities[0].attachments).toHaveLength(1);
    expect(uploadDocs.get(ticketId)?.status).toBe('committed');

    // Append new day with ticket PDF draft and confirm via Web review.
    const hotelTicketId = (
      (await callTool(makeGrant(), 'prepare_attachment_upload', {
        tripId,
        requestId: randomUUID(),
        target: 'itinerary',
        contentType: 'application/pdf',
        size: 50000,
        fileName: 'hotel.pdf',
      })) as { structuredContent: { uploadId: string } }
    ).structuredContent.uploadId;
    const appendDraft = (
      (await callTool(makeGrant(), 'propose_itinerary', {
        tripId,
        requestId: randomUUID(),
        expectedStartDate: '2027-01-10',
        expectedEndDate: '2027-01-15',
        days: [
          {
            kind: 'append',
            date: '2027-01-12',
            expectedDay: null,
            dayTitle: 'Hotel Check-in',
            activities: [
              { title: 'Resort', type: 'accommodation', time: '15:00', uploadIds: [hotelTicketId] },
            ],
          },
        ],
      })) as { structuredContent: { draftId: string } }
    ).structuredContent;
    const review = await itineraryReview(db, actorId, appendDraft.draftId);
    expect(review?.attachments).toHaveLength(1);
    const form = new FormData();
    form.set('decision', 'apply');
    form.set('dayTitle:0', 'Hotel Check-in');
    form.set('title:0', 'Resort');
    form.set('location:0', '');
    form.set('time:0', '15:00');
    form.set('endTime:0', '');
    form.set('endDate:0', '');
    expect(
      await decideItinerary(
        db,
        {
          actorId,
          tripId,
          id: appendDraft.draftId,
          operationId: review!.operationId,
          date: '2027-01-12',
        },
        form
      )
    ).toBe('applied');
    expect(mocks.appendImportDay).toHaveBeenCalledWith(
      db,
      expect.objectContaining({
        day: expect.objectContaining({
          activities: [
            expect.objectContaining({
              attachments: [
                expect.objectContaining({ contentType: 'application/pdf', size: 50000 }),
              ],
            }),
          ],
        }),
      }),
      expect.any(Object),
      expect.any(Function)
    );
    expect(uploadDocs.get(hotelTicketId)?.status).toBe('committed');
  });

  it('expires abandoned and stale reserved uploads in cron cleanup', async () => {
    const expiredId = 'u_' + 'x'.repeat(43);
    const liveId = 'u_' + 'y'.repeat(43);
    const now = new Date();
    uploadDocs.set(expiredId, {
      _id: expiredId,
      actorId,
      grantId,
      clientId: 'muse',
      tripId,
      requestId: randomUUID(),
      target: 'receipt',
      key: `receipts/${tripId}/stale.jpg`,
      contentType: 'image/jpeg',
      size: 1000,
      status: 'pending',
      createdAt: new Date(now.getTime() - 3600_000),
      expiresAt: new Date(now.getTime() - 60_000),
      purgeAt: new Date(now.getTime() + 86400_000),
    });
    uploadDocs.set(liveId, {
      _id: liveId,
      actorId,
      grantId,
      clientId: 'muse',
      tripId,
      requestId: randomUUID(),
      target: 'receipt',
      key: `receipts/${tripId}/live.jpg`,
      contentType: 'image/jpeg',
      size: 1000,
      status: 'pending',
      createdAt: now,
      expiresAt: new Date(now.getTime() + 1800_000),
      purgeAt: new Date(now.getTime() + 86400_000),
    });
    mocks.retireUnreferencedBlobs.mockImplementationOnce(
      async (_db, _session, _trip, _keys, operation) => {
        const limits = operation();
        expect(limits.session).toBe(session);
        expect(limits.signal).toBeInstanceOf(AbortSignal);
        expect(limits.maxTimeMS).toBeGreaterThan(0);
        expect(limits.maxTimeMS).toBeLessThanOrEqual(20_000);
        return [];
      }
    );
    expect(await expireMcpAttachmentUploads(db, { now })).toBe(1);
    expect(uploadDocs.get(expiredId)?.status).toBe('retired');
    expect(uploadDocs.get(liveId)?.status).toBe('pending');
    expect(mocks.retireUnreferencedBlobs).toHaveBeenCalledWith(
      db,
      session,
      tripId,
      [`receipts/${tripId}/stale.jpg`],
      expect.any(Function)
    );
  });
});

it('keeps signed uploads but neither advertises nor executes the retired native import', async () => {
  const grant = makeGrant();
  const tools = listTools(grant);
  expect(tools.map((tool) => tool.name)).toContain('prepare_attachment_upload');
  expect(JSON.stringify(tools)).not.toMatch(/import_chatgpt_attachment|openai\/fileParams/);
  expect(await callTool(grant, 'import_chatgpt_attachment', {})).toBeNull();
});

describe('independent itinerary batch appends with live calendar and grant checks', () => {
  const makeDay = (date: string, time = '08:00') => ({
    requestId: randomUUID(),
    date,
    expectedDay: null,
    dayTitle: 'Arrival',
    activities: [{ title: 'Breakfast', type: 'food', time }],
  });
  const batch = (days: object[]) => ({
    tripId,
    expectedStartDate: '2027-01-10',
    expectedEndDate: '2027-01-15',
    days,
  });
  const run = (days: object[], direct = true) =>
    callTool(
      makeGrant(),
      direct ? 'append_itinerary_batch' : 'propose_itinerary_batch',
      batch(days)
    );
  it('returns separate review URLs with overnight warnings and per-day status, without writing', async () => {
    const first = makeDay('2027-01-12', '23:00');
    const second = makeDay('2027-01-13', '00:30');
    Object.assign(first.activities[0], { endTime: '01:00', endDayOffset: 1 });
    const input = [first, second];
    const result = await run(input, false);
    expect(result?.structuredContent).toMatchObject({
      status: 'pending',
      results: input.map(({ requestId, date }) => ({
        requestId,
        date,
        status: 'pending',
        reviewUrl: expect.stringContaining(issuer),
        days: [{ date, overlap: true }],
      })),
    });
    const [draft, other] = itineraryDrafts.values();
    expect(draft._id).not.toBe(other._id);
    const form = new FormData();
    form.set('decision', 'discard');
    expect(
      await decideItinerary(
        db,
        { actorId, tripId, id: draft._id, operationId: draft.operationId, date: first.date },
        form
      )
    ).toBe('discarded');
    expect((await run(input, false))?.structuredContent).toMatchObject({
      status: 'partial',
      results: [{ status: 'discarded' }, { status: 'pending' }],
    });
    expect((await run(input))?.structuredContent).toMatchObject({
      results: input.map(() => ({ error: 'REQUEST_ID_REUSED' })),
    });
    expect(mocks.appendImportDay).not.toHaveBeenCalled();
  });
  it('retries only unsuccessful dates without duplicating successful tickets or days', async () => {
    const ticket = await createUpload('itinerary');
    const first = makeDay('2027-01-12');
    Object.assign(first.activities[0], { uploadIds: [ticket] });
    const stale = makeDay('2027-01-11');
    const last = makeDay('2027-01-14');
    const days = [first, stale, last];
    const result = await run(days);
    expect(result?.structuredContent).toMatchObject({
      status: 'partial',
      results: [
        {
          status: 'applied',
          date: first.date,
          requestId: first.requestId,
          ticketReceipts: [{ uploadId: ticket, attachmentId: expect.stringMatching(/^t_/) }],
        },
        { status: 'conflict', date: stale.date, error: 'RESOURCE_CHANGED' },
        { status: 'applied', date: last.date, requestId: last.requestId },
      ],
    });
    expect(await run(days)).toEqual(result);
    expect(uploadDocs.get(ticket)?.status).toBe('committed');
    expect(mocks.appendImportDay).toHaveBeenCalledTimes(2);
    const fixed = {
      ...stale,
      dayTitle: undefined,
      requestId: randomUUID(),
      expectedDay: { id: dayId, revision: 1 },
    };
    expect((await run([fixed]))?.structuredContent).toMatchObject({ status: 'applied' });
    expect(mocks.appendImportDay).toHaveBeenCalledTimes(3);
    expect((await run([{ ...last, dayTitle: 'Changed' }]))?.structuredContent).toMatchObject({
      results: [{ error: 'REQUEST_ID_REUSED' }],
    });
  });
  it('rechecks earlier overnight commits before appending the next date', async () => {
    const first = makeDay('2027-01-12', '23:00');
    Object.assign(first.activities[0], { endTime: '02:00', endDayOffset: 1 });
    mocks.appendImportDay.mockImplementationOnce(async (_db, { day }) => {
      const _id = new mongo.ObjectId();
      itineraryDays.set(_id.toString(), {
        _id,
        trip: new mongo.ObjectId(tripId),
        dayNumber: 3,
        revision: 1,
        activities: day.activities,
      });
      return { status: 'success', date: day.date, addedActivities: 1 };
    });
    const days = [first, makeDay('2027-01-13', '01:00'), makeDay('2027-01-14')];
    const result = await run(days);
    expect(result?.structuredContent).toMatchObject({
      status: 'partial',
      results: [
        { status: 'applied' },
        { status: 'conflict', error: 'ITINERARY_OVERLAP' },
        { status: 'applied' },
      ],
    });
    expect(await run(days)).toEqual(result);
    expect(mocks.appendImportDay).toHaveBeenCalledTimes(2);
  });
  it('rejects repeated dates or IDs before writes and limits appends to admins', async () => {
    const first = makeDay('2027-01-12');
    const second = makeDay('2027-01-13');
    for (const days of [
      [first, { ...second, date: first.date }],
      [first, { ...second, requestId: first.requestId }],
    ]) {
      expect(await run(days)).toMatchObject({
        isError: true,
        structuredContent: { error: 'INVALID_BATCH' },
      });
    }
    isAdmin = false;
    expect(await run([first, second])).toMatchObject({
      isError: true,
      structuredContent: { results: [{ error: 'NOT_FOUND' }, { error: 'NOT_FOUND' }] },
    });
    expect(mocks.appendImportDay).not.toHaveBeenCalled();
    expect(itineraryDrafts.size).toBe(0);
  });
  it('preserves an unknown outcome on a failed day and reuses its operation ID on retry', async () => {
    const days = [makeDay('2027-01-12'), makeDay('2027-01-13')];
    mocks.appendImportDay.mockRejectedValueOnce(new Error('timeout'));
    expect((await run(days))?.structuredContent).toMatchObject({
      status: 'partial',
      results: [{ status: 'unknown', error: 'WRITE_FAILED' }, { status: 'applied' }],
    });
    expect((await run(days))?.structuredContent).toMatchObject({ status: 'applied' });
    expect(mocks.appendImportDay).toHaveBeenCalledTimes(3);
    expect(mocks.appendImportDay.mock.calls[2][1].operationId).toBe(
      mocks.appendImportDay.mock.calls[0][1].operationId
    );
  });
});

it('binds each encrypted booking reference to its draft and position without mutating the request', () => {
  const day = '2027-01-01';
  const request = {
    tripId,
    requestId: randomUUID(),
    expectedStartDate: day,
    expectedEndDate: day,
    days: [
      {
        kind: 'append',
        date: day,
        expectedDay: null,
        dayTitle: 'Arrival',
        activities: [
          { title: 'Outbound', type: 'flight', confirmationCode: 'AB1234' },
          { title: 'Transfer', type: 'flight', confirmationCode: 'CD5678' },
        ],
      },
    ],
  } satisfies ItineraryProposal;
  const sealed = transformDraftCodes(request, 'first', 'seal');
  expect(JSON.stringify(sealed)).not.toMatch(/AB1234|CD5678/);
  expect(transformDraftCodes(request, 'first', 'seal')).not.toEqual(sealed);
  expect(transformDraftCodes(sealed, 'first', 'open')).toEqual(request);
  expect(() => transformDraftCodes(sealed, 'other', 'open')).toThrow();
  const codes = sealed.days[0].activities;
  codes[0].confirmationCode = codes[1].confirmationCode;
  expect(() => transformDraftCodes(sealed, 'first', 'open')).toThrow();
  expect(request.days[0].activities[0].confirmationCode).toBe('AB1234');
});
