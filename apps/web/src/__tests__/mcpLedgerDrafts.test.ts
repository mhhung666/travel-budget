// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { mongo } from 'mongoose';
import { it, expect, afterEach, beforeEach, vi } from 'vitest';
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
  payment: vi.fn(),
  roster: vi.fn(),
  manageMember: vi.fn(),
  readSettlement: vi.fn(),
  search: vi.fn(),
}));
vi.mock('@/lib/mongodb', () => ({ dbConnect: vi.fn() }));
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
const grant: OAuthGrant = {
  actorId,
  clientId: 'demo',
  grantId: randomUUID(),
  trips: [{ tripId, scopes: [...tripScopes] }],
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
const redirectUri = 'https://demo.example/callback';
const issuer = 'https://budget.example';
const session = { inTransaction: () => true, withTransaction: (f: () => unknown) => f() };
const parent = {
  _id: new mongo.ObjectId(tripId),
  name: 'Trip',
  members: [{ user: new mongo.ObjectId(actorId), role: 'admin' }],
};
const stored = new Map<string, mongo.Document>();
let revoked = false;
const legacyScopes = tripScopes.filter(
  (s) => !s.endsWith(':write') && s !== 'itinerary:edit' && s !== 'itinerary:delete'
);
let allowDirect = true;
const db = {
  client: { withSession: (work: (s: typeof session) => unknown) => work(session) },
  collection(name: string) {
    if (name === 'mcpledgerdrafts' || name === 'mcpmemberdrafts')
      return {
        findOne: (q: mongo.Document) => {
          const row = stored.get(q._id);
          return row && Object.entries(q).every(([k, v]) => row[k] === v) ? row : null;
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
  mocks.manageMember.mockImplementation(async (...args) => args.at(-1)(session, true));
  revoked = false;
  vi.stubEnv('APP_URL', issuer);
  vi.stubEnv(
    'MCP_OAUTH_CLIENTS',
    JSON.stringify([{ id: 'demo', name: 'Demo', redirectUris: [redirectUri] }])
  );
  vi.mocked(dbConnect).mockResolvedValue({ connection: { db } } as unknown as Awaited<
    ReturnType<typeof dbConnect>
  >);
  mocks.roster.mockResolvedValue({ members, revision });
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
  mocks.expense.mockImplementation(async (_cmd, _after, finish) => finish(session, true));
  mocks.payment.mockImplementation(async (...args) => args.at(-1)(session, true));
});
afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

it('exposes 21 tools only with complete permission and does not expand previous grants', async () => {
  const tools = listTools(grant);
  expect(tools).toHaveLength(21);
  const legacy = { ...grant, trips: [{ tripId, scopes: legacyScopes }] };
  expect(listTools(legacy)).toHaveLength(13);
  expect(tools.filter((t) => t.annotations.destructiveHint)).toHaveLength(7);
  expect(await callTool(legacy, 'create_expense', expense)).toMatchObject({
    structuredContent: { error: 'NOT_FOUND' },
  });
  expect(stored.size).toBe(0);
  expect(tools.filter((t) => !t.annotations.readOnlyHint).map((t) => t.name)).toEqual([
    'propose_my_budget',
    'propose_itinerary',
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
  ]);
  const previous: OAuthGrant = {
    ...grant,
    trips: [
      { tripId, scopes: ['budget:read', 'itinerary:read', 'budget:draft', 'itinerary:draft'] },
    ],
  };
  expect(listTools(previous)).toHaveLength(6);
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
    client_id: 'demo',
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
  ).toEqual(['list_trips', 'list_members', 'propose_expense', 'get_draft_status']);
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
  expect(mocks.search).toHaveBeenCalledWith(db, actorId, tripId, { keyword: 'Lunch' });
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
    await finish(session, true);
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
        await args.at(-1)(session, true);
      });
      await expect(decideMember(db, identity, form)).rejects.toMatchObject({ code: 'FORBIDDEN' });
      expect(stored.get(identity.id)?.status).toBe('pending');
    } else {
      if (reason === 'discarded') form.set('decision', 'discard');
      if (reason === 'expired') stored.get(identity.id)!.expiresAt = new Date(0);
      if (reason === 'conflict')
        mocks.manageMember.mockImplementationOnce(async (...args) => {
          await args.at(-1)(session, false);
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
it('binds the original settlement revision and records a rejected receipt as a conflict', async () => {
  const { decide } = await propose(repayment);
  expect(parseEdit(repaymentProposal.parse(repayment), expense)).toBeNull();
  mocks.payment.mockImplementationOnce(async (...args) => {
    await args.at(-1)(session, false);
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
    await args.at(-1)(session, true);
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
    await finish(session, true);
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
