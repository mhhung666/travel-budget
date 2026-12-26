// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { mongo } from 'mongoose';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { activityDetail, undoActivity } from '@/lib/mcp/activityDetail';
import { dbConnect } from '@/lib/mongodb';
import { callTool, listTools } from '@/lib/mcp/tools';
import { budgetReview, decideBudget, proposalSchema, reviewedBudget } from '@/lib/mcp/budgetDrafts';
import { type OAuthGrant, tripAccess } from '@/lib/mcp/access';
import { authorizationRequest, oauthConfig, hash } from '@/lib/mcp/oauth/config';
import { selection } from '@/lib/mcp/oauth/grants';
import { webSettingsRevision } from '@/lib/webSettingsWrite';

vi.mock('@/lib/mongodb', () => ({ dbConnect: vi.fn() }));
vi.mock('@/lib/env', () => ({
  getEnv: () => ({ JWT_SECRET: 'test-only-mcp-budget-signing-secret-never-used-externally' }),
}));
const actor = new mongo.ObjectId(),
  peer = new mongo.ObjectId(),
  trip = new mongo.ObjectId();
const tripId = trip.toHexString(),
  actorId = actor.toHexString();
const issuer = 'https://budget.example';
const redirectUri = 'https://muse.ai/api/hatch/oauth/callback';
const grant: OAuthGrant = {
  actorId,
  grantId: randomUUID(),
  clientId: 'muse',
  trips: [{ tripId, scopes: ['budget:read', 'budget:draft'] }],
};
const request = {
  tripId,
  requestId: randomUUID(),
  baseCurrency: 'JPY',
  setCategories: [{ category: 'food', amount: 8000.25 }],
};
const propose = (args: object) => callTool(grant, 'propose_my_budget', args);
const apply = (amount = '7000.75') => {
  const form = new FormData();
  form.set('decision', 'apply');
  form.set('amount:food', amount);
  return form;
};
beforeEach(() => {
  vi.stubEnv('APP_URL', issuer);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

// Run the real ledger, receipt and draft services with a small in-memory driver.
function fixture(loseAcknowledgement = false) {
  const budget = {
    baseCurrency: 'JPY',
    total: 50000,
    categories: [
      { category: 'accommodation', amount: 20000 },
      { category: 'food', amount: 6000 },
    ],
  };
  const parent = {
    _id: trip,
    name: 'Ski',
    baseCurrency: 'JPY',
    members: [
      { user: actor, budget },
      { user: peer, budget: { ...budget, total: 987654 } },
    ],
  };
  const access = {
    ...grant,
    _id: grant.grantId,
    redirectUri,
    clientName: 'Assistant',
    resource: issuer + '/api/mcp',
    generation: 1,
    authVersion: 0,
    expiresAt: new Date(Date.now() + 30 * 86400000),
    revokedAt: null as Date | null,
  };
  const session = {
    withTransaction: (work: () => Promise<unknown>) => work(),
    inTransaction: () => true,
  };
  const rows = new Map<string, Record<string, unknown>>();
  const findDraft = (filter: Record<string, unknown>) => {
    const row = rows.get(String(filter._id));
    if (
      row &&
      Object.entries(filter).every(([k, v]) =>
        k === 'expiresAt' || k === 'purgeAt'
          ? (row[k] as Date) > (v as { $gt: Date }).$gt
          : k === 'restoredAt'
            ? !row.restoredAt
            : k === 'audit.undo.requestId'
              ? (row.audit as mongo.Document)?.undo.requestId === v
              : row[k] === v
      )
    )
      return { ...row };
    return null;
  };
  const write = vi.fn(
    (_filter: object, update: { $set: { 'members.$.budget': typeof budget } }) => {
      parent.members[0].budget = update.$set['members.$.budget'];
    }
  );
  const receipt = vi.fn();
  const collections = {
    trips: {
      find: () => ({ sort: () => ({ toArray: () => [parent] }) }),
      findOne: () => parent,
      findOneAndUpdate: () => parent,
      updateOne: write,
    },
    users: { findOne: () => ({ authVersion: 0 }) },
    expenses: { findOne: () => null, find: () => ({ toArray: () => [] }) },
    payments: { findOne: () => null },
    mcpoauthlimits: { findOneAndUpdate: () => ({ count: 1 }) },
    mcpoauthgrants: {
      findOne: (q: { _id: string }) => (!access.revokedAt && q._id === access._id ? access : null),
      updateOne: () => ({ matchedCount: 1 }),
    },
    mcpbudgetdrafts: {
      insertOne: (row: Record<string, unknown>) => {
        rows.set(String(row._id), { ...row });
        if (loseAcknowledgement) throw new Error('Lost acknowledgement');
      },
      findOne: findDraft,
      updateOne: (filter: Record<string, unknown>, update: { $set: object }) => {
        const row = findDraft(filter);
        if (row) rows.set(String(row._id), { ...row, ...update.$set });
        return { matchedCount: row ? 1 : 0 };
      },
    },
    mutationrequests: { findOne: () => null, insertOne: receipt },
  };
  const db = {
    client: { withSession: (work: (s: typeof session) => unknown) => work(session) },
    collection: (name: keyof typeof collections) => collections[name],
  } as unknown as mongo.Db;
  vi.mocked(dbConnect).mockResolvedValue({ connection: { db } } as unknown as Awaited<
    ReturnType<typeof dbConnect>
  >);
  const input = {
    ...request,
    expectedRevision: webSettingsRevision(tripId, actorId, parent, 'budget', budget),
  };
  const open = async () => {
    const result = await propose(input);
    expect(result).toMatchObject({ structuredContent: { status: 'pending' } });
    const { draftId } = JSON.parse(result!.content[0].text);
    const review = await budgetReview(db, actorId, draftId);
    expect(review).not.toBeNull();
    return review!;
  };
  return { input, parent, access, db, write, receipt, open, rows, session };
}

it('writes only my requested fields with live write consent and replays an identical receipt', async () => {
  const { input, access, rows, write, receipt, db, parent } = fixture(true);
  const direct: OAuthGrant = {
    ...grant,
    trips: [{ tripId, scopes: ['budget:read', 'budget:draft', 'budget:write'] }],
  };
  const run = () => callTool(direct, 'set_my_budget', input);
  expect(await run()).toMatchObject({ structuredContent: { error: 'NOT_FOUND' } });
  expect(write).not.toHaveBeenCalled();
  Object.assign(access, { trips: direct.trips, scope: direct.trips[0].scopes.join(' ') });
  const result = await run();
  expect(result?.structuredContent).toEqual({
    status: 'applied',
    tripId,
    requestId: input.requestId,
  });
  expect(await run()).toEqual(result);
  expect(await callTool(direct, 'set_my_budget', { ...input, setTotal: 1 })).toMatchObject({
    structuredContent: { error: 'REQUEST_ID_REUSED' },
  });
  expect(await propose(input)).toMatchObject({ structuredContent: { error: 'REQUEST_ID_REUSED' } });
  expect(write).toHaveBeenCalledTimes(1);
  expect(receipt).toHaveBeenCalledTimes(1);
  expect(parent.members[0].budget).toEqual({
    baseCurrency: 'JPY',
    total: 50000,
    categories: [{ category: 'accommodation', amount: 20000 }, ...input.setCategories],
  });
  expect(parent.members[1].budget.total).toBe(987654);
  const [id] = rows.keys();
  expect(await budgetReview(db, actorId, id)).toBeNull();
});
it('requires explicit read and draft permission on the same trip and an OAuth connection', async () => {
  const config = oauthConfig()!;
  const params = {
    response_type: 'code',
    client_id: 'muse',
    redirect_uri: redirectUri,
    resource: config.resource,
    code_challenge_method: 'S256',
    code_challenge: hash('v'.repeat(50)),
    state: 'state',
    scope: 'trips:read budget:draft',
  };
  expect(authorizationRequest(config, params)).toBeNull();
  const auth = authorizationRequest(config, { ...params, scope: params.scope + ' budget:read' })!;
  const form = new FormData();
  form.set('allTrips', 'on');
  form.set('permissions', JSON.stringify(['budget:draft']));
  expect(selection(form, auth)).toBeNull();
  form.set('permissions', JSON.stringify(['budget:read', 'budget:draft']));
  expect(selection(form, auth)).toEqual({ allTripScopes: ['budget:read', 'budget:draft'] });
  expect(tripAccess.safeParse([{ tripId, scopes: ['budget:draft'] }]).success).toBe(false);
  expect(listTools(grant).map((t) => [t.name, t.annotations.readOnlyHint])).toEqual([
    ['list_trips', true],
    ['get_my_budget', true],
    ['propose_my_budget', false],
    ['get_draft_status', true],
  ]);
  const local = { actorId, trips: grant.trips };
  expect(listTools(local)).toHaveLength(2);
  expect(await callTool(local, 'propose_my_budget', request)).toBeNull();
  expect(await callTool(grant, 'confirm_budget', request)).toBeNull();
  const { input, rows } = fixture();
  const wrongTrip: OAuthGrant = {
    ...grant,
    trips: [...grant.trips, { tripId: peer.toHexString(), scopes: ['budget:read'] }],
  };
  expect(
    await callTool(wrongTrip, 'propose_my_budget', { ...input, tripId: peer.toHexString() })
  ).toMatchObject({ content: [{ text: 'NOT_FOUND' }] });
  expect(rows.size).toBe(0);
});
it('rejects hidden writes, stale revisions, invalid money, duplicate categories, empty patches and currency changes', async () => {
  const { input, rows } = fixture();
  for (const patch of [
    { confirmed: true },
    { actorId },
    { operationId: randomUUID() },
    { setCategories: [] },
    { setCategories: [...input.setCategories, ...input.setCategories] },
    { setTotal: 0 },
    { setTotal: -1 },
    { setTotal: 0.001 },
    { setTotal: 1e12 },
    { setCategories: [{ category: 'unknown', amount: 5 }] },
  ]) {
    expect(await propose({ ...input, ...patch })).toMatchObject({
      content: [{ text: 'INVALID_ARGUMENTS' }],
    });
  }
  expect(await propose({ ...input, expectedRevision: 'a'.repeat(64) })).toMatchObject({
    content: [{ text: 'RESOURCE_CHANGED' }],
  });
  expect(await propose({ ...input, baseCurrency: 'TWD' })).toMatchObject({
    content: [{ text: 'LEDGER_CURRENCY_MISMATCH' }],
  });
  expect(
    await propose({ ...input, setCategories: [{ category: 'food', amount: 6000 }] })
  ).toMatchObject({ content: [{ text: 'NO_CHANGES' }] });
  expect(rows.size).toBe(0);
});
it('recovers a saved draft after a lost insert acknowledgement without issuing a new operation', async () => {
  const { input, open, rows, write, receipt } = fixture(true);
  const review = await open();
  expect(await propose({ ...input, requestId: input.requestId.toUpperCase() })).toMatchObject({
    structuredContent: { draftId: review.id, status: 'pending' },
  });
  expect(rows.size).toBe(1);
  expect(rows.get(review.id)?.operationId).toEqual(review.operationId);
  expect(await propose({ ...input, setTotal: 66000 })).toMatchObject({
    structuredContent: { error: 'REQUEST_ID_REUSED' },
  });
  expect(write).not.toHaveBeenCalled();
  expect(receipt).not.toHaveBeenCalled();
});

it('creates a private proposal once and applies only the reviewed JPY category, even after a lost response', async () => {
  const { db, input, parent, open, rows, write, receipt, session } = fixture();
  const review = await open();
  const retry = await propose(input);
  expect(retry).toMatchObject({
    structuredContent: {
      draftId: review.id,
      reviewUrl: issuer + '/settings/assistants/budget/' + review.id,
      changes: [{ field: 'food', from: 6000, to: 8000.25 }],
    },
  });
  expect(Object.keys(JSON.parse(retry!.content[0].text)).sort()).toEqual([
    'baseCurrency',
    'changes',
    'draftId',
    'expiresAt',
    'reviewUrl',
    'status',
    'tripId',
  ]);
  expect(await propose({ ...input, setTotal: 60000 })).toMatchObject({
    content: [{ text: 'REQUEST_ID_REUSED' }],
  });
  expect(rows.size).toBe(1);
  expect(await budgetReview(db, peer.toHexString(), review.id)).toBeNull();
  expect(write).not.toHaveBeenCalled();
  expect(receipt).not.toHaveBeenCalled();
  const data = apply();
  data.set('amount:total', '10');
  data.set('actorId', peer.toHexString());
  expect(await decideBudget(db, review, data)).toBe('applied');
  const first = rows.get(review.id)?.decidedAt;
  expect(first).toBeInstanceOf(Date);
  expect(await decideBudget(db, review, apply('555'))).toBe('applied');
  expect(rows.get(review.id)?.decidedAt).toEqual(first);
  expect(write).toHaveBeenCalledTimes(1);
  expect(parent.members[0].budget).toEqual({
    baseCurrency: 'JPY',
    total: 50000,
    categories: [
      { category: 'accommodation', amount: 20000 },
      { category: 'food', amount: 7000.75 },
    ],
  });
  expect(parent.members[1].budget.total).toBe(987654);
  expect(receipt).toHaveBeenCalledTimes(1);
  expect(receipt).toHaveBeenCalledWith(
    expect.objectContaining({
      _id: actorId + ':' + review.operationId,
      terminal: expect.objectContaining({ operation: 'budget.set', status: 'committed' }),
    }),
    { session, signal: expect.any(AbortSignal), maxTimeMS: expect.any(Number) }
  );
  expect((await budgetReview(db, actorId, review.id))?.status).toBe('applied');
  const status = await callTool(grant, 'get_draft_status', { tripId, draftId: review.id });
  expect(status).toMatchObject({ structuredContent: { status: 'applied' } });
  expect(Object.keys(JSON.parse(status!.content[0].text)).sort()).toEqual([
    'draftId',
    'expiresAt',
    'reviewUrl',
    'status',
    'tripId',
  ]);
  const other = { ...grant, grantId: randomUUID() };
  expect(await callTool(other, 'get_draft_status', { tripId, draftId: review.id })).toMatchObject({
    content: [{ text: 'NOT_FOUND' }],
  });
  expect(await propose(input)).toMatchObject({ structuredContent: { status: 'applied' } });
});
it('refuses a stale budget after the user changes it in another client', async () => {
  const { db, parent, open, write, receipt } = fixture();
  const review = await open();
  parent.members[0].budget.total = 40000;
  expect(await decideBudget(db, review, apply())).toBe('conflict');
  expect(write).not.toHaveBeenCalled();
  expect(receipt).toHaveBeenCalledTimes(1);
  expect(parent.members[0].budget.total).toBe(40000);
});
it('rejects changed identities, stale form versions, invalid edits and revoked grants', async () => {
  const { db, open, access, write, receipt } = fixture();
  const review = await open();
  for (const change of [{ actorId: peer.toHexString() }, { operationId: randomUUID() }]) {
    await expect(decideBudget(db, { ...review, ...change }, apply())).rejects.toThrow('FORBIDDEN');
  }
  for (const raw of ['', '-1', '0', '0.001', '1e5', '1,000'])
    expect(await decideBudget(db, review, apply(raw))).toBe('invalid');
  access.revokedAt = new Date();
  expect(await budgetReview(db, actorId, review.id)).toBeNull();
  await expect(decideBudget(db, review, apply())).rejects.toThrow('FORBIDDEN');
  expect(write).not.toHaveBeenCalled();
  expect(receipt).not.toHaveBeenCalled();
});
it.each(['expired', 'discarded'])('never commits an %s draft', async (expected) => {
  vi.useFakeTimers();
  const { open, db, write, receipt } = fixture();
  const review = await open();
  if (expected === 'expired') vi.advanceTimersByTime(86400000);
  else {
    const form = new FormData();
    form.set('decision', 'discard');
    expect(await decideBudget(db, review, form)).toBe(expected);
  }
  expect(await decideBudget(db, review, apply())).toBe(expected);
  expect((await budgetReview(db, actorId, review.id))?.status).toBe(expected);
  expect(write).not.toHaveBeenCalled();
  expect(receipt).not.toHaveBeenCalled();
});
it('can set a new total and categories without filling missing limits with zero', () => {
  const proposal = proposalSchema.parse({
    ...request,
    expectedRevision: 'a'.repeat(64),
    setTotal: 20000,
  });
  const data = apply();
  data.set('amount:total', '18000');
  expect(reviewedBudget(null, proposal, data)).toEqual({
    total: 18000,
    categories: [{ category: 'food', amount: 7000.75 }],
  });
  data.append('amount:total', '45000');
  expect(reviewedBudget(null, proposal, data)).toBeNull();
});

it('records the actual reviewed delta and restores the private budget only once', async () => {
  const { db, open, parent, write, receipt, rows } = fixture();
  const review = await open();
  const target = { source: 'budget', id: review.id };
  expect(await activityDetail(db, actorId, target)).toBeNull();
  await decideBudget(db, review, apply('8500.25'));
  const detail = await activityDetail(db, actorId, target);
  expect(detail).toMatchObject({
    canUndo: true,
    changes: [
      { field: 'categoryBudget', label: 'food', before: 6000, after: 8500.25, unit: 'JPY' },
    ],
  });
  expect(JSON.stringify(detail)).not.toMatch(/987654|revision|requestId|operationId|accommodation/);
  expect(await activityDetail(db, peer.toHexString(), target)).toBeNull();
  await expect(undoActivity(db, peer.toHexString(), target)).rejects.toThrow('FORBIDDEN');
  await undoActivity(db, actorId, { ...target, previous: { total: 1 } });
  await undoActivity(db, actorId, target);
  expect(receipt).toHaveBeenCalledTimes(2);
  expect(write).toHaveBeenCalledTimes(2);
  expect(parent.members[0].budget.categories[1].amount).toBe(6000);
  expect(parent.members[1].budget.total).toBe(987654);
  expect(await activityDetail(db, actorId, target)).toMatchObject({
    canUndo: false,
    restoredAt: expect.any(Date),
  });
  expect(await decideBudget(db, review, apply())).toBe('applied');
  expect(write).toHaveBeenCalledTimes(2);
  rows.get(review.id)!.purgeAt = new Date(0);
  expect(await activityDetail(db, actorId, target)).toBeNull();
});
it('does not overwrite a later budget edit or allow undo after revocation', async () => {
  const { db, open, parent, write, access } = fixture();
  const review = await open();
  await decideBudget(db, review, apply());
  const target = { source: 'budget', id: review.id };
  parent.members[0].budget.total = 30000;
  await expect(undoActivity(db, actorId, target)).rejects.toThrow('CONFLICT');
  expect(parent.members[0].budget.total).toBe(30000);
  expect((await activityDetail(db, actorId, target))?.restoredAt).toBeUndefined();
  access.revokedAt = new Date();
  expect(await activityDetail(db, actorId, target)).toBeNull();
  await expect(undoActivity(db, actorId, target)).rejects.toThrow('FORBIDDEN');
  expect(write).toHaveBeenCalledTimes(1);
});
it('requires current direct-write consent to restore a direct budget change', async () => {
  const { db, input, access, rows, write } = fixture();
  const direct: OAuthGrant = {
    ...grant,
    trips: [{ tripId, scopes: ['budget:read', 'budget:draft', 'budget:write'] }],
  };
  Object.assign(access, { trips: direct.trips, scope: direct.trips[0].scopes.join(' ') });
  await callTool(direct, 'set_my_budget', input);
  const target = { source: 'budget', id: [...rows.keys()][0] };
  expect((await activityDetail(db, actorId, target))?.canUndo).toBe(true);
  access.trips = grant.trips;
  expect(await activityDetail(db, actorId, target)).toBeNull();
  await expect(undoActivity(db, actorId, target)).rejects.toThrow('FORBIDDEN');
  expect(write).toHaveBeenCalledTimes(1);
});
