// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { mongo } from 'mongoose';
import { it, expect, afterEach, beforeEach, vi } from 'vitest';
import { activityDetail, undoActivity } from '@/lib/mcp/activityDetail';
import { dbConnect } from '@/lib/mongodb';
import { callTool, listTools } from '@/lib/mcp/tools';
import { tripAccess, tripScopes, type OAuthGrant } from '@/lib/mcp/access';
import {
  expenseProposal,
  prepareLedger,
  parseEdit,
  repaymentProposal,
} from '@/lib/mcp/ledgerProposal';
import { decideMember, memberReview } from '@/lib/mcp/memberDrafts';
import { decideLedger, ledgerReview } from '@/lib/mcp/ledgerDrafts';
import { authorizationRequest, hash, oauthConfig } from '@/lib/mcp/oauth/config';
import { authorizeLedger } from '@/lib/ledger';
import { confirmedExpenseShares } from '@/lib/expenseSplitConfirmation';
import { withLedgerV2 } from '@/lib/ledger';
const mocks = vi.hoisted(() => ({
  expense: vi.fn(),
  maintain: vi.fn(),
  detail: vi.fn(),
  payment: vi.fn(),
  roster: vi.fn(),
  manageMember: vi.fn(),
  readSettlement: vi.fn(),
  search: vi.fn(),
}));
vi.mock('@/lib/mongodb', () => ({ dbConnect: vi.fn() }));
vi.mock('@/lib/expenseMaintenance', () => ({
  maintainExpense: mocks.maintain,
  readAssistantExpense: mocks.detail,
}));
vi.mock('@/lib/expenseCreate', () => ({ createExpenseForActor: mocks.expense }));
vi.mock('@/lib/notify', () => ({ deliverPaymentNotification: vi.fn() }));
vi.mock('@/lib/paymentWrite', () => ({
  writePayment: mocks.payment,
  readPaymentContext: mocks.readSettlement,
}));
vi.mock('@/lib/memberManagement', () => ({
  roster: mocks.roster,
  manageMember: mocks.manageMember,
}));
vi.mock('@/lib/expenseSearch', () => ({
  readExpenseSearch: mocks.search,
  ExpenseSearchChanged: class extends Error {},
}));
vi.mock('@/lib/env', () => ({ getEnv: () => ({ JWT_SECRET: 'mcp-ledger-test-secret' }) }));
const id = () => new mongo.ObjectId().toHexString();
const tripId = id(),
  actorId = id(),
  peer = id(),
  guest = id(),
  revision = 'a'.repeat(64),
  settlementRevision = 'b'.repeat(64);
const previousScopes = tripScopes.filter(
  (s) =>
    !s.startsWith('trip-') &&
    !s.startsWith('checklists:') &&
    !s.startsWith('notes:') &&
    !s.startsWith('itinerary:attachments:') &&
    s !== 'itinerary:places:write' &&
    s !== 'itinerary:confirmation:write'
);
const grant: OAuthGrant = {
  actorId,
  clientId: 'muse',
  grantId: randomUUID(),
  trips: [{ tripId, scopes: previousScopes }],
};
const members = [actorId, peer, guest].map((id, i) => ({
  id,
  displayName: i ? 'Bob' : 'Amy',
  isVirtual: i === 2,
  joinedAt: 'PRIVATE',
  role: 'member',
}));
const expense = {
  tripId,
  requestId: randomUUID(),
  expectedRevision: revision,
  baseCurrency: 'TWD',
  payerId: actorId,
  currency: 'TWD',
  exchangeRate: 1,
  amount: 100,
  category: 'food',
  description: 'Dinner',
  date: '2027-01-14',
  memberIds: [guest, peer, actorId],
  split: { mode: 'equal' },
};
const repayment = {
  tripId,
  requestId: randomUUID(),
  expectedRevision: settlementRevision,
  baseCurrency: 'TWD',
  fromId: peer,
  toId: actorId,
  amount: 20,
};
const redirectUri = 'https://muse.ai/api/hatch/oauth/callback';
const issuer = 'https://budget.example';
const session = { inTransaction: () => true, withTransaction: (f: () => unknown) => f() };
const transactionOptions = () => ({
  session,
  signal: new AbortController().signal,
  maxTimeMS: 20_000,
});
const parent = {
  _id: new mongo.ObjectId(tripId),
  name: 'Trip',
  members: [{ user: new mongo.ObjectId(actorId), role: 'admin' }],
};
const stored = new Map<string, mongo.Document>();
let revoked = false;
const legacyScopes = previousScopes.filter(
  (s) =>
    !s.endsWith(':write') &&
    !s.endsWith(':edit') &&
    !s.endsWith(':delete') &&
    !s.endsWith(':attach')
);
let allowDirect = true;
const db = {
  client: { withSession: (work: (s: typeof session) => unknown) => work(session) },
  collection(name: string) {
    if (name === 'mcpledgerdrafts' || name === 'mcpmemberdrafts')
      return {
        findOne: (q: mongo.Document) => {
          const row = stored.get(q._id);
          return row &&
            Object.entries(q).every(([k, v]) =>
              k === 'purgeAt' ? row[k] > (v as { $gt: Date }).$gt : row[k] === v
            )
            ? row
            : null;
        },
        insertOne: (row: mongo.Document) => stored.set(row._id, structuredClone(row)),
        updateOne: (q: mongo.Document, update: mongo.Document, options: mongo.Document) => {
          expect(options.session).toBe(session);
          const row = stored.get(q._id)!;
          if (row.status !== q.status || row.operationId !== q.operationId)
            return { matchedCount: 0 };
          Object.assign(row, update.$set);
          return { matchedCount: 1 };
        },
      };
    if (name === 'mcpoauthgrants')
      return {
        findOne: () =>
          revoked
            ? null
            : {
                ...grant,
                scope: (allowDirect ? tripScopes : legacyScopes).join(' '),
                _id: grant.grantId,
                redirectUri,
                authVersion: 0,
                clientName: 'Demo',
                generation: 1,
                expiresAt: new Date(Date.now() + 2 * 86400000),
              },
        updateOne: () => ({ matchedCount: revoked ? 0 : 1 }),
      };
    if (name === 'mcpoauthlimits') return { findOneAndUpdate: () => ({ count: 1 }) };
    if (name === 'users') return { findOne: () => ({ authVersion: 0 }) };
    if (name === 'trips')
      return {
        findOne: () => parent,
        findOneAndUpdate: () => parent,
        find: () => ({ sort: () => ({ toArray: () => [parent] }) }),
      };
    return { findOne: () => null };
  },
} as unknown as mongo.Db;
beforeEach(() => {
  stored.clear();
  allowDirect = true;
  parent.members[0].role = 'admin';
  mocks.manageMember.mockImplementation(async (...args) => args.at(-1)(transactionOptions, true));
  revoked = false;
  vi.stubEnv('APP_URL', issuer);
  vi.mocked(dbConnect).mockResolvedValue({ connection: { db } } as unknown as Awaited<
    ReturnType<typeof dbConnect>
  >);
  mocks.roster.mockResolvedValue({ members, revision });
  mocks.detail.mockResolvedValue({
    tripId,
    ledger: { baseCurrency: 'TWD' },
    revision: expenseRevision,
    members,
    expense: { id: expenseId, description: 'Original', amount: 50 },
  });
  mocks.maintain.mockImplementation(async (...args) => args.at(-1)(transactionOptions, true));
  mocks.readSettlement.mockImplementation(() => {
    authorizeLedger(parent);
    return {
      settlementRevision,
      settlement: {
        status: 'outstanding',
        totalExpenses: 100,
        balances: [],
        suggestedTransfers: [{ amount: 20 }],
        payments: [{ note: 'PRIVATE' }],
      },
    };
  });
  mocks.expense.mockImplementation(async (_cmd, _after, finish) =>
    finish(transactionOptions, true)
  );
  mocks.payment.mockImplementation(async (...args) => args.at(-1)(transactionOptions, true));
});
afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

