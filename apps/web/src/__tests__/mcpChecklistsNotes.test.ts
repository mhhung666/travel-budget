// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { mongo } from 'mongoose';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OAuthGrant } from '@/lib/mcp/access';
import { recentActivity } from '@/lib/mcp/activity';
import { activityDetail } from '@/lib/mcp/activityDetail';
import { assigneeChange } from '@/lib/mcp/checklistProposal';
import { checklistReview, decideChecklist } from '@/lib/mcp/checklistDrafts';
import { decideNote, noteReview } from '@/lib/mcp/noteDrafts';
import { callTool, listTools } from '@/lib/mcp/tools';

const mocks = vi.hoisted(() => ({
  db: null as unknown as mongo.Db,
}));

vi.mock('@/lib/mongodb', () => ({
  dbConnect: vi.fn(async () => ({ connection: { db: mocks.db } })),
}));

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
  if (Array.isArray(doc)) return doc.flatMap((item) => getPathValues(item, parts));
  const [head, ...rest] = parts;
  const next = (doc as Record<string, unknown>)[head];
  if (rest.length === 0) return next === undefined ? [] : [next];
  return getPathValues(next, rest);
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
          setPath(doc, k, ((getPathValues(doc, k.split('.'))[0] as number | undefined) ?? 0) + v);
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
              const av = getPathValues(a, field.split('.'))[0];
              const bv = getPathValues(b, field.split('.'))[0];
              const an =
                typeof av === 'boolean'
                  ? av
                    ? 1
                    : 0
                  : av instanceof Date
                    ? av.getTime()
                    : av instanceof mongo.ObjectId
                      ? av.toHexString()
                      : ((av as number | string) ?? '');
              const bn =
                typeof bv === 'boolean'
                  ? bv
                    ? 1
                    : 0
                  : bv instanceof Date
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
          setPath(doc, k, ((getPathValues(doc, k.split('.'))[0] as number | undefined) ?? 0) + v);
      }
      return { matchedCount: 1, modifiedCount: 1 };
    },
  });

  const db = {
    client: { withSession: async <T>(fn: (s: typeof session) => Promise<T>) => fn(session) },
    collection: (name: string) => makeCollection(name),
  } as unknown as mongo.Db;

  return { db };
}

