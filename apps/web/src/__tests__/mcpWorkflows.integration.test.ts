// @vitest-environment node
import { randomUUID } from 'node:crypto';
import mongoose, { mongo } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { getLedgerExpenses } from '@/actions/expense.actions';
import { getItinerary } from '@/actions/itinerary.actions';
import { getLedgerSettlement } from '@/actions/settlement.actions';
import { withLedgerV2 } from '@/lib/ledger';
import { allTripAccess, tripScopes, type OAuthGrant } from '@/lib/mcp/access';
import { recentActivity } from '@/lib/mcp/activity';
import { activityDetail, undoActivity } from '@/lib/mcp/activityDetail';
import { checklistReview, decideChecklist } from '@/lib/mcp/checklistDrafts';
import { decideNote, noteReview } from '@/lib/mcp/noteDrafts';
import { oauthConfig } from '@/lib/mcp/oauth/config';
import * as grants from '@/lib/mcp/oauth/grants';
import { callTool } from '@/lib/mcp/tools';
import { mobileBudget } from '@/lib/mobile/budget';
import { mobileExpense } from '@/lib/mobile/expenses';
import { mobileItinerary } from '@/lib/mobile/itinerary';
import { mobileSettlement } from '@/lib/mobile/settlement';
import { ItineraryDay } from '@/models';