it('exposes 33 tools with all pre-trip-management permissions and does not expand previous grants', async () => {
  const tools = listTools(grant);
  expect(tools).toHaveLength(33);
  const legacy = { ...grant, trips: [{ tripId, scopes: legacyScopes }] };
  expect(listTools(legacy)).toHaveLength(15);
  expect(tools.filter((t) => t.annotations.destructiveHint)).toHaveLength(12);
  expect(await callTool(legacy, 'create_expense', expense)).toMatchObject({
    structuredContent: { error: 'NOT_FOUND' },
  });
  expect(stored.size).toBe(0);
  expect(tools.filter((t) => !t.annotations.readOnlyHint).map((t) => t.name)).toEqual([
    'propose_my_budget',
    'prepare_attachment_upload',
    'propose_itinerary',
    'propose_expense_update',
    'propose_expense_delete',
    'propose_expense_receipts',
    'update_expense',
    'delete_expense',
    'attach_expense_receipts',
    'propose_expense',
    'propose_repayment',
    'propose_virtual_member',
    'propose_rename_member',
    'set_my_budget',
    'update_itinerary',
    'create_expense',
    'record_repayment',
    'create_virtual_member',
    'rename_virtual_member',
    'propose_itinerary_edits',
    'edit_itinerary',
    'propose_expenses',
    'create_expenses',
    'propose_itinerary_batch',
    'append_itinerary_batch',
  ]);
  const previous: OAuthGrant = {
    ...grant,
    trips: [
      { tripId, scopes: ['budget:read', 'itinerary:read', 'budget:draft', 'itinerary:draft'] },
    ],
  };
  expect(listTools(previous)).toHaveLength(7);
  for (const name of [
    'list_members',
    'list_expenses',
    'get_settlement',
    'propose_expense',
    'propose_repayment',
  ]) {
    expect(
      await callTool(
        previous,
        name,
        name === 'propose_expense' ? expense : name === 'propose_repayment' ? repayment : { tripId }
      )
    ).toMatchObject({
      isError: true,
      structuredContent: { error: 'NOT_FOUND', message: expect.any(String) },
    });
  }
  expect(await callTool(grant, 'list_members', { tripId: id() })).toMatchObject({ isError: true });
  expect(await callTool(grant, 'list_members', { tripId, actorId })).toMatchObject({
    structuredContent: { error: 'INVALID_ARGUMENTS' },
  });
  expect(await callTool(grant, 'confirm_expense', expense)).toBeNull();
});
it('checks dependent permissions in both the request and per-trip consent', () => {
  const config = oauthConfig()!;
  const params = {
    client_id: 'muse',
    resource: config.resource,
    response_type: 'code',
    redirect_uri: redirectUri,
    state: 'test',
    code_challenge_method: 'S256',
    code_challenge: hash('x'.repeat(50)),
  };
  for (const scopes of [
    ['members:draft'],
    ['expenses:draft'],
    ['expenses:read'],
    ['repayment:draft', 'members:read'],
    ['settlement:read', 'repayment:draft'],
  ]) {
    expect(tripAccess.safeParse([{ tripId, scopes }]).success).toBe(false);
    expect(
      authorizationRequest(config, { ...params, scope: ['trips:read', ...scopes].join(' ') })
    ).toBeNull();
  }
  expect(
    authorizationRequest(config, {
      ...params,
      scope: ['trips:read', ...tripScopes, 'offline_access'].join(' '),
    })
  ).toBeTruthy();
  expect(
    listTools({ ...grant, trips: [{ tripId, scopes: ['members:read', 'expenses:draft'] }] }).map(
      (t) => t.name
    )
  ).toEqual([
    'list_trips',
    'list_members',
    'propose_expense',
    'propose_expenses',
    'get_draft_status',
  ]);
});
it('selects member identity, excludes payment notes and delegates paged filters', async () => {
  mocks.search.mockResolvedValue({
    ledger: { baseCurrency: 'TWD' },
    items: [],
    summary: { count: 2, total: 110, mySpent: 10 },
    nextCursor: null,
    payers: ['PRIVATE'],
  });
  const reads = await Promise.all([
    callTool(grant, 'list_members', { tripId }),
    callTool(grant, 'get_settlement', { tripId }),
    callTool(grant, 'list_expenses', { tripId, keyword: 'Lunch' }),
  ]);
  expect(reads[0]).toMatchObject({
    structuredContent: {
      revision,
      members: [{ isMe: true }, { isMe: false }, { isVirtual: true }],
    },
  });
  expect(reads[1]).toMatchObject({
    structuredContent: { revision: settlementRevision, suggestedTransfers: [{ amount: 20 }] },
  });
  expect(reads[2]).toMatchObject({ structuredContent: { count: 2, nextCursor: null } });
  expect(mocks.search).toHaveBeenCalledWith(
    db,
    actorId,
    tripId,
    { keyword: 'Lunch' },
    { includeItineraryDayIds: true, includeActivity: true }
  );
  expect(JSON.stringify(reads)).not.toContain('PRIVATE');
});
it.each([
  { mode: 'equal' },
  { mode: 'amount', values: [20, 30, 50] },
  { mode: 'percent', values: [35, null, 15] },
  { mode: 'shares', values: [1, 2, 3] },
])('checks foreign currency and $mode against the real confirmation algorithm', (split) => {
  const prepared = prepareLedger(
    expenseProposal.parse({ ...expense, currency: 'CNY', exchangeRate: 4.555, split }),
    members,
    randomUUID()
  );
  if (prepared?.kind !== 'expenses' || !prepared.input.split) throw new Error('missing expense');
  const input = prepared.input;
  expect(prepared.preview.total).toBe(455.5);
  withLedgerV2(() => {
    authorizeLedger(parent);
    const shares = confirmedExpenseShares({ ...input, split: input.split! }, members);
    expect(shares).toEqual(
      Object.fromEntries(prepared.preview.shares.map((s) => [s.id, s.amount]))
    );
  });
});
it('rejects bad rates, split totals, invalid participants, hidden fields, confirmation and invalid cents', async () => {
  for (const fields of [
    { exchangeRate: 2 },
    { memberIds: [peer, peer] },
    { payerId: id() },
    { attachments: [] },
    { confirmed: true },
    { amount: 1.003 },
    { date: '2027-02-29' },
    { split: { mode: 'amount', values: [1, 2, 3] } },
  ]) {
    expect(await callTool(grant, 'propose_expense', { ...expense, ...fields })).toMatchObject({
      structuredContent: { error: 'INVALID_ARGUMENTS' },
    });
  }
  expect(await callTool(grant, 'propose_repayment', { ...repayment, toId: peer })).toMatchObject({
    isError: true,
  });
  expect(
    await callTool(grant, 'propose_repayment', { ...repayment, expectedRevision: revision })
  ).toMatchObject({ structuredContent: { error: 'SETTLEMENT_CHANGED' } });
  expect(stored.size).toBe(0);
});
const virtualInput = {
  tripId,
  requestId: randomUUID(),
  expectedRevision: revision,
  displayName: 'New guest',
};
it.each([
  ['create_expense', expense, mocks.expense],
  ['record_repayment', repayment, mocks.payment],
  ['create_virtual_member', virtualInput, mocks.manageMember],
  ['rename_virtual_member', { ...virtualInput, memberId: guest }, mocks.manageMember],
] as const)(
  'applies %s once, returns a receipt and hides the request from review',
  async (name, input, write) => {
    const run = () => callTool(grant, name, input, vi.fn());
    const result = await run();
    expect(result?.structuredContent).toEqual({
      tripId,
      requestId: input.requestId,
      status: 'applied',
    });
    expect(await run()).toEqual(result);
    expect(write).toHaveBeenCalledTimes(1);
    const [row] = stored.values();
    expect(row).toMatchObject({ direct: true, status: 'applied' });
    expect(await callTool(grant, 'get_draft_status', { tripId, draftId: row._id })).toMatchObject({
      structuredContent: { error: 'NOT_FOUND' },
    });
    expect(
      await (name.endsWith('_member') ? memberReview : ledgerReview)(db, actorId, row._id)
    ).toBeNull();
  }
);
it('never converts a pending proposal to a write even with full permission', async () => {
  expect(await callTool(grant, 'propose_expense', expense)).toMatchObject({
    structuredContent: { status: 'pending' },
  });
  expect(await callTool(grant, 'create_expense', expense, vi.fn())).toMatchObject({
    structuredContent: { error: 'REQUEST_ID_REUSED' },
  });
  expect(mocks.expense).not.toHaveBeenCalled();
});
it('requires live permission in the expense transaction and retries an interrupted request with the original operation ID', async () => {
  mocks.expense.mockImplementationOnce(async (_cmd, _after, finish) => {
    allowDirect = false;
    await finish(transactionOptions, true);
  });
  const run = () => callTool(grant, 'create_expense', expense, vi.fn());
  expect(await run()).toMatchObject({ structuredContent: { error: 'NOT_FOUND' } });
  const [row] = stored.values();
  expect(row.status).toBe('pending');
  expect(await run()).toMatchObject({ structuredContent: { error: 'NOT_FOUND' } });
  expect(await ledgerReview(db, actorId, row._id)).toBeNull();
  allowDirect = true;
  expect(await run()).toMatchObject({ structuredContent: { status: 'applied' } });
  expect(mocks.expense).toHaveBeenCalledTimes(2);
  expect(mocks.expense.mock.calls[0][0]).toEqual(mocks.expense.mock.calls[1][0]);
});
async function proposeMember(rename = false) {
  const name = rename ? 'propose_rename_member' : 'propose_virtual_member';
  const args = rename ? { ...virtualInput, memberId: guest } : virtualInput;
  const output = await callTool(grant, name, args);
  const [id] = stored.keys();
  expect(output).toMatchObject({
    structuredContent: {
      draftId: expect.stringMatching(/^m_/),
      reviewUrl: issuer + '/settings/assistants/members/' + id,
      status: 'pending',
    },
  });
  expect(await callTool(grant, name, args)).toEqual(output);
  expect(stored.size).toBe(1);
  const review = await memberReview(db, actorId, id);
  expect(review).toMatchObject({
    memberId: rename ? guest : null,
    previousName: rename ? 'Bob' : null,
    existingNames: rename ? ['Amy', 'Bob'] : ['Amy', 'Bob', 'Bob'],
    displayName: 'New guest',
  });
  const form = new FormData();
  form.set('decision', 'apply');
  form.set('displayName', ' Edited guest ');
  return { identity: { id, actorId, tripId, operationId: review!.operationId }, form };
}
it.each([true, false])(
  'binds the reviewed virtual member operation and retries only once (rename=%s)',
  async (rename) => {
    const { identity, form } = await proposeMember(rename);
    expect(mocks.manageMember).not.toHaveBeenCalled();
    expect(await memberReview(db, peer, identity.id)).toBeNull();
    expect(
      await callTool(grant, 'propose_virtual_member', { ...virtualInput, displayName: 'Other' })
    ).toMatchObject({ structuredContent: { error: 'REQUEST_ID_REUSED' } });
    await expect(
      decideMember(db, { ...identity, operationId: randomUUID() }, form)
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    form.set('memberId', peer);
    form.set('role', 'admin');
    form.set('displayName', rename ? ' Bob ' : ' ');
    expect(await decideMember(db, identity, form)).toBe('invalid');
    form.set('displayName', ' Edited guest ');
    expect(await decideMember(db, identity, form)).toBe('applied');
    expect(await decideMember(db, identity, form)).toBe('applied');
    expect(mocks.manageMember).toHaveBeenCalledTimes(1);
    expect(mocks.manageMember).toHaveBeenCalledWith(
      db,
      actorId,
      tripId,
      rename ? 'member.rename' : 'member.create',
      {
        client_request_id: identity.operationId,
        expected_revision: revision,
        display_name: 'Edited guest',
      },
      expect.any(String),
      rename ? guest : undefined,
      expect.any(Function)
    );
    const request = { tripId, draftId: identity.id };
    const result = await callTool(grant, 'get_draft_status', request);
    expect(result).toMatchObject({ structuredContent: { status: 'applied' } });
    expect(JSON.stringify(result)).not.toContain('Edited guest');
    const other: OAuthGrant = { ...grant, grantId: randomUUID() };
    expect(await callTool(other, 'get_draft_status', request)).toMatchObject({ isError: true });
  }
);
it('rejects real or unknown members, unchanged names, stale revisions and ungranted or privileged fields', async () => {
  for (const [fields, error] of [
    [{ memberId: peer }, 'NOT_FOUND'],
    [{ memberId: id() }, 'NOT_FOUND'],
    [{ displayName: 'Bob' }, 'NO_CHANGES'],
    [{ expectedRevision: settlementRevision }, 'RESOURCE_CHANGED'],
    [{ displayName: ' ' }, 'INVALID_ARGUMENTS'],
    [{ role: 'admin' }, 'INVALID_ARGUMENTS'],
    [{ tripId: id() }, 'NOT_FOUND'],
  ] as const) {
    expect(
      await callTool(grant, 'propose_rename_member', {
        ...virtualInput,
        memberId: guest,
        ...fields,
      })
    ).toMatchObject({ structuredContent: { error } });
  }
  const readOnly: OAuthGrant = { ...grant, trips: [{ tripId, scopes: ['members:read'] }] };
  expect(await callTool(readOnly, 'propose_virtual_member', virtualInput)).toMatchObject({
    isError: true,
  });
  parent.members[0].role = 'member';
  expect(await callTool(grant, 'propose_virtual_member', virtualInput)).toMatchObject({
    isError: true,
  });
  expect(stored.size).toBe(0);
});
it.each(['demoted', 'revoked', 'expired', 'discarded', 'conflict'])(
  'protects a virtual member draft when %s',
  async (reason) => {
    const { identity, form } = await proposeMember();
    if (reason === 'demoted') {
      parent.members[0].role = 'member';
      expect(await memberReview(db, actorId, identity.id)).toBeNull();
      expect(
        await callTool(grant, 'get_draft_status', { tripId, draftId: identity.id })
      ).toMatchObject({ isError: true });
      await expect(decideMember(db, identity, form)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    } else if (reason === 'revoked') {
      mocks.manageMember.mockImplementationOnce(async (...args) => {
        revoked = true;
        await args.at(-1)(transactionOptions, true);
      });
      await expect(decideMember(db, identity, form)).rejects.toMatchObject({ code: 'FORBIDDEN' });
      expect(stored.get(identity.id)?.status).toBe('pending');
    } else {
      if (reason === 'discarded') form.set('decision', 'discard');
      if (reason === 'expired') stored.get(identity.id)!.expiresAt = new Date(0);
      if (reason === 'conflict')
        mocks.manageMember.mockImplementationOnce(async (...args) => {
          await args.at(-1)(transactionOptions, false);
          throw Error('RESOURCE_CHANGED');
        });
      expect(await decideMember(db, identity, form)).toBe(reason);
      if (reason !== 'conflict') expect(mocks.manageMember).not.toHaveBeenCalled();
    }
  }
);
async function propose(p: typeof expense | typeof repayment = expense) {
  const output = await callTool(grant, 'payerId' in p ? 'propose_expense' : 'propose_repayment', p);
  expect(output).toMatchObject({ structuredContent: { status: 'pending' } });
  const [id] = stored.keys();
  const row = await ledgerReview(db, actorId, id);
  if (!row) throw new Error('missing review');
  const identity = { actorId, tripId, id, operationId: row.operationId };
  const decide = (payload: unknown = p, decision = 'apply') => {
    const form = new FormData();
    form.set('proposal', JSON.stringify(payload));
    form.set('decision', decision);
    return decideLedger(db, identity, form, vi.fn());
  };
  return { id, output, decide };
}
it('creates once, protects review scope and only writes the edited split on explicit Web confirmation', async () => {
  const { id, output, decide } = await propose();
  expect(output).toMatchObject({
    structuredContent: {
      preview: { shares: [{ id: actorId, amount: 33.34 }, { amount: 33.33 }, { amount: 33.33 }] },
    },
  });
  expect(await callTool(grant, 'propose_expense', expense)).toEqual(output);
  expect(await callTool(grant, 'propose_expense', { ...expense, amount: 300 })).toMatchObject({
    structuredContent: { error: 'REQUEST_ID_REUSED' },
  });
  expect(await ledgerReview(db, peer, id)).toBeNull();
  const otherGrant: OAuthGrant = { ...grant, grantId: randomUUID() };
  expect(await callTool(otherGrant, 'get_draft_status', { tripId, draftId: id })).toMatchObject({
    isError: true,
  });
  expect(await decide({ ...expense, memberIds: [id + 'invalid'] })).toBe('invalid');
  expect(await decide({ ...expense, currency: 'CNY' })).toBe('invalid');
  expect(mocks.expense).not.toHaveBeenCalled();
  expect(await decide({ ...expense, amount: 99 })).toBe('applied');
  expect(
    mocks.expense.mock.calls[0][0].input.splits.map((s: { share_amount: number }) => s.share_amount)
  ).toEqual([33, 33, 33]);
  expect(await decide()).toBe('applied');
  expect(mocks.expense).toHaveBeenCalledTimes(1);
  const outputStatus = await callTool(grant, 'get_draft_status', { tripId, draftId: id });
  expect(outputStatus).toMatchObject({ structuredContent: { status: 'applied' } });
  expect(JSON.stringify(outputStatus)).not.toMatch(/Dinner|shareAmount|preview/);
});
it('locks itinerary links on expense creation even when the original draft omitted them', async () => {
  const { decide } = await propose(expense);
  expect(await decide({ ...expense, itineraryDayIds: [id()] })).toBe('invalid');
  expect(mocks.expense).not.toHaveBeenCalled();
  const links = [id(), id()];
  const itineraryActivity = { dayId: links[0], activityId: id() };
  expect(await decide({ ...expense, itineraryActivity })).toBe('invalid');
  const original = expenseProposal.parse({ ...expense, itineraryDayIds: links, itineraryActivity });
  expect(
    parseEdit(original, { ...expense, itineraryActivity: { dayId: links[1], activityId: id() } })
  ).toMatchObject({ itineraryActivity });
  expect(parseEdit(original, { ...expense, itineraryDayIds: [] })).toMatchObject({
    itineraryDayIds: links,
  });
});
it('binds the original settlement revision and records a rejected receipt as a conflict', async () => {
  const { decide } = await propose(repayment);
  expect(parseEdit(repaymentProposal.parse(repayment), expense)).toBeNull();
  mocks.payment.mockImplementationOnce(async (...args) => {
    await args.at(-1)(transactionOptions, false);
    throw new Error('SETTLEMENT_CHANGED');
  });
  expect(await decide({ ...repayment, expectedRevision: revision, amount: 12 })).toBe('conflict');
  expect(mocks.payment.mock.calls[0][4]).toMatchObject({
    amount: 12,
    expected_revision: settlementRevision,
  });
  expect(await decide()).toBe('conflict');
  expect(mocks.payment).toHaveBeenCalledTimes(1);
});
it('recovers a lost repayment response without replaying the payment or exposing edits', async () => {
  const { id, decide } = await propose(repayment);
  mocks.payment.mockImplementationOnce(async (...args) => {
    await args.at(-1)(transactionOptions, true);
    throw new Error('connection lost');
  });
  expect(await decide({ ...repayment, note: 'PRIVATE', amount: 12 })).toBe('applied');
  expect(await decide()).toBe('applied');
  expect(mocks.payment).toHaveBeenCalledTimes(1);
  const result = await callTool(grant, 'get_draft_status', { tripId, draftId: id });
  expect(result).toMatchObject({ structuredContent: { status: 'applied' } });
  expect(JSON.stringify(result)).not.toMatch(/PRIVATE|amount|note/);
});
it('aborts the transaction if the grant was revoked while the reviewer submitted', async () => {
  const { id, decide } = await propose();
  mocks.expense.mockImplementationOnce(async (_cmd, _after, finish) => {
    revoked = true;
    await finish(transactionOptions, true);
  });
  await expect(decide()).rejects.toThrow('FORBIDDEN');
  expect(stored.get(id)?.status).toBe('pending');
});
it('aborts on changed roster', async () => {
  const { decide } = await propose();
  mocks.roster.mockResolvedValue({ members, revision: 'c'.repeat(64) });
  expect(await decide()).toBe('conflict');
});
it('does not apply discarded, expired or revoked proposals', async () => {
  const a = await propose(repayment);
  expect(await a.decide({}, 'discard')).toBe('discarded');
  expect(await a.decide()).toBe('discarded');
  stored.clear();
  const b = await propose();
  revoked = true;
  await expect(b.decide()).rejects.toThrow('FORBIDDEN');
  revoked = false;
  vi.useFakeTimers();
  vi.advanceTimersByTime(86400001);
  expect(await b.decide()).toBe('expired');
  expect(mocks.expense).not.toHaveBeenCalled();
  expect(mocks.payment).not.toHaveBeenCalled();
});

const expenseId = id(),
  expenseRevision = 'c'.repeat(64);
const remove = {
  tripId,
  expenseId,
  baseCurrency: 'TWD',
  requestId: randomUUID(),
  expectedRevision: expenseRevision,
};
const update = { ...remove, changes: { mode: 'basic', description: 'Lunch' } };
const split = {
  ...remove,
  changes: {
    mode: 'split',
    payerId: peer,
    memberIds: expense.memberIds,
    category: 'food',
    description: 'Lunch',
    date: expense.date,
    currency: 'USD',
    amount: 10,
    exchangeRate: 30.01,
    split: { mode: 'percent', values: [20, 30, 50] },
  },
};
it('requires expense history, draft and explicit edit access on the same trip, with separate deletion consent', async () => {
  const old = previousScopes.filter((s) => s !== 'expenses:edit' && s !== 'expenses:delete');
  const restricted: OAuthGrant = {
    ...grant,
    trips: [
      { tripId, scopes: old },
      {
        tripId: id(),
        scopes: ['members:read', 'expenses:read', 'expenses:draft', 'expenses:edit'],
      },
    ],
  };
  expect(listTools({ ...grant, trips: [restricted.trips[0]] })).toHaveLength(26);
  expect(listTools(restricted).map((t) => t.name)).not.toContain('update_expense');
  for (const [tool, input] of [
    ['get_expense', { tripId, expenseId }],
    ['update_expense', update],
    ['propose_expense_delete', remove],
    ['delete_expense', remove],
  ] as const)
    expect(await callTool(restricted, tool, input)).toMatchObject({
      structuredContent: { error: 'NOT_FOUND' },
    });
  expect(mocks.detail).not.toHaveBeenCalled();
  expect(await callTool(grant, 'get_expense', { tripId, expenseId })).toMatchObject({
    structuredContent: { revision: expenseRevision, expense: { id: expenseId } },
  });
  expect(mocks.detail).toHaveBeenCalledWith(
    db,
    actorId,
    tripId,
    expenseId,
    expect.any(String),
    true
  );
  for (const missing of ['expenses:read', 'expenses:draft', 'expenses:edit']) {
    expect(
      tripAccess.safeParse([{ tripId, scopes: previousScopes.filter((s) => s !== missing) }])
        .success
    ).toBe(false);
  }
});
it('validates the expense revision, current currency, membership and complete split before storing', async () => {
  for (const [args, error] of [
    [{ ...update, expectedRevision: revision }, 'RESOURCE_CHANGED'],
    [{ ...update, baseCurrency: 'USD' }, 'LEDGER_CURRENCY_MISMATCH'],
    [{ ...update, changes: { mode: 'basic' } }, 'INVALID_ARGUMENTS'],
    [{ ...update, changes: { ...update.changes, amount: 2 } }, 'INVALID_ARGUMENTS'],
    [{ ...split, changes: { ...split.changes, payerId: id() } }, 'INVALID_ARGUMENTS'],
    [
      { ...split, changes: { ...split.changes, split: { mode: 'percent', values: [30, 20, 10] } } },
      'INVALID_ARGUMENTS',
    ],
  ] as const)
    expect(await callTool(grant, 'update_expense', args)).toMatchObject({
      structuredContent: { error },
    });
  mocks.detail.mockResolvedValueOnce(null);
  expect(await callTool(grant, 'delete_expense', remove)).toMatchObject({
    structuredContent: { error: 'NOT_FOUND' },
  });
  expect(stored.size).toBe(0);
});
it.each([
  ['update_expense', update, 'expense.update'],
  ['delete_expense', remove, 'expense.delete'],
] as const)(
  'replays %s even if the expense disappeared and the commit response was lost',
  async (name, input, operation) => {
    mocks.maintain.mockImplementationOnce(async (...args) => {
      await args.at(-1)(transactionOptions, true);
      throw new Error('lost response');
    });
    const run = () => callTool(grant, name, input, vi.fn());
    const result = await run();
    expect(result?.structuredContent).toEqual({
      status: 'applied',
      tripId,
      requestId: input.requestId,
    });
    mocks.detail.mockResolvedValue(null);
    expect(await run()).toEqual(result);
    expect(mocks.detail).toHaveBeenCalledTimes(1);
    expect(mocks.maintain).toHaveBeenCalledTimes(1);
    expect(mocks.maintain.mock.calls[0].slice(1, 5)).toEqual([
      actorId,
      tripId,
      expenseId,
      operation,
    ]);
    expect(mocks.maintain.mock.calls[0][5]).toEqual({
      client_request_id: expect.any(String),
      expected_revision: expenseRevision,
      base_currency: 'TWD',
      ...(operation === 'expense.update'
        ? { mode: 'basic', changes: { description: 'Lunch' } }
        : {}),
    });
  }
);
async function changeDraft(input: typeof update | typeof split | typeof remove) {
  const result = await callTool(
    grant,
    'changes' in input ? 'propose_expense_update' : 'propose_expense_delete',
    input
  );
  expect(result).toMatchObject({ structuredContent: { status: 'pending' } });
  const [row] = stored.values();
  const identity = { actorId, tripId, id: row._id, operationId: row.operationId };
  expect(await ledgerReview(db, actorId, row._id)).toMatchObject({
    before: { id: expenseId, description: 'Original' },
  });
  const decide = (fields: Record<string, string>) => {
    const form = new FormData();
    form.set('decision', 'apply');
    for (const [k, v] of Object.entries(fields)) form.set(k, v);
    return decideLedger(db, identity, form, vi.fn());
  };
  return { row, decide, result };
}
it('locks the target and basic edit fields during review and prevents request reuse across operations', async () => {
  const { decide } = await changeDraft(update);
  for (const [name, input] of [
    ['update_expense', update],
    ['propose_expense_delete', remove],
    ['propose_expense', { ...expense, requestId: update.requestId }],
  ] as const)
    expect(await callTool(grant, name, input)).toMatchObject({
      structuredContent: { error: 'REQUEST_ID_REUSED' },
    });
  for (const edits of [
    { expenseId: id(), description: 'x' },
    { description: 'x', amount: 3 },
    { date: expense.date },
  ])
    expect(await decide({ proposal: JSON.stringify(edits) })).toBe('invalid');
  expect(mocks.maintain).not.toHaveBeenCalled();
  expect(await decide({ proposal: JSON.stringify({ description: 'Edited' }) })).toBe('applied');
  expect(mocks.maintain.mock.calls[0][5].changes).toEqual({ description: 'Edited' });
});
it('recomputes foreign split amounts in canonical order and validates reviewed currency', async () => {
  const { result, decide } = await changeDraft(split);
  expect(result).toMatchObject({
    structuredContent: {
      preview: {
        total: 300.1,
        shares: [
          { id: actorId, amount: 150.05 },
          { id: peer, amount: 90.03 },
          { id: guest, amount: 60.02 },
        ],
      },
    },
  });
  const { mode: _mode, ...fields } = split.changes;
  expect(
    await decide({ proposal: JSON.stringify({ ...expense, ...fields, currency: 'JPY' }) })
  ).toBe('invalid');
  expect(
    await decide({ proposal: JSON.stringify({ ...expense, ...fields, description: 'Edited' }) })
  ).toBe('applied');
  const target = { source: 'ledger', id: [...stored.keys()][0] };
  const detail = await activityDetail(db, actorId, target);
  expect(detail?.changes).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ field: 'description', before: 'Original', after: 'Edited' }),
      expect.objectContaining({ field: 'shares', label: 'Amy', after: 150.05, unit: 'TWD' }),
    ])
  );
  expect(detail?.canUndo).toBe(false);
  await expect(undoActivity(db, actorId, target)).rejects.toThrow('FORBIDDEN');
  expect(mocks.maintain.mock.calls[0][5]).toMatchObject({
    mode: 'split',
    expected_revision: expenseRevision,
    changes: {
      description: 'Edited',
      payer_id: peer,
      splits: [
        { user_id: guest, share_amount: 60.02 },
        { user_id: peer, share_amount: 90.03 },
        { user_id: actorId, share_amount: 150.05 },
      ],
    },
  });
});
it('requires explicit Web confirmation to delete and checks live permission inside the transaction', async () => {
  const { row, decide } = await changeDraft(remove);
  expect(await decide({})).toBe('invalid');
  expect(await decide({ acceptDeletion: 'on', proposal: '{}' })).toBe('invalid');
  expect(mocks.maintain).not.toHaveBeenCalled();
  mocks.maintain.mockImplementationOnce(async (...args) => {
    allowDirect = false;
    await args.at(-1)(transactionOptions, true);
  });
  await expect(decide({ acceptDeletion: 'on' })).rejects.toThrow('FORBIDDEN');
  expect(row.status).toBe('pending');
  expect(await ledgerReview(db, actorId, row._id)).toBeNull();
  expect(await callTool(grant, 'get_draft_status', { tripId, draftId: row._id })).toMatchObject({
    structuredContent: { error: 'NOT_FOUND' },
  });
  allowDirect = true;
  expect(await decide({ acceptDeletion: 'on' })).toBe('applied');
  expect(await decide({ acceptDeletion: 'on' })).toBe('applied');
  expect(mocks.maintain).toHaveBeenCalledTimes(2);
});
it('persists a terminal conflict instead of retrying against a newer expense', async () => {
  mocks.maintain.mockImplementationOnce(async (...args) => {
    await args.at(-1)(transactionOptions, false);
    throw new Error('RESOURCE_CHANGED');
  });
  for (let i = 0; i < 2; i++)
    expect(await callTool(grant, 'update_expense', update, vi.fn())).toMatchObject({
      structuredContent: { error: 'RESOURCE_CHANGED' },
    });
  expect(mocks.maintain).toHaveBeenCalledTimes(1);
});