describe('P20 trip checklists & shared notes MCP integration', () => {
  const secret = 'test-secret-012345678901234567890123456789';
  const aliceObj = new mongo.ObjectId();
  const bobObj = new mongo.ObjectId();
  const outsiderObj = new mongo.ObjectId();
  const tripObj = new mongo.ObjectId();

  const aliceId = aliceObj.toString();
  const bobId = bobObj.toString();
  const outsiderId = outsiderObj.toString();
  const tripId = tripObj.toString();

  const clientId = 'client_p20';
  const aliceGrantId = 'g_' + 'a'.repeat(43);
  const bobGrantId = 'g_' + 'b'.repeat(43);

  let db: mongo.Db;
  const origSecret = process.env.JWT_SECRET;
  const origMongo = process.env.MONGODB_URI;
  const origAppUrl = process.env.APP_URL;
  const origClients = process.env.MCP_OAUTH_CLIENTS;

  const isToolError = (res: Awaited<ReturnType<typeof callTool>>) =>
    !!res && 'isError' in res && res.isError === true;

  beforeEach(async () => {
    process.env.JWT_SECRET = secret;
    process.env.MONGODB_URI = 'mongodb://localhost/test';
    process.env.APP_URL = 'https://trip.example.com';
    process.env.MCP_OAUTH_CLIENTS = JSON.stringify([
      { id: clientId, name: 'Muse', redirectUris: ['https://muse.example.com/cb'] },
    ]);
    db = createMemoryDb().db;
    mocks.db = db;

    await db.collection('users').insertOne({
      _id: aliceObj,
      displayName: 'Alice',
      isVirtual: false,
      authVersion: 1,
    });
    await db.collection('users').insertOne({
      _id: bobObj,
      displayName: 'Bob',
      isVirtual: false,
      authVersion: 1,
    });
    await db.collection('users').insertOne({
      _id: outsiderObj,
      displayName: 'Outsider',
      isVirtual: false,
      authVersion: 1,
    });
    await db.collection('trips').insertOne({
      _id: tripObj,
      name: 'Kyoto',
      baseCurrency: 'JPY',
      members: [
        { user: aliceObj, role: 'admin', joinedAt: new Date('2026-01-01') },
        { user: bobObj, role: 'member', joinedAt: new Date('2026-01-02') },
      ],
    });
  });

  afterEach(() => {
    process.env.JWT_SECRET = origSecret;
    process.env.MONGODB_URI = origMongo;
    process.env.APP_URL = origAppUrl;
    process.env.MCP_OAUTH_CLIENTS = origClients;
  });

  async function seedGrant(
    grantId: string,
    actorId: string,
    scopes: OAuthGrant['trips'][number]['scopes']
  ): Promise<OAuthGrant> {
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
    return {
      actorId,
      clientId,
      grantId,
      trips: [{ tripId, scopes: [...scopes] }],
    };
  }

  it('authorizes checklists and notes independently and allows non-admin members when granted', async () => {
    const checklistOnly = await seedGrant(aliceGrantId, aliceId, [
      'checklists:read',
      'checklists:draft',
      'checklists:write',
    ]);
    const notesOnly = await seedGrant(bobGrantId, bobId, [
      'notes:read',
      'notes:draft',
      'notes:write',
    ]);

    expect(listTools(checklistOnly).map((t) => t.name)).toEqual(
      expect.arrayContaining([
        'list_checklists',
        'propose_checklist',
        'create_checklist',
        'propose_checklist_update',
        'update_checklist',
      ])
    );
    expect(listTools(checklistOnly).map((t) => t.name)).not.toEqual(
      expect.arrayContaining(['list_notes', 'propose_note', 'create_note'])
    );

    expect(listTools(notesOnly).map((t) => t.name)).toEqual(
      expect.arrayContaining([
        'list_notes',
        'propose_note',
        'create_note',
        'propose_note_update',
        'update_note',
      ])
    );
    expect(listTools(notesOnly).map((t) => t.name)).not.toEqual(
      expect.arrayContaining(['list_checklists', 'propose_checklist', 'create_checklist'])
    );

    const blockedNotesRead = await callTool(checklistOnly, 'list_notes', { tripId });
    expect(isToolError(blockedNotesRead)).toBe(true);
    expect(blockedNotesRead?.structuredContent).toMatchObject({ error: 'NOT_FOUND' });

    const blockedChecklistRead = await callTool(notesOnly, 'list_checklists', { tripId });
    expect(isToolError(blockedChecklistRead)).toBe(true);
    expect(blockedChecklistRead?.structuredContent).toMatchObject({ error: 'NOT_FOUND' });

    // Non-admin member Bob CAN read and directly create a note when granted
    const bobReadNotes = await callTool(notesOnly, 'list_notes', { tripId });
    expect(isToolError(bobReadNotes)).toBe(false);
    const notesRev = (bobReadNotes?.structuredContent as { revision: string }).revision;
    const bobNote = await callTool(notesOnly, 'create_note', {
      tripId,
      requestId: randomUUID(),
      expectedRevision: notesRev,
      text: 'Member note from Bob',
    });
    expect(isToolError(bobNote)).toBe(false);
    expect(bobNote?.structuredContent).toMatchObject({ status: 'applied' });

    // Non-member outsider with a forged grant cannot access either resource
    const outsiderGrant = await seedGrant('g_' + 'c'.repeat(43), outsiderId, [
      'checklists:read',
      'notes:read',
    ]);
    expect(
      (await callTool(outsiderGrant, 'list_checklists', { tripId }))?.structuredContent
    ).toMatchObject({
      error: 'NOT_FOUND',
    });
    expect(
      (await callTool(outsiderGrant, 'list_notes', { tripId }))?.structuredContent
    ).toMatchObject({
      error: 'NOT_FOUND',
    });
  });

  it('enforces packing per-member checks vs todo/shopping shared checks, assignees, Web review, conflicts, and revocation', async () => {
    const alice = await seedGrant(aliceGrantId, aliceId, [
      'checklists:read',
      'checklists:draft',
      'checklists:write',
    ]);
    const bob = await seedGrant(bobGrantId, bobId, [
      'checklists:read',
      'checklists:draft',
      'checklists:write',
    ]);

    const passportId = new mongo.ObjectId();
    const packingId = new mongo.ObjectId();
    const wifiId = new mongo.ObjectId();
    const todoId = new mongo.ObjectId();
    const snacksId = new mongo.ObjectId();
    const shoppingId = new mongo.ObjectId();

    await db.collection('checklists').insertOne({
      _id: packingId,
      trip: tripObj,
      title: 'Packing',
      kind: 'packing',
      items: [{ _id: passportId, text: 'Passport', doneBy: [], assignee: null }],
      createdBy: aliceObj,
      createdAt: new Date('2026-06-01T01:00:00.000Z'),
    });
    await db.collection('checklists').insertOne({
      _id: todoId,
      trip: tripObj,
      title: 'Pre-trip',
      kind: 'todo',
      items: [{ _id: wifiId, text: 'Rent Pocket Wi-Fi', doneBy: [], assignee: null }],
      createdBy: aliceObj,
      createdAt: new Date('2026-06-01T02:00:00.000Z'),
    });
    await db.collection('checklists').insertOne({
      _id: shoppingId,
      trip: tripObj,
      title: 'Duty Free',
      kind: 'shopping',
      items: [{ _id: snacksId, text: 'Matcha KitKat', doneBy: [], assignee: null }],
      createdBy: aliceObj,
      createdAt: new Date('2026-06-01T03:00:00.000Z'),
    });

    type ListPayload = {
      revision: string;
      checklists: {
        id: string;
        title: string;
        kind: string;
        revision: string;
        items: {
          id: string;
          text: string;
          done: boolean;
          doneCount: number;
          assigneeId: string | null;
          assigneeName: string | null;
        }[];
      }[];
    };

    const readAs = async (grant: OAuthGrant) => {
      const res = await callTool(grant, 'list_checklists', { tripId });
      expect(isToolError(res)).toBe(false);
      return res!.structuredContent as unknown as ListPayload;
    };

    // 1. Packing: Alice checks Passport -> Alice sees done=true (doneCount 1), Bob still sees done=false (doneCount 1)
    let aliceList = await readAs(alice);
    const packingRev0 = aliceList.checklists.find((c) => c.kind === 'packing')!.revision;
    const alicePackCheck = await callTool(alice, 'update_checklist', {
      tripId,
      checklistId: packingId.toString(),
      requestId: randomUUID(),
      expectedRevision: packingRev0,
      updateItems: [{ itemId: passportId.toString(), done: true }],
    });
    expect(isToolError(alicePackCheck)).toBe(false);

    aliceList = await readAs(alice);
    let bobList = await readAs(bob);
    expect(aliceList.checklists.find((c) => c.kind === 'packing')!.items[0]).toMatchObject({
      done: true,
      doneCount: 1,
    });
    expect(bobList.checklists.find((c) => c.kind === 'packing')!.items[0]).toMatchObject({
      done: false,
      doneCount: 1,
    });

    // Reject assigning someone on a packing list
    const packingAssign = await callTool(alice, 'update_checklist', {
      tripId,
      checklistId: packingId.toString(),
      requestId: randomUUID(),
      expectedRevision: aliceList.checklists.find((c) => c.kind === 'packing')!.revision,
      addItems: [{ text: 'Toothbrush', assigneeId: bobId }],
    });
    expect(isToolError(packingAssign)).toBe(true);
    expect(packingAssign?.structuredContent).toMatchObject({ error: 'INVALID_ARGUMENTS' });

    // Bob checks Passport -> doneCount becomes 2, then Alice unchecks -> Bob still done=true!
    const bobPackCheck = await callTool(bob, 'update_checklist', {
      tripId,
      checklistId: packingId.toString(),
      requestId: randomUUID(),
      expectedRevision: bobList.checklists.find((c) => c.kind === 'packing')!.revision,
      updateItems: [{ itemId: passportId.toString(), done: true }],
    });
    expect(isToolError(bobPackCheck)).toBe(false);
    aliceList = await readAs(alice);
    expect(aliceList.checklists.find((c) => c.kind === 'packing')!.items[0]).toMatchObject({
      done: true,
      doneCount: 2,
    });

    const alicePackUncheck = await callTool(alice, 'update_checklist', {
      tripId,
      checklistId: packingId.toString(),
      requestId: randomUUID(),
      expectedRevision: aliceList.checklists.find((c) => c.kind === 'packing')!.revision,
      updateItems: [{ itemId: passportId.toString(), done: false }],
    });
    expect(isToolError(alicePackUncheck)).toBe(false);
    aliceList = await readAs(alice);
    bobList = await readAs(bob);
    expect(aliceList.checklists.find((c) => c.kind === 'packing')!.items[0]).toMatchObject({
      done: false,
      doneCount: 1,
    });
    expect(bobList.checklists.find((c) => c.kind === 'packing')!.items[0]).toMatchObject({
      done: true,
      doneCount: 1,
    });

    // 2. Todo: Alice assigns to Bob and checks -> Bob sees done=true & assigneeName='Bob'; rejects outsider assignee
    const todoRev0 = aliceList.checklists.find((c) => c.kind === 'todo')!.revision;
    const badAssignee = await callTool(alice, 'update_checklist', {
      tripId,
      checklistId: todoId.toString(),
      requestId: randomUUID(),
      expectedRevision: todoRev0,
      updateItems: [{ itemId: wifiId.toString(), assigneeId: outsiderId }],
    });
    expect(isToolError(badAssignee)).toBe(true);
    expect(badAssignee?.structuredContent).toMatchObject({ error: 'INVALID_ARGUMENTS' });

    const todoAssignAndCheck = await callTool(alice, 'update_checklist', {
      tripId,
      checklistId: todoId.toString(),
      requestId: randomUUID(),
      expectedRevision: todoRev0,
      updateItems: [{ itemId: wifiId.toString(), done: true, assigneeId: bobId }],
    });
    expect(isToolError(todoAssignAndCheck)).toBe(false);
    bobList = await readAs(bob);
    expect(bobList.checklists.find((c) => c.kind === 'todo')!.items[0]).toMatchObject({
      done: true,
      doneCount: 1,
      assigneeId: bobId,
      assigneeName: 'Bob',
    });

    // Bob unchecks shared todo -> Alice sees done=false
    await callTool(bob, 'update_checklist', {
      tripId,
      checklistId: todoId.toString(),
      requestId: randomUUID(),
      expectedRevision: bobList.checklists.find((c) => c.kind === 'todo')!.revision,
      updateItems: [{ itemId: wifiId.toString(), done: false }],
    });
    aliceList = await readAs(alice);
    expect(aliceList.checklists.find((c) => c.kind === 'todo')!.items[0]).toMatchObject({
      done: false,
      doneCount: 0,
    });

    // 3. Shopping: shared completion, rejects assigneeId
    const shopRev0 = aliceList.checklists.find((c) => c.kind === 'shopping')!.revision;
    const badShopAssign = await callTool(alice, 'update_checklist', {
      tripId,
      checklistId: shoppingId.toString(),
      requestId: randomUUID(),
      expectedRevision: shopRev0,
      updateItems: [{ itemId: snacksId.toString(), assigneeId: bobId }],
    });
    expect(badShopAssign?.structuredContent).toMatchObject({ error: 'INVALID_ARGUMENTS' });
    await callTool(alice, 'update_checklist', {
      tripId,
      checklistId: shoppingId.toString(),
      requestId: randomUUID(),
      expectedRevision: shopRev0,
      updateItems: [{ itemId: snacksId.toString(), done: true }],
    });
    expect(
      (await readAs(bob)).checklists.find((c) => c.kind === 'shopping')!.items[0]
    ).toMatchObject({
      done: true,
    });

    // 4. Propose checklist create -> Web review edits title/items -> apply & verify audit
    aliceList = await readAs(alice);
    const createDraft = await callTool(alice, 'propose_checklist', {
      tripId,
      requestId: randomUUID(),
      expectedRevision: aliceList.revision,
      title: 'Documents',
      kind: 'todo',
      items: ['JR Pass', 'Insurance'],
    });
    expect(isToolError(createDraft)).toBe(false);
    const createDraftId = (createDraft?.structuredContent as { draftId: string }).draftId;
    const review = await checklistReview(db, aliceId, createDraftId);
    expect(review?.kind).toBe('todo');
    const createForm = new FormData();
    createForm.set('decision', 'apply');
    createForm.set(
      'proposal',
      JSON.stringify({ title: 'Travel Docs', items: ['JR Pass', 'VJW QR'] })
    );
    expect(
      await decideChecklist(
        db,
        { actorId: aliceId, tripId, id: createDraftId, operationId: review!.operationId },
        createForm
      )
    ).toBe('applied');
    expect((await readAs(alice)).checklists.some((c) => c.title === 'Travel Docs')).toBe(true);

    // 5. Concurrent edit conflict marks pending draft as conflict, and revoked grant aborts decideChecklist
    aliceList = await readAs(alice);
    const todoRevNow = aliceList.checklists.find((c) => c.kind === 'todo')!.revision;
    const conflictDraft = await callTool(alice, 'propose_checklist_update', {
      tripId,
      checklistId: todoId.toString(),
      requestId: randomUUID(),
      expectedRevision: todoRevNow,
      title: 'Pre-trip v2',
    });
    const conflictDraftId = (conflictDraft?.structuredContent as { draftId: string }).draftId;
    const conflictRev = await checklistReview(db, aliceId, conflictDraftId);
    // Bob concurrently renames the same checklist
    await callTool(bob, 'update_checklist', {
      tripId,
      checklistId: todoId.toString(),
      requestId: randomUUID(),
      expectedRevision: todoRevNow,
      title: 'Pre-trip by Bob',
    });
    const conflictForm = new FormData();
    conflictForm.set('decision', 'apply');
    conflictForm.set('proposal', JSON.stringify({ title: 'Pre-trip v2' }));
    expect(
      await decideChecklist(
        db,
        { actorId: aliceId, tripId, id: conflictDraftId, operationId: conflictRev!.operationId },
        conflictForm
      )
    ).toBe('conflict');

    // Revocation before confirmation aborts
    aliceList = await readAs(alice);
    const todoRevLatest = aliceList.checklists.find((c) => c.kind === 'todo')!.revision;
    const revokeDraft = await callTool(alice, 'propose_checklist_update', {
      tripId,
      checklistId: todoId.toString(),
      requestId: randomUUID(),
      expectedRevision: todoRevLatest,
      title: 'Should Be Blocked',
    });
    const revokeDraftId = (revokeDraft?.structuredContent as { draftId: string }).draftId;
    const revokeRev = await checklistReview(db, aliceId, revokeDraftId);
    await db
      .collection<{ _id: string } & Record<string, unknown>>('mcpoauthgrants')
      .updateOne({ _id: aliceGrantId }, { $set: { revokedAt: new Date() } });
    const revokeForm = new FormData();
    revokeForm.set('decision', 'apply');
    revokeForm.set('proposal', JSON.stringify({ title: 'Should Be Blocked' }));
    await expect(
      decideChecklist(
        db,
        { actorId: aliceId, tripId, id: revokeDraftId, operationId: revokeRev!.operationId },
        revokeForm
      )
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('hides note attachments, preserves them on edits, detects concurrent conflicts, aborts on revocation, and logs activity', async () => {
    const alice = await seedGrant(aliceGrantId, aliceId, [
      'notes:read',
      'notes:draft',
      'notes:write',
    ]);
    const bob = await seedGrant(bobGrantId, bobId, ['notes:read', 'notes:draft', 'notes:write']);

    const secretNoteId = new mongo.ObjectId();
    await db.collection('notes').insertOne({
      _id: secretNoteId,
      trip: tripObj,
      text: 'Arashiyama bamboo trail',
      createdBy: bobObj,
      authorName: 'Bob',
      attachments: [
        {
          key: `notes/${tripId}/SECRET-PHOTO.jpg`,
          contentType: 'image/jpeg',
          size: 12345,
          uploadedBy: bobObj,
          uploadedAt: new Date('2026-06-01T01:00:00.000Z'),
        },
      ],
      pinned: true,
      plannedAt: null,
      plannedDayNumber: null,
      createdAt: new Date('2026-06-01T01:00:00.000Z'),
      updatedAt: new Date('2026-06-01T01:00:00.000Z'),
    });

    const list1 = await callTool(alice, 'list_notes', { tripId });
    expect(isToolError(list1)).toBe(false);
    expect(JSON.stringify(list1)).not.toMatch(/attachments|SECRET-PHOTO/);

    const notesData = list1!.structuredContent as unknown as {
      revision: string;
      notes: { id: string; text: string; pinned: boolean; revision: string }[];
    };
    const targetRev = notesData.notes.find((n) => n.id === secretNoteId.toString())!.revision;

    // Web review note edit preserves attachments untouched in DB
    const editDraft = await callTool(alice, 'propose_note_update', {
      tripId,
      noteId: secretNoteId.toString(),
      requestId: randomUUID(),
      expectedRevision: targetRev,
      text: 'Arashiyama bamboo trail + Tenryu-ji',
      pinned: false,
    });
    expect(isToolError(editDraft)).toBe(false);
    const editDraftId = (editDraft?.structuredContent as { draftId: string }).draftId;
    const review = await noteReview(db, aliceId, editDraftId);
    expect(review?.before).toMatchObject({ text: 'Arashiyama bamboo trail', pinned: true });

    const editForm = new FormData();
    editForm.set('decision', 'apply');
    editForm.set(
      'proposal',
      JSON.stringify({ text: 'Arashiyama + Tenryu-ji (confirmed)', pinned: false })
    );
    expect(
      await decideNote(
        db,
        { actorId: aliceId, tripId, id: editDraftId, operationId: review!.operationId },
        editForm
      )
    ).toBe('applied');

    const stored = await db.collection('notes').findOne({ _id: secretNoteId });
    expect(stored?.text).toBe('Arashiyama + Tenryu-ji (confirmed)');
    expect(stored?.pinned).toBe(false);
    expect(stored?.attachments).toHaveLength(1);
    expect((stored?.attachments as { key: string }[])[0].key).toBe(
      `notes/${tripId}/SECRET-PHOTO.jpg`
    );

    // Activity history includes notes entry
    const activities = await recentActivity(db, aliceId, [aliceGrantId], { feature: 'notes' });
    expect(activities).toHaveLength(1);
    const detail = await activityDetail(db, aliceId, { source: 'note', id: editDraftId });
    expect(detail?.changes).toEqual([
      {
        field: 'noteText',
        before: 'Arashiyama bamboo trail',
        after: 'Arashiyama + Tenryu-ji (confirmed)',
      },
      { field: 'notePinned', before: 1, after: 0 },
    ]);

    // Stale revision conflict when Bob updates concurrently
    const list2 = (await callTool(alice, 'list_notes', { tripId }))!
      .structuredContent as unknown as {
      notes: { id: string; revision: string }[];
    };
    const revAfterEdit = list2.notes.find((n) => n.id === secretNoteId.toString())!.revision;
    const conflictNoteDraft = await callTool(alice, 'propose_note_update', {
      tripId,
      noteId: secretNoteId.toString(),
      requestId: randomUUID(),
      expectedRevision: revAfterEdit,
      pinned: true,
    });
    const conflictId = (conflictNoteDraft?.structuredContent as { draftId: string }).draftId;
    const conflictRev = await noteReview(db, aliceId, conflictId);
    await callTool(bob, 'update_note', {
      tripId,
      noteId: secretNoteId.toString(),
      requestId: randomUUID(),
      expectedRevision: revAfterEdit,
      text: 'Bob concurrent edit',
    });
    const conflictForm = new FormData();
    conflictForm.set('decision', 'apply');
    conflictForm.set('proposal', JSON.stringify({ pinned: true }));
    expect(
      await decideNote(
        db,
        { actorId: aliceId, tripId, id: conflictId, operationId: conflictRev!.operationId },
        conflictForm
      )
    ).toBe('conflict');

    // Revocation before confirmation aborts
    const list3 = (await callTool(alice, 'list_notes', { tripId }))!
      .structuredContent as unknown as {
      notes: { id: string; revision: string }[];
    };
    const revLatest = list3.notes.find((n) => n.id === secretNoteId.toString())!.revision;
    const revDraft = await callTool(alice, 'propose_note_update', {
      tripId,
      noteId: secretNoteId.toString(),
      requestId: randomUUID(),
      expectedRevision: revLatest,
      text: 'Blocked after revoke',
    });
    const revDraftId = (revDraft?.structuredContent as { draftId: string }).draftId;
    const revReview = await noteReview(db, aliceId, revDraftId);
    await db
      .collection<{ _id: string } & Record<string, unknown>>('mcpoauthgrants')
      .updateOne({ _id: aliceGrantId }, { $set: { revokedAt: new Date() } });
    const revokeForm = new FormData();
    revokeForm.set('decision', 'apply');
    revokeForm.set('proposal', JSON.stringify({ text: 'Blocked after revoke' }));
    await expect(
      decideNote(
        db,
        { actorId: aliceId, tripId, id: revDraftId, operationId: revReview!.operationId },
        revokeForm
      )
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('uses a longer ID suffix if both name and last six digits match', () => {
    const beforeId = '0'.repeat(17) + 'a123456';
    const afterId = '0'.repeat(17) + 'b123456';
    expect(
      assigneeChange({ assigneeId: beforeId, assigneeName: 'Bob' }, afterId, { [afterId]: 'Bob' })
    ).toEqual({
      before: 'Bob · a123456',
      after: 'Bob · b123456',
    });
  });

  it('caps pages at 20 rows and rejects a modified continuation offset', async () => {
    const alice = await seedGrant(aliceGrantId, aliceId, ['notes:read']);
    for (let i = 0; i < 21; i++) {
      await db.collection('notes').insertOne({
        _id: new mongo.ObjectId(),
        trip: tripObj,
        text: String(i),
        createdBy: aliceObj,
        createdAt: new Date(1700000000000 + i),
      });
    }
    const first = (await callTool(alice, 'list_notes', { tripId }))!
      .structuredContent as unknown as { nextCursor: string; notes: unknown[] };
    expect(first.notes).toHaveLength(20);
    const cursor = first.nextCursor;
    expect(
      (await callTool(alice, 'list_notes', { tripId, cursor }))?.structuredContent
    ).toMatchObject({
      notes: [{ text: '0' }],
      nextCursor: null,
    });
    expect(
      (await callTool(alice, 'list_notes', { tripId, cursor: cursor.replace(/^\d+/, '1') }))
        ?.structuredContent
    ).toMatchObject({
      error: 'RESOURCE_CHANGED',
    });
  });

  it.each(['checklists', 'notes'] as const)(
    'pages %s within the byte limit and rejects stale or foreign cursors',
    async (key) => {
      const alice = await seedGrant(aliceGrantId, aliceId, [
        'checklists:read',
        'notes:read',
        'notes:draft',
        'checklists:draft',
      ]);
      const bob = await seedGrant(bobGrantId, bobId, ['checklists:read', 'notes:read']);
      const isNote = key === 'notes';
      const ids: string[] = [];
      for (let i = 0; i < (isNote ? 10 : 5); i++) {
        const _id = new mongo.ObjectId();
        ids.push(_id.toString());
        await db.collection(key).insertOne({
          _id,
          trip: tripObj,
          createdBy: aliceObj,
          createdAt: new Date(1700000000000 + i),
          ...(isNote
            ? { text: '旅'.repeat(9000), pinned: i === 0, attachments: [{ key: 'PRIVATE_KEY' }] }
            : {
                title: 'List ' + i,
                kind: 'todo',
                items: Array.from({ length: 100 }, () => ({
                  _id: new mongo.ObjectId(),
                  text: '旅'.repeat(160),
                  doneBy: [],
                })),
              }),
        });
      }
      const tool = 'list_' + key;
      type Page = { revision: string; nextCursor: string | null } & Record<
        typeof key,
        { id: string; revision: string }[]
      >;
      const read = async (cursor?: string) => {
        const response = await callTool(alice, tool, { tripId, ...(cursor ? { cursor } : {}) });
        expect(isToolError(response)).toBe(false);
        const page = response!.structuredContent as unknown as Page;
        expect(Buffer.byteLength(JSON.stringify(page))).toBeLessThanOrEqual(256 * 1024);
        expect(JSON.stringify(page)).not.toContain('PRIVATE_KEY');
        return page;
      };
      const first = await read();
      expect(first.nextCursor).toBeTruthy();
      const all = [...first[key]];
      let page = first;
      while (page.nextCursor) {
        page = await read(page.nextCursor);
        expect(page.revision).toBe(first.revision);
        expect(page[key].length).toBeGreaterThan(0);
        all.push(...page[key]);
        expect(all.length).toBeLessThanOrEqual(ids.length);
      }
      expect(page.nextCursor).toBeNull();
      expect(all.map((r) => r.id)).toEqual(isNote ? [ids[0], ...ids.slice(1).reverse()] : ids);
      const args = { tripId, cursor: first.nextCursor };
      expect((await callTool(bob, tool, args))?.structuredContent).toMatchObject({
        error: 'RESOURCE_CHANGED',
      });
      expect(
        (await callTool(alice, tool, { tripId, cursor: 'invalid' }))?.structuredContent
      ).toMatchObject({ error: 'INVALID_ARGUMENTS' });
      const last = all.at(-1)!;
      const draft = await callTool(
        alice,
        isNote ? 'propose_note_update' : 'propose_checklist_update',
        {
          tripId,
          requestId: randomUUID(),
          expectedRevision: last.revision,
          ...(isNote
            ? { noteId: last.id, text: 'edited' }
            : { checklistId: last.id, title: 'edited' }),
        }
      );
      expect(draft?.structuredContent).toMatchObject({ status: 'pending' });
      await db
        .collection(key)
        .updateOne(
          { _id: new mongo.ObjectId(last.id) },
          { $set: isNote ? { text: 'new' } : { 'items.0.text': 'new' } }
        );
      expect((await callTool(alice, tool, args))?.structuredContent).toMatchObject({
        error: 'RESOURCE_CHANGED',
      });
    }
  );

  it.each(['todo', 'shopping'])(
    'preserves the original %s completer during a text change with done=true',
    async (kind) => {
      const alice = await seedGrant(aliceGrantId, aliceId, [
        'checklists:read',
        'checklists:draft',
        'checklists:write',
      ]);
      const listId = new mongo.ObjectId(),
        itemId = new mongo.ObjectId();
      await db.collection('checklists').insertOne({
        _id: listId,
        trip: tripObj,
        title: 'List',
        kind,
        createdBy: bobObj,
        items: [{ _id: itemId, text: 'Flight', doneBy: [bobObj] }],
      });
      const result = await callTool(alice, 'list_checklists', { tripId });
      const data = result!.structuredContent as unknown as { checklists: { revision: string }[] };
      const saved = await callTool(alice, 'update_checklist', {
        tripId,
        requestId: randomUUID(),
        checklistId: listId.toString(),
        expectedRevision: data.checklists[0].revision,
        updateItems: [{ itemId: itemId.toString(), text: 'Flight edited', done: true }],
      });
      expect(saved?.structuredContent).toMatchObject({ status: 'applied' });
      const row = await db.collection('checklists').findOne({ _id: listId });
      expect(row!.items[0].text).toEqual('Flight edited');
      expect(row!.items[0].doneBy.map(String)).toEqual([bobId]);
    }
  );

  it('distinguishes same-name assignees in the reviewed checklist audit', async () => {
    const alice = await seedGrant(aliceGrantId, aliceId, ['checklists:read', 'checklists:draft']);
    await db.collection('users').updateOne({ _id: bobObj }, { $set: { displayName: 'Alice' } });
    const listId = new mongo.ObjectId(),
      itemId = new mongo.ObjectId();
    await db.collection('checklists').insertOne({
      _id: listId,
      trip: tripObj,
      title: 'Todo',
      kind: 'todo',
      createdBy: bobObj,
      items: [{ _id: itemId, text: 'Flight', doneBy: [], assignee: bobObj }],
    });
    const result = await callTool(alice, 'list_checklists', { tripId });
    const data = result!.structuredContent as unknown as { checklists: { revision: string }[] };
    const draft = await callTool(alice, 'propose_checklist_update', {
      tripId,
      requestId: randomUUID(),
      checklistId: listId.toString(),
      expectedRevision: data.checklists[0].revision,
      updateItems: [{ itemId: itemId.toString(), assigneeId: aliceId }],
    });
    const id = (draft!.structuredContent as { draftId: string }).draftId;
    const review = await checklistReview(db, aliceId, id);
    const form = new FormData();
    form.set('decision', 'apply');
    form.set('proposal', '{}');
    expect(
      await decideChecklist(
        db,
        { actorId: aliceId, tripId, id, operationId: review!.operationId },
        form
      )
    ).toBe('applied');
    const row = await db.collection('checklists').findOne({ _id: listId });
    expect(row!.items[0].assignee.toString()).toEqual(aliceId);
    const detail = await activityDetail(db, aliceId, { source: 'checklist', id });
    expect(detail?.changes).toEqual([
      {
        field: 'checklistItem',
        label: 'Flight',
        before: 'Alice · ' + bobId.slice(-6),
        after: 'Alice · ' + aliceId.slice(-6),
      },
    ]);
  });
});