const session = vi.hoisted(() => ({ userId: '' }));
vi.mock('@/lib/auth', () => ({ getSession: async () => session }));
vi.mock('@/lib/mongodb', () => ({ dbConnect: async () => mongoose }));
vi.mock('@/lib/expenseDeliveryRuntime', () => ({
  prepareExpenseBackgroundWrite: async () => false,
  runExpenseBackgroundDelivery: vi.fn(),
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

const uri = process.env.MONGODB_MEMBER_TEST_URI;
const allowed = process.env.MONGODB_MEMBER_TEST_ALLOW_WRITES === '1';
if ((uri || allowed) && !(uri && allowed))
  throw new Error('Isolated URI and write opt-in required');
const start = '2027-03-01',
  end = '2027-03-02';
const revision = z.object({ revision: z.string() });
const oid = () => new mongo.ObjectId();

describe.skipIf(!uri || !allowed)('MCP workflows on an isolated replica set', () => {
  let db: mongo.Db;
  let owned = false;
  let trip: mongo.ObjectId, tripId: string;
  let alice: OAuthGrant, bob: OAuthGrant;

  beforeAll(async () => {
    vi.stubEnv('APP_URL', 'https://budget.example');
    vi.stubEnv('JWT_SECRET', 'test-only-mcp-isolated-workflows-secret');
    vi.stubEnv('MONGODB_URI', uri!);
    await mongoose.connect(uri!, {
      dbName: 'tb_mcp_workflows_' + randomUUID().replaceAll('-', ''),
      autoCreate: false,
      autoIndex: false,
      serverSelectionTimeoutMS: 5000,
    });
    db = mongoose.connection.db!;
    expect((await db.admin().command({ hello: 1 })).setName).toBeTruthy();
    expect(await db.listCollections().toArray()).toHaveLength(0);
    await db.createCollection('verification_owner');
    owned = true;
    await ItineraryDay.createCollection();
    await ItineraryDay.createIndexes();
    for (const name of [
      'expenses',
      'expensecreaterequests',
      'mutationrequests',
      'activitylogs',
      'notifications',
      'checklists',
      'notes',
    ])
      await db.createCollection(name);
  });

  afterAll(async () => {
    try {
      if (owned) await db.dropDatabase();
    } finally {
      vi.unstubAllEnvs();
      await mongoose.disconnect();
    }
  });

  async function member(displayName: string, isAdmin: boolean): Promise<OAuthGrant> {
    const user = oid(),
      actorId = user.toHexString(),
      grantId = randomUUID();
    await db.collection('users').insertOne({
      _id: user,
      displayName,
      username: displayName + '-login',
      isVirtual: false,
      authVersion: 0,
    });
    const trips = allTripAccess([...tripScopes], [{ id: tripId, isAdmin }]);
    const scopes = trips[0].scopes;
    await db.collection<mongo.Document & { _id: string }>('mcpoauthgrants').insertOne({
      _id: grantId,
      actorId,
      clientId: 'muse',
      clientName: 'Meta Muse',
      redirectUri: 'https://muse.ai/api/hatch/oauth/callback',
      resource: oauthConfig()!.resource,
      trips: [],
      allTripScopes: scopes,
      scope: ['trips:read', ...scopes].join(' '),
      generation: 1,
      authVersion: 0,
      expiresAt: new Date(Date.now() + 86400000),
      revokedAt: null,
    });
    return { actorId, grantId, clientId: 'muse', trips };
  }

  beforeEach(async () => {
    trip = oid();
    tripId = trip.toHexString();
    alice = await member('Alice', true);
    bob = await member('Bob', false);
    session.userId = alice.actorId;
    await db.collection('trips').insertOne({
      _id: trip,
      name: 'Kyoto',
      baseCurrency: 'TWD',
      startDate: new Date(start),
      endDate: new Date(end),
      members: [
        {
          user: new mongo.ObjectId(alice.actorId),
          role: 'admin',
          joinedAt: new Date(start),
          budget: { total: 1000, categories: [] },
        },
        { user: new mongo.ObjectId(bob.actorId), role: 'member', joinedAt: new Date(end) },
      ],
    });
  });

  async function invoke(grant: OAuthGrant, name: string, args: object = {}) {
    const response = await callTool(grant, name, { tripId, ...args }, vi.fn());
    if (!response) throw new Error('Unexpected unavailable tool: ' + name);
    return response.structuredContent;
  }
  const history = (grant: OAuthGrant) =>
    recentActivity(db, grant.actorId, [grant.grantId], { tripId });
  async function pending(grant: OAuthGrant, kind: 'note' | 'checklist') {
    const { actorId } = grant;
    const { revision: expectedRevision } = revision.parse(
      await invoke(grant, 'list_' + kind + 's')
    );
    const proposal = kind === 'note' ? { text: 'Train' } : { title: 'Trip', items: ['Passport'] };
    const output = await invoke(grant, 'propose_' + kind, {
      requestId: randomUUID(),
      expectedRevision,
      ...proposal,
    });
    const { draftId: id } = z
      .object({ draftId: z.string(), status: z.literal('pending') })
      .parse(output);
    const review = kind === 'note' ? noteReview : checklistReview;
    const decide = kind === 'note' ? decideNote : decideChecklist;
    const row = await review(db, actorId, id);
    const apply = () => {
      const form = new FormData();
      form.set('decision', 'apply');
      form.set('proposal', JSON.stringify(proposal));
      return decide(db, { actorId, tripId, id, operationId: row!.operationId }, form);
    };
    return { apply, read: (actor: OAuthGrant) => review(db, actor.actorId, id) };
  }

  it.each(['note', 'checklist'] as const)(
    'returns the same result to both concurrent %s confirmations',
    async (kind) => {
      const { apply, read } = await pending(bob, kind);
      expect(await read(alice)).toBeNull();
      expect(await Promise.all([apply(), apply()])).toEqual(['applied', 'applied']);
      expect(await db.collection(kind + 's').countDocuments({ trip })).toBe(1);
      expect(await history(bob)).toMatchObject([
        { source: kind, status: 'applied', direct: false },
      ]);
    }
  );

  it('blocks pending reviews on downgrade and revocation without affecting another member', async () => {
    const note = await pending(bob, 'note');
    const list = await pending(bob, 'checklist');
    const permissions = new FormData();
    permissions.set('allTrips', 'on');
    permissions.set('permissions', JSON.stringify(['checklists:read', 'checklists:draft']));
    expect(
      await grants.editPermissions(
        db,
        oauthConfig()!,
        { userId: bob.actorId },
        bob.grantId,
        0,
        permissions
      )
    ).toBe(true);
    expect(await note.read(bob)).toBeNull();
    await expect(note.apply()).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(await list.read(bob)).not.toBeNull();
    await grants.revokeGrant(db, bob.actorId, bob.grantId);
    await expect(list.apply()).rejects.toMatchObject({ code: 'FORBIDDEN' });
    for (const col of ['notes', 'checklists'])
      expect(await db.collection(col).countDocuments({ trip })).toBe(0);
    expect(await history(bob)).toEqual([]);
    expect(await (await pending(alice, 'note')).apply()).toBe('applied');
  });

  async function competing(run: (grant: OAuthGrant) => Promise<unknown>) {
    const results = await Promise.all([run(alice), run(bob)]);
    expect(results).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ status: 'applied' }),
        expect.objectContaining({ error: 'RESOURCE_CHANGED' }),
      ])
    );
    return z.object({ status: z.literal('applied') }).safeParse(results[0]).success
      ? [alice, bob]
      : [bob, alice];
  }

  it('keeps private attachments and planning fields during competing note edits', async () => {
    const attachment = {
      key: 'notes/' + tripId + '/private.jpg',
      size: 500,
      contentType: 'image/jpeg',
    };
    const { insertedId } = await db.collection('notes').insertOne({
      trip,
      text: 'Before',
      createdBy: new mongo.ObjectId(bob.actorId),
      authorName: 'Bob',
      pinned: true,
      plannedAt: new Date(start),
      plannedDayNumber: 1,
      attachments: [attachment],
    });
    const original = await invoke(alice, 'list_notes');
    expect(JSON.stringify(original)).not.toMatch(/attachments|private.jpg/);
    const {
      notes: [{ revision: expectedRevision }],
    } = z.object({ notes: z.array(revision) }).parse(original);
    const [winner] = await competing((grant) =>
      invoke(grant, 'update_note', {
        noteId: insertedId.toString(),
        text: grant === alice ? 'Alice edit' : 'Bob edit',
        expectedRevision,
        requestId: randomUUID(),
      })
    );
    const text = winner === alice ? 'Alice edit' : 'Bob edit';
    expect(await db.collection('notes').findOne({ _id: insertedId })).toMatchObject({
      text,
      attachments: [attachment],
      plannedDayNumber: 1,
      plannedAt: new Date(start),
    });
    for (const grant of [alice, bob]) {
      const read = await invoke(grant, 'list_notes');
      expect(read).toMatchObject({ notes: [{ text }] });
      expect(JSON.stringify(read)).not.toMatch(/attachments|private.jpg/);
    }
  });

  it.each(['packing', 'todo', 'shopping'])(
    'serializes competing %s checks and preserves the completion owner',
    async (kind) => {
      const item = oid();
      const { insertedId } = await db.collection('checklists').insertOne({
        trip,
        kind,
        title: 'List',
        createdBy: new mongo.ObjectId(alice.actorId),
        items: [{ _id: item, text: 'Bag', doneBy: [], assignee: null }],
      });
      const read = async (grant: OAuthGrant) => {
        const { checklists } = z
          .object({
            checklists: z.array(
              revision.extend({
                items: z.array(
                  z.object({
                    done: z.boolean(),
                    doneCount: z.number(),
                    assigneeId: z.string().nullable(),
                  })
                ),
              })
            ),
          })
          .parse(await invoke(grant, 'list_checklists'));
        return checklists[0];
      };
      const update = (grant: OAuthGrant, expectedRevision: string, patch: object) =>
        invoke(grant, 'update_checklist', {
          checklistId: insertedId.toString(),
          requestId: randomUUID(),
          expectedRevision,
          updateItems: [{ itemId: item.toString(), ...patch }],
        });
      const initial = (await read(alice)).revision;
      const check = { done: true, ...(kind === 'todo' ? { assigneeId: bob.actorId } : {}) };
      const [winner, other] = await competing((grant) => update(grant, initial, check));
      expect((await read(winner)).items[0]).toMatchObject({ done: true, doneCount: 1 });
      const current = await read(other);
      expect(current.items[0]).toEqual({
        done: kind !== 'packing',
        doneCount: 1,
        assigneeId: kind === 'todo' ? bob.actorId : null,
      });
      expect(await update(other, current.revision, { text: 'Suitcase', done: true })).toMatchObject(
        { status: 'applied' }
      );
      const list = await db.collection('checklists').findOne({ _id: insertedId });
      expect(list!.items[0].doneBy.map(String)).toEqual(
        kind === 'packing' ? [winner.actorId, other.actorId] : [winner.actorId]
      );
    }
  );

  const dates = { expectedStartDate: start, expectedEndDate: end };
  function itineraryBatch() {
    return {
      ...dates,
      days: [
        {
          date: start,
          requestId: randomUUID(),
          expectedDay: null,
          dayTitle: 'Departure',
          activities: [
            { title: 'Flight', type: 'flight', time: '22:00', endTime: '01:00', endDayOffset: 1 },
          ],
        },
        {
          date: end,
          requestId: randomUUID(),
          expectedDay: null,
          dayTitle: 'Arrival',
          activities: [
            {
              title: 'Train',
              type: 'ground_transport',
              time: '01:30',
              endTime: '02:30',
              endDayOffset: 0,
            },
          ],
        },
      ],
    };
  }
  async function webDays() {
    const web = await getItinerary(tripId);
    if (!web.success) throw new Error(web.error);
    return web.data;
  }

  it('recovers a partial overnight batch, then restores one reschedule for both readers', async () => {
    const input = itineraryBatch();
    const [first, second] = input.days;
    const submit = (days: typeof input.days) =>
      invoke(alice, 'append_itinerary_batch', { ...dates, days });
    const conflicting = {
      ...second,
      requestId: randomUUID(),
      activities: [{ ...second.activities[0], time: '00:30' }],
    };
    expect(await submit([first, conflicting])).toMatchObject({
      status: 'partial',
      results: [{ status: 'applied' }, { status: 'conflict', error: 'ITINERARY_OVERLAP' }],
    });
    expect(await webDays()).toHaveLength(1);
    for (const result of await Promise.all([submit(input.days), submit(input.days)]))
      expect(result).toMatchObject({
        status: 'applied',
        results: [{ status: 'applied' }, { status: 'applied' }],
      });
    const days = await webDays();
    expect(days).toMatchObject([
      { activities: [{ title: 'Flight', end_day_offset: 1 }] },
      { activities: [{ title: 'Train', time: '01:30' }] },
    ]);
    const native = () => withLedgerV2(() => mobileItinerary(bob.actorId, tripId));
    const before = await native();
    expect(before.days).toMatchObject([
      { id: days[0].id, date: start, activities: [{ endDayOffset: 1 }] },
      { id: days[1].id, date: end, activities: [{ id: days[1].activities[0].id, time: '01:30' }] },
    ]);
    const created = await history(alice);
    expect(created).toHaveLength(2);
    const day = days[1],
      activity = day.activities[0];
    const change = {
      ...dates,
      requestId: randomUUID(),
      days: [
        {
          kind: 'reschedule',
          date: end,
          expectedDay: { id: day.id, revision: day.revision },
          activityId: activity.id,
          expectedActivityRevision: activity.revision,
          time: '03:00',
          endTime: '04:00',
          endDayOffset: 0,
        },
      ],
    };
    const edit = () => invoke(alice, 'update_itinerary', change);
    expect(await edit()).toMatchObject({ status: 'applied' });
    expect((await native()).days[1].activities[0].time).toBe('03:00');
    const entry = (await history(alice)).find(
      (row) => !created.some((old) => old.key === row.key)
    )!;
    expect(await activityDetail(db, alice.actorId, entry)).toMatchObject({ canUndo: true });
    const undo = () => undoActivity(db, alice.actorId, entry);
    await Promise.all([undo(), undo()]);
    expect(await edit()).toMatchObject({ status: 'applied' });
    expect(await native()).toEqual(before);
    expect((await webDays())[1]).toMatchObject({
      revision: day.revision + 2,
      activities: [{ time: '01:30' }],
    });
    expect(await activityDetail(db, alice.actorId, entry)).toMatchObject({
      canUndo: false,
      restoredAt: expect.any(Date),
    });
  });

  it('rolls back both the note and the grant write when the review receipt cannot commit', async () => {
    const pendingNote = await pending(bob, 'note');
    const original = mongo.Collection.prototype.updateOne;
    const fault = vi.spyOn(mongo.Collection.prototype, 'updateOne').mockImplementation(function (
      this: mongo.Collection,
      ...args
    ) {
      if (this.collectionName === 'mcpnotedrafts') throw new Error('Injected receipt failure');
      return original.apply(this, args);
    });
    try {
      await expect(pendingNote.apply()).rejects.toThrow('Injected receipt failure');
    } finally {
      fault.mockRestore();
    }
    expect(await db.collection('notes').countDocuments({ trip })).toBe(0);
    expect(
      await db.collection('mcpoauthgrants').findOne({ actorId: bob.actorId })
    ).not.toHaveProperty('draftFence');
    expect(await pendingNote.read(bob)).toMatchObject({ status: 'pending' });
    expect(await history(bob)).toHaveLength(0);
    expect(await pendingNote.apply()).toBe('applied');
    expect(await db.collection('notes').countDocuments({ trip })).toBe(1);
  });

  it('exposes opt-in read-only shares and full-result day allocations independently of pagination', async () => {
    expect(await invoke(alice, 'append_itinerary_batch', itineraryBatch())).toMatchObject({
      status: 'applied',
    });
    const ids = (await webDays()).map((day) => new mongo.ObjectId(day.id));
    const viewer: OAuthGrant = {
      ...bob,
      trips: [{ tripId, scopes: ['members:read', 'expenses:read'] }],
    };
    const expenses = Array.from({ length: 21 }, (_, i) => ({
      _id: oid(),
      trip,
      description: 'Stay ' + i,
      category: 'accommodation',
      amount: 100.01,
      originalAmount: 100.01,
      baseCurrency: 'TWD',
      currency: 'TWD',
      exchangeRate: 1,
      payer: new mongo.ObjectId(alice.actorId),
      date: new Date(start),
      createdAt: new Date(start),
      itineraryDays: ids,
      tags: ['private'],
      attachments: [{ key: 'private' }],
      splits: [
        { user: new mongo.ObjectId(alice.actorId), shareAmount: 60.01 },
        { user: new mongo.ObjectId(bob.actorId), shareAmount: 40 },
      ],
    }));
    await db.collection('expenses').insertMany(expenses);
    const list = (args: object) => invoke(viewer, 'list_expenses', args);
    const plain = await list({});
    expect(JSON.stringify(plain)).not.toMatch(
      /splits|itineraryDayAmount|itineraryDayTotal|private/
    );
    const options = { itineraryDayId: ids[0].toString(), includeSplits: true };
    const first = await list(options);
    const expected = { count: 21, total: 2100.21, mySpent: 840, itineraryDayTotal: 1050.21 };
    expect(first).toMatchObject(expected);
    const result = z
      .object({
        items: z.array(z.object({ itineraryDayAmount: z.number(), splits: z.array(z.unknown()) })),
        nextCursor: z.string(),
      })
      .parse(first);
    expect(result.items).toHaveLength(20);
    expect(result.items[0]).toEqual({
      itineraryDayAmount: 50.01,
      splits: [
        { userId: alice.actorId, shareAmount: 60.01 },
        { userId: bob.actorId, shareAmount: 40 },
      ],
    });
    expect(JSON.stringify(first)).not.toMatch(
      /private|username|displayName|revision|exchangeRate/i
    );
    expect(await list({ ...options, cursor: result.nextCursor })).toMatchObject({
      ...expected,
      items: [{ itineraryDayAmount: 50.01 }],
      nextCursor: null,
    });
    expect(
      await list({ ...options, cursor: result.nextCursor, includeSplits: false })
    ).toMatchObject({
      error: 'RESOURCE_CHANGED',
    });
    expect(await list({ itineraryDayId: ids[1].toString() })).toMatchObject({
      ...expected,
      itineraryDayTotal: 1050,
    });
    expect(await list({ ...options, dateFrom: end })).toMatchObject({
      count: 0,
      total: 0,
      itineraryDayTotal: 0,
    });
    expect(await list({ includeSplits: 'true' })).toMatchObject({ error: 'INVALID_ARGUMENTS' });
    expect(
      await invoke(viewer, 'get_expense', { expenseId: expenses[0]._id.toString() })
    ).toMatchObject({
      error: 'NOT_FOUND',
    });
    expect(
      await invoke(
        { ...viewer, trips: [{ tripId, scopes: ['members:read'] }] },
        'list_expenses',
        options
      )
    ).toMatchObject({ error: 'NOT_FOUND' });
  });

  it('retries partial expense batches and restores currency, payer, splits and day links exactly once', async () => {
    const actorId = alice.actorId;
    expect(await invoke(alice, 'append_itinerary_batch', itineraryBatch())).toMatchObject({
      status: 'applied',
    });
    const dayIds = (await webDays()).map((day) => day.id);
    const { revision: expectedRevision } = revision.parse(await invoke(alice, 'list_members'));
    const baseCurrency = 'TWD';
    const fields = {
      description: 'Dinner',
      category: 'food',
      date: start,
      payerId: actorId,
      memberIds: [actorId, bob.actorId],
      split: { mode: 'equal' },
      currency: baseCurrency,
      amount: 100.02,
      exchangeRate: 1,
    };
    const dinner = { ...fields, requestId: randomUUID(), itineraryDayIds: dayIds };
    const foreignDay = oid();
    await db.collection('itinerarydays').insertOne({ _id: foreignDay, trip: oid(), dayNumber: 1 });
    const invalid = {
      ...fields,
      description: 'Tea',
      amount: 20,
      requestId: randomUUID(),
      itineraryDayIds: [foreignDay.toString()],
    };
    const submit = (expenses: (typeof dinner)[]) =>
      invoke(alice, 'create_expenses', { expectedRevision, baseCurrency, expenses });
    const partial = await submit([dinner, invalid]);
    expect(partial).toMatchObject({
      status: 'partial',
      results: [{ status: 'applied' }, { status: 'failed', error: 'ITINERARY_DAY_NOT_FOUND' }],
    });
    expect(await submit([dinner, invalid])).toEqual(partial);
    expect(await db.collection('expenses').countDocuments({ trip })).toBe(1);
    const tea = { ...invalid, requestId: randomUUID(), itineraryDayIds: [] };
    for (const result of await Promise.all([submit([tea]), submit([tea])]))
      expect(result).toMatchObject({ status: 'applied' });
    expect(await db.collection('expenses').countDocuments({ trip })).toBe(2);
    expect(await invoke(alice, 'list_expenses')).toMatchObject({
      count: 2,
      total: 120.02,
      mySpent: 60.01,
    });
    for (const itineraryDayId of dayIds)
      expect(await invoke(alice, 'list_expenses', { itineraryDayId })).toMatchObject({
        total: 100.02,
        count: 1,
        items: [{ itineraryDayIds: dayIds }],
      });
    const webExpenses = async () => {
      const web = await getLedgerExpenses(tripId);
      if (!web.success) throw new Error(web.error);
      return web.data;
    };
    const original = (await webExpenses()).find((e) => e.description === 'Dinner')!;
    expect(original.itinerary_day_ids).toEqual(dayIds);
    const expenseId = original.id;
    const detail = () => invoke(alice, 'get_expense', { expenseId });
    const read = async () => {
      const expense = await withLedgerV2(() => mobileExpense(bob.actorId, tripId, expenseId));
      const budget = await withLedgerV2(() => mobileBudget(actorId, tripId));
      const settlement = await withLedgerV2(() => mobileSettlement(bob.actorId, tripId));
      const web = (await webExpenses()).find((e) => e.id === expenseId)!;
      expect(web).toMatchObject({
        amount: expense.amount,
        payer_id: expense.payerId,
        currency: expense.currency,
        splits: expense.splits.map((s) => ({ user_id: s.userId, share_amount: s.shareAmount })),
      });
      expect(await getLedgerSettlement(tripId)).toMatchObject({
        success: true,
        data: {
          totalExpenses: settlement.totalExpenses,
          transactions: settlement.suggestedTransfers.map(({ fromId, toId, amount }) => ({
            fromId,
            toId,
            amount,
          })),
        },
      });
      expect(await invoke(alice, 'get_settlement')).toMatchObject({
        totalExpenses: settlement.totalExpenses,
        suggestedTransfers: settlement.suggestedTransfers,
      });
      expect(await invoke(alice, 'get_my_budget')).toMatchObject({
        progress: { totalSpent: budget.progress.totalSpent, remaining: budget.progress.remaining },
      });
      return { expense, progress: budget.progress, settlement, links: web.itinerary_day_ids };
    };
    const before = await read();
    expect(before).toMatchObject({
      progress: { totalSpent: 60.01, remaining: 939.99 },
      settlement: {
        totalExpenses: 120.02,
        suggestedTransfers: [{ fromId: bob.actorId, toId: actorId, amount: 60.01 }],
      },
    });
    const change = {
      expenseId,
      baseCurrency,
      requestId: randomUUID(),
      expectedRevision: revision.parse(await detail()).revision,
      changes: {
        ...fields,
        mode: 'split',
        amount: 20,
        currency: 'USD',
        exchangeRate: 30,
        payerId: bob.actorId,
        split: { mode: 'shares', values: [1, 2] },
        itineraryDayIds: [dayIds[1]],
      },
    };
    const edit = () => invoke(alice, 'update_expense', change);
    expect(await edit()).toMatchObject({ status: 'applied' });
    // Alice owes USD 6.67 × 30 plus TWD 10 for tea. She paid the full TWD 20 for tea.
    expect(await read()).toMatchObject({
      expense: {
        amount: 600,
        currency: 'USD',
        originalAmount: 20,
        payerId: bob.actorId,
        splits: [
          { userId: actorId, shareAmount: 200.1 },
          { userId: bob.actorId, shareAmount: 399.9 },
        ],
      },
      progress: { totalSpent: 210.1, remaining: 789.9 },
      settlement: {
        totalExpenses: 620,
        suggestedTransfers: [{ fromId: actorId, toId: bob.actorId, amount: 190.1 }],
      },
      links: [dayIds[1]],
    });
    const updates = () =>
      recentActivity(db, actorId, [alice.grantId], { tripId, feature: 'expenseUpdate' });
    const [entry] = await updates();
    expect(await activityDetail(db, actorId, entry)).toMatchObject({ canUndo: true });
    expect(await activityDetail(db, bob.actorId, entry)).toBeNull();
    await expect(undoActivity(db, bob.actorId, entry)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const undo = () => undoActivity(db, actorId, entry);
    await Promise.all([undo(), undo()]);
    expect(await edit()).toMatchObject({ status: 'applied' });
    expect(await read()).toEqual(before);
    expect(await updates()).toMatchObject([{ restoredAt: expect.any(Date), status: 'applied' }]);
    expect(
      await db.collection('activitylogs').countDocuments({ trip, type: 'expense_updated' })
    ).toBe(2);
  });

  it.each(['peer edit', 'missing day'])(
    'rejects stale expense undo after a %s without a partial restore',
    async (reason) => {
      const { actorId, grantId } = alice;
      await invoke(alice, 'append_itinerary_batch', itineraryBatch());
      const [day] = await webDays();
      const baseCurrency = 'TWD';
      expect(
        await invoke(alice, 'create_expense', {
          requestId: randomUUID(),
          expectedRevision: revision.parse(await invoke(alice, 'list_members')).revision,
          description: 'Dinner',
          category: 'food',
          date: start,
          payerId: actorId,
          memberIds: [actorId, bob.actorId],
          split: { mode: 'equal' },
          baseCurrency,
          currency: baseCurrency,
          amount: 100,
          exchangeRate: 1,
          itineraryDayIds: [day.id],
        })
      ).toMatchObject({ status: 'applied' });
      const expenseId = (await db.collection('expenses').findOne({ trip }))!._id.toString();
      const detail = () => invoke(alice, 'get_expense', { expenseId });
      const edit = async (grant: OAuthGrant, description: string) =>
        invoke(grant, 'update_expense', {
          expenseId,
          baseCurrency,
          requestId: randomUUID(),
          expectedRevision: revision.parse(await detail()).revision,
          changes: { mode: 'basic', description, itineraryDayIds: [] },
        });
      expect(await edit(alice, 'Lunch')).toMatchObject({ status: 'applied' });
      const updates = () =>
        recentActivity(db, actorId, [grantId], { tripId, feature: 'expenseUpdate' });
      const [entry] = await updates();
      if (reason === 'peer edit') {
        expect(await edit(bob, 'Breakfast')).toMatchObject({ status: 'applied' });
      } else {
        // Simulate the original day disappearing after the expense was unlinked.
        await db.collection('itinerarydays').deleteOne({ _id: new mongo.ObjectId(day.id), trip });
      }
      const before = await detail();
      expect(before).toMatchObject({
        expense: {
          description: reason === 'peer edit' ? 'Breakfast' : 'Lunch',
          itineraryDayIds: [],
        },
      });
      await expect(undoActivity(db, actorId, entry)).rejects.toMatchObject({
        code: reason === 'peer edit' ? 'CONFLICT' : 'VALIDATION_ERROR',
      });
      expect(await detail()).toEqual(before);
      expect(await updates()).toEqual([entry]);
    }
  );

  it.each(['note', 'checklist'] as const)(
    'replays a direct %s request committed during its retry',
    async (kind) => {
      const { revision: expectedRevision } = revision.parse(
        await invoke(bob, 'list_' + kind + 's')
      );
      const proposal = kind === 'note' ? { text: 'Train' } : { title: 'Trip', items: ['Passport'] };
      const requestId = randomUUID();
      const send = () =>
        invoke(bob, 'create_' + kind, { requestId, expectedRevision, ...proposal });
      // Both calls miss the initial request lookup. Let one commit before the other reads the list.
      const limit = grants.withinLimit;
      const overlap = vi.spyOn(grants, 'withinLimit').mockImplementationOnce(async (...args) => {
        expect(await send()).toMatchObject({ requestId, status: 'applied' });
        return limit(...args);
      });
      try {
        expect(await send()).toMatchObject({ requestId, status: 'applied' });
      } finally {
        overlap.mockRestore();
      }
      const changed = kind === 'note' ? { text: 'Bus' } : { title: 'Trip', items: ['Camera'] };
      expect(
        await invoke(bob, 'create_' + kind, { requestId, expectedRevision, ...changed })
      ).toMatchObject({ error: 'REQUEST_ID_REUSED' });
      expect(await db.collection(kind + 's').countDocuments({ trip })).toBe(1);
      expect(await history(bob)).toMatchObject([{ source: kind, status: 'applied', direct: true }]);
    }
  );

  it('rechecks the grant when a revocation commits during a checklist confirmation', async () => {
    const list = await pending(bob, 'checklist');
    const original = mongo.Collection.prototype.updateOne;
    let revoked = false;
    const race = vi
      .spyOn(mongo.Collection.prototype, 'updateOne')
      .mockImplementation(async function (this: mongo.Collection, ...args) {
        if (!revoked && this.collectionName === 'mcpoauthgrants' && args[2]?.session) {
          revoked = true;
          await grants.revokeGrant(db, bob.actorId, bob.grantId);
        }
        return original.apply(this, args);
      });
    try {
      await expect(list.apply()).rejects.toMatchObject({ code: 'FORBIDDEN' });
    } finally {
      race.mockRestore();
    }
    expect(revoked).toBe(true);
    expect(await db.collection('checklists').countDocuments({ trip })).toBe(0);
    expect(await history(bob)).toHaveLength(0);
  });
});