it('restores the prior virtual name with the post-write roster revision and a new request id', async () => {
  const { identity, form } = await proposeMember(true);
  const target = { source: 'member', id: identity.id };
  const committed = 'c'.repeat(64);
  mocks.manageMember.mockImplementationOnce(async (...args) =>
    args.at(-1)(transactionOptions, true, committed)
  );
  await decideMember(db, identity, form);
  expect(await activityDetail(db, actorId, target)).toMatchObject({
    canUndo: true,
    changes: [{ field: 'name', before: 'Bob', after: 'Edited guest' }],
  });
  parent.members[0].role = 'member';
  await expect(undoActivity(db, actorId, target)).rejects.toThrow('FORBIDDEN');
  parent.members[0].role = 'admin';
  await undoActivity(db, actorId, target);
  expect(mocks.manageMember).toHaveBeenLastCalledWith(
    db,
    actorId,
    tripId,
    'member.rename',
    {
      expected_revision: committed,
      client_request_id: expect.not.stringContaining(identity.operationId),
      display_name: 'Bob',
    },
    expect.any(String),
    guest,
    expect.any(Function)
  );
  expect((await activityDetail(db, actorId, target))?.restoredAt).toBeInstanceOf(Date);
});

function expenseBatch() {
  const { tripId, expectedRevision, baseCurrency, ...first } = expense;
  return {
    tripId,
    expectedRevision,
    baseCurrency,
    expenses: [
      first,
      {
        ...first,
        requestId: randomUUID(),
        payerId: peer,
        description: 'Train',
        memberIds: [actorId, peer],
        amount: 75,
      },
      {
        ...first,
        requestId: randomUUID(),
        payerId: guest,
        description: 'Taxi',
        split: { mode: 'percent', values: [20, 30, 50] },
      },
    ],
  };
}
it('creates independently reviewable drafts for three payers and reuses the single-item request key', async () => {
  const batch = expenseBatch();
  const run = () => callTool(grant, 'propose_expenses', batch);
  const first = await run();
  expect(first?.structuredContent).toMatchObject({
    tripId,
    status: 'pending',
    results: batch.expenses.map(({ requestId }) => ({
      requestId,
      status: 'pending',
      draftId: expect.stringMatching(/^e_/),
      reviewUrl: expect.stringContaining(issuer),
      preview: expect.anything(),
    })),
  });
  expect(await run()).toEqual(first);
  const [draft, second] = stored.values();
  expect(stored.size).toBe(3);
  expect((await callTool(grant, 'propose_expense', expense))?.structuredContent).toMatchObject({
    draftId: draft._id,
  });
  const form = new FormData();
  form.set('decision', 'discard');
  expect(
    await decideLedger(
      db,
      { actorId, tripId, id: draft._id, operationId: draft.operationId },
      form,
      vi.fn()
    )
  ).toBe('discarded');
  expect((await run())?.structuredContent).toMatchObject({
    status: 'partial',
    results: [
      { status: 'discarded' },
      { status: 'pending', draftId: second._id },
      { status: 'pending' },
    ],
  });
  expect(await callTool(grant, 'create_expenses', batch, vi.fn())).toMatchObject({
    isError: true,
    structuredContent: { results: batch.expenses.map(() => ({ error: 'REQUEST_ID_REUSED' })) },
  });
  expect(mocks.expense).not.toHaveBeenCalled();
});
it('applies each split once and matches both reordered retries and single writes', async () => {
  const batch = expenseBatch();
  const run = () => callTool(grant, 'create_expenses', batch, vi.fn());
  const first = await run();
  expect(first?.structuredContent).toEqual({
    tripId,
    status: 'applied',
    results: batch.expenses.map(({ requestId }) => ({ tripId, requestId, status: 'applied' })),
  });
  expect(mocks.expense.mock.calls.map(([cmd]) => cmd.input.payer_id)).toEqual([
    actorId,
    peer,
    guest,
  ]);
  expect(mocks.expense.mock.calls[1][0].input.splits).toHaveLength(2);
  expect(mocks.expense.mock.calls[2][0].input.splits).toEqual([
    { user_id: guest, share_amount: 20 },
    { user_id: peer, share_amount: 30 },
    { user_id: actorId, share_amount: 50 },
  ]);
  batch.expenses.reverse();
  expect((await run())?.structuredContent).toMatchObject({
    results: batch.expenses.map(({ requestId }) => ({ requestId, status: 'applied' })),
  });
  expect(await callTool(grant, 'create_expense', expense, vi.fn())).toMatchObject({
    structuredContent: { status: 'applied' },
  });
  batch.expenses[1].amount++;
  expect((await run())?.structuredContent).toMatchObject({
    status: 'partial',
    results: [{ status: 'applied' }, { error: 'REQUEST_ID_REUSED' }, { status: 'applied' }],
  });
  expect(mocks.expense).toHaveBeenCalledTimes(3);
});
it('isolates invalid members, malformed amounts and item-level trip overrides', async () => {
  for (const bad of [{ payerId: id() }, { amount: -1 }, { tripId: id() }]) {
    const batch = expenseBatch();
    batch.expenses[0].requestId = randomUUID();
    Object.assign(batch.expenses[1], bad);
    const output = await callTool(grant, 'create_expenses', batch, vi.fn());
    expect(output?.structuredContent).toMatchObject({
      status: 'partial',
      results: [
        { status: 'applied' },
        {
          requestId: batch.expenses[1].requestId,
          status: 'failed',
          error: 'INVALID_ARGUMENTS',
          message: expect.any(String),
        },
        { status: 'applied' },
      ],
    });
  }
  expect(mocks.expense).toHaveBeenCalledTimes(6);
});
it('retries an unknown outcome alone with its original operation ID after a timeout', async () => {
  const batch = expenseBatch();
  mocks.expense.mockRejectedValueOnce(new Error('PRIVATE'));
  const result = await callTool(grant, 'create_expenses', batch, vi.fn());
  expect(result?.structuredContent).toMatchObject({
    status: 'partial',
    results: [
      { status: 'unknown', error: 'WRITE_FAILED' },
      { status: 'applied' },
      { status: 'applied' },
    ],
  });
  expect(JSON.stringify(result)).not.toContain('PRIVATE');
  expect(
    await callTool(
      grant,
      'create_expenses',
      { ...batch, expenses: batch.expenses.slice(0, 1) },
      vi.fn()
    )
  ).toMatchObject({ structuredContent: { status: 'applied' } });
  expect(mocks.expense.mock.calls[3][0]).toEqual(mocks.expense.mock.calls[0][0]);
  expect(await callTool(grant, 'create_expenses', batch, vi.fn())).toMatchObject({
    structuredContent: { status: 'applied' },
  });
  expect(mocks.expense).toHaveBeenCalledTimes(4);
});
it('rejects invalid envelopes, duplicate IDs and missing write permission before doing any work', async () => {
  const batch = expenseBatch();
  const first = batch.expenses[0];
  for (const bad of [
    { expenses: [] },
    { expenses: Array.from({ length: 11 }, () => ({ ...first, requestId: randomUUID() })) },
    { expenses: [first, { ...first, requestId: first.requestId.toUpperCase() }] },
    { expenses: [first, {}] },
    { direct: true },
  ]) {
    expect(await callTool(grant, 'create_expenses', { ...batch, ...bad })).toMatchObject({
      isError: true,
      structuredContent: { error: 'INVALID_BATCH' },
    });
  }
  const legacy = { ...grant, trips: [{ tripId, scopes: legacyScopes }] };
  expect(listTools(legacy).map((t) => t.name)).not.toContain('create_expenses');
  expect(await callTool(legacy, 'create_expenses', batch)).toMatchObject({
    structuredContent: { error: 'NOT_FOUND' },
  });
  expect(await callTool({ actorId, trips: grant.trips }, 'propose_expenses', batch)).toBeNull();
  expect(stored.size).toBe(0);
  expect(mocks.expense).not.toHaveBeenCalled();
});
it('rechecks live grants between operations and never silently downgrades writes to drafts', async () => {
  mocks.expense.mockImplementationOnce(async (_cmd, _after, finish) => {
    await finish(transactionOptions, true);
    revoked = true;
  });
  const result = await callTool(grant, 'create_expenses', expenseBatch(), vi.fn());
  expect(result?.structuredContent).toMatchObject({
    status: 'partial',
    results: [{ status: 'applied' }, { error: 'NOT_FOUND' }, { error: 'NOT_FOUND' }],
  });
  expect(mocks.expense).toHaveBeenCalledTimes(1);
  expect(stored.size).toBe(1);
});
