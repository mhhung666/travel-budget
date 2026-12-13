import { randomUUID } from 'node:crypto';
import type { mongo } from 'mongoose';
import { directResult, operationIdentity } from './direct';
import { insertOnce } from './insertOnce';
import { ROUTES } from '@/constants/routes';
import { getEnv } from '@/lib/env';
import { withLedgerV2 } from '@/lib/ledger';
import { roster } from '@/lib/memberManagement';
import { TripWriteError, withTripWriteInDatabase } from '@/lib/tripWriteTransaction';
import type { AfterResponse } from '@/lib/expenseCreate';
import { hasScope, mutationScope, type OAuthGrant } from './access';
import { hash, oauthConfig } from './oauth/config';
import { draftGrant, memberTrips, withinLimit } from './oauth/grants';
import type { ExpenseEditContext } from '@travel-budget/contracts';
import {
  expenseUpdateProposal,
  expenseDeleteProposal,
  expenseScope,
  prepareProposal,
  parseLedgerReview,
  type LedgerProposal,
} from './expenseChanges';
import { getExpense, listMembers, settlement } from './ledgerReads';
import {
  expenseProposal,
  repaymentProposal,
  ledgerDraftId,
  ledgerStatusSchema,
  type Participant,
} from './ledgerProposal';

type Draft = {
  direct?: boolean;
  _id: string;
  actorId: string;
  tripId: string;
  grantId: string;
  clientId: string;
  kind: 'expenses' | 'repayment';
  proposal: LedgerProposal;
  before?: ExpenseEditContext['expense'];
  requiredScope?: ReturnType<typeof expenseScope>;
  members: Participant[];
  rosterRevision: string;
  operationId: string;
  decidedAt?: Date;
  status: 'pending' | 'applied' | 'discarded' | 'conflict';
  createdAt: Date;
  expiresAt: Date;
  purgeAt: Date;
};
const drafts = (db: mongo.Db) => db.collection<Draft>('mcpledgerdrafts');
const hidden = { error: 'NOT_FOUND' } as const;
const day = 86400000;
function status(row: Draft) {
  return row.status === 'pending' && row.expiresAt.getTime() <= Date.now() ? 'expired' : row.status;
}
function summary(row: Draft, issuer: string) {
  return {
    tripId: row.tripId,
    draftId: row._id,
    status: status(row),
    reviewUrl: issuer + ROUTES.LEDGER_DRAFT(row._id),
    expiresAt: row.expiresAt.toISOString(),
  };
}

export async function ledgerDraftTool(
  db: mongo.Db,
  grant: OAuthGrant,
  name:
    | 'propose_expense_update'
    | 'propose_expense_delete'
    | 'propose_expense'
    | 'propose_repayment'
    | 'get_draft_status',
  args: unknown,
  direct = false,
  afterResponse?: AfterResponse
) {
  const parsed = {
    propose_expense: expenseProposal,
    propose_expense_update: expenseUpdateProposal,
    propose_expense_delete: expenseDeleteProposal,
    propose_repayment: repaymentProposal,
    get_draft_status: ledgerStatusSchema,
  }[name].safeParse(args);
  if (!parsed.success) return { error: 'INVALID_ARGUMENTS' };
  const input = parsed.data;
  const { actorId, clientId, grantId } = grant;
  const { tripId } = input;
  const ref = { actorId, clientId, grantId, tripId };
  const expense =
    'draftId' in input
      ? input.draftId.startsWith('e_')
      : 'payerId' in input || 'expenseId' in input;
  const kind = expense ? 'expenses' : 'repayment';
  const config = oauthConfig();
  const needed = mutationScope(kind, direct);
  const extra = 'draftId' in input ? undefined : expenseScope(input);
  const allowed = (required?: Draft['requiredScope']) =>
    grant.trips.some(
      (t) =>
        t.tripId === tripId &&
        hasScope(t.scopes, needed) &&
        (!required || hasScope(t.scopes, required))
    );
  if (!config || !allowed(extra)) return hidden;
  const access = await draftGrant(db, config, kind, { ...ref, direct }, undefined, extra);
  if (!access || !(await memberTrips(db, actorId, [tripId])).length) return hidden;
  if ('draftId' in input) {
    const found = await drafts(db).findOne({ ...ref, kind, _id: input.draftId });
    if (!found || found.direct) return hidden;
    const required = expenseScope(found.proposal);
    if (
      required &&
      (!allowed(required) || !(await draftGrant(db, config, kind, ref, undefined, required)))
    )
      return hidden;
    return summary(found, config.issuer);
  }
  const _id = (expense ? 'e_' : 'r_') + hash(JSON.stringify([grantId, tripId, input.requestId]));
  const response = async (row: Draft) => {
    if (!!row.direct !== direct || JSON.stringify(row.proposal) !== JSON.stringify(input))
      return { error: 'REQUEST_ID_REUSED' };
    if (direct)
      return directResult(
        row,
        await decideLedger(
          db,
          operationIdentity(row),
          null,
          afterResponse ?? (await import('next/server')).after
        )
      );
    return {
      ...summary(row, config.issuer),
      baseCurrency: input.baseCurrency,
      preview: prepareProposal(row.proposal, row.members, row.operationId)?.preview,
    };
  };
  const previous = await drafts(db).findOne({ _id, ...ref });
  if (previous) return response(previous);
  if (!(await withinLimit(db, 'ledger:' + actorId + ':' + clientId, 20)))
    return { error: 'RATE_LIMITED' };
  const context = await listMembers(db, actorId, tripId);
  if (context.ledger.baseCurrency !== input.baseCurrency)
    return { error: 'LEDGER_CURRENCY_MISMATCH' };
  let before: Draft['before'];
  let participants: Participant[] = context.members;
  if ('expenseId' in input) {
    const current = await getExpense(db, actorId, tripId, input.expenseId);
    if (!current) return hidden;
    if (current.ledger.baseCurrency !== input.baseCurrency)
      return { error: 'LEDGER_CURRENCY_MISMATCH' };
    if (current.revision !== input.expectedRevision) return { error: 'RESOURCE_CHANGED' };
    before = current.expense;
    participants = current.members.map((m) => ({ ...m, isVirtual: m.isVirtual === true }));
  } else if (expense) {
    if (input.expectedRevision !== context.revision) return { error: 'RESOURCE_CHANGED' };
  } else {
    const latest = await settlement(db, actorId, tripId);
    if (
      latest.revision !== input.expectedRevision ||
      latest.ledger.baseCurrency !== input.baseCurrency
    )
      return { error: 'SETTLEMENT_CHANGED' };
  }
  const operationId = randomUUID();
  const members = participants.map(({ id, displayName, isVirtual }) => ({
    id,
    displayName,
    isVirtual,
  }));
  if (!prepareProposal(input, members, operationId)) return { error: 'INVALID_ARGUMENTS' };
  const now = Date.now();
  const draft: Draft = {
    _id,
    ...ref,
    ...(direct ? { direct: true } : {}),
    kind,
    proposal: input,
    ...(extra ? { requiredScope: extra } : {}),
    ...(!direct && before ? { before } : {}),
    members,
    rosterRevision: context.revision,
    operationId,
    status: 'pending',
    createdAt: new Date(now),
    expiresAt: new Date(Math.min(now + day, access.expiresAt.getTime())),
    purgeAt: new Date(now + 31 * day),
  };
  const stored = await insertOnce<Draft>(
    draft,
    (value) => drafts(db).insertOne(value),
    () => drafts(db).findOne({ _id, ...ref })
  );
  return response(stored);
}
export async function pendingLedgerDrafts(db: mongo.Db, actorId: string, grantIds: string[]) {
  if (!grantIds.length) return [];
  return drafts(db)
    .find(
      {
        actorId,
        direct: { $ne: true },
        grantId: { $in: grantIds },
        status: 'pending',
        expiresAt: { $gt: new Date() },
      },
      { projection: { grantId: 1, tripId: 1, createdAt: 1, kind: 1, requiredScope: 1 } }
    )
    .sort({ createdAt: -1 })
    .limit(50)
    .toArray();
}
async function ownedDraft(db: mongo.Db, actorId: string, id: string, direct = false) {
  const config = oauthConfig();
  if (!config || !ledgerDraftId.safeParse(id).success) return null;
  const draft = await drafts(db).findOne({ _id: id, actorId });
  if (!draft || !!draft.direct !== direct) return null;
  const access = await draftGrant(
    db,
    config,
    draft.kind,
    draft,
    undefined,
    expenseScope(draft.proposal)
  );
  if (!access) return null;
  const [trip] = await memberTrips(db, actorId, [draft.tripId]);
  if (!trip) return null;
  return { draft, config, tripName: trip.name, clientName: access.clientName };
}
export async function ledgerReview(db: mongo.Db, actorId: string, id: string) {
  const found = await ownedDraft(db, actorId, id);
  if (!found) return null;
  const { draft, clientName, tripName } = found;
  const { tripId, kind, proposal, members, expiresAt, operationId } = draft;
  return {
    id,
    tripId,
    tripName,
    clientName,
    before: draft.before,
    kind,
    proposal,
    members,
    expiresAt,
    operationId,
    status: status(draft),
  };
}
class RosterChanged extends Error {}
type Identity = { actorId: string; tripId: string; id: string; operationId: string };
export async function decideLedger(
  db: mongo.Db,
  identity: Identity,
  form: FormData | null,
  afterResponse: AfterResponse
) {
  const { id, actorId, tripId, operationId } = identity;
  const found = await ownedDraft(db, actorId, id, form === null);
  if (!found || found.draft.operationId !== operationId || found.draft.tripId !== tripId)
    throw new TripWriteError('FORBIDDEN');
  const { draft, config } = found;
  if (status(draft) !== 'pending') return status(draft);
  const decision = form === null ? 'apply' : form.get('decision');
  if (
    (form !== null && form.getAll('decision').length !== 1) ||
    (decision !== 'apply' && decision !== 'discard')
  )
    return 'invalid';
  // This runs inside the existing ledger transaction, before its receipt becomes visible.
  // A concurrent revoke/discard or a changed roster must abort all effects, including notifications.
  async function finish(session: mongo.ClientSession, next: Exclude<Draft['status'], 'pending'>) {
    if (!(await draftGrant(db, config, draft.kind, draft, session, expenseScope(draft.proposal))))
      throw new TripWriteError('FORBIDDEN');
    if (next === 'applied') {
      const current = await roster(db, session, actorId, tripId, getEnv().JWT_SECRET);
      if (current.revision !== draft.rosterRevision) throw new RosterChanged();
    }
    const saved = await drafts(db).updateOne(
      { _id: id, actorId, tripId, operationId, status: 'pending', expiresAt: { $gt: new Date() } },
      { $set: { status: next, decidedAt: new Date() } },
      { session }
    );
    if (!saved.matchedCount) throw new TripWriteError('CONFLICT');
  }
  const close = (next: 'discarded' | 'conflict') =>
    withTripWriteInDatabase(db, tripId, actorId, async (session) => {
      await finish(session, next);
      return next;
    });
  return withLedgerV2(async () => {
    if (decision === 'discard') return close('discarded');
    let reviewed: LedgerProposal | null = draft.proposal;
    if (form && expenseScope(draft.proposal) === 'expenses:delete') {
      if (
        form.getAll('acceptDeletion').length !== 1 ||
        form.get('acceptDeletion') !== 'on' ||
        form.has('proposal')
      )
        return 'invalid';
    } else if (form) {
      const raw = form.get('proposal');
      if (typeof raw !== 'string' || raw.length > 16384 || form.getAll('proposal').length !== 1)
        return 'invalid';
      let value: unknown;
      try {
        value = JSON.parse(raw);
      } catch {
        return 'invalid';
      }
      reviewed = parseLedgerReview(draft.proposal, value);
    }
    const prepared = reviewed && prepareProposal(reviewed, draft.members, operationId);
    if (!prepared || prepared.kind !== draft.kind) return 'invalid';
    const onReceipt = (session: mongo.ClientSession, committed: boolean) =>
      finish(session, committed ? 'applied' : 'conflict');
    try {
      if ('operation' in prepared) {
        const { maintainExpense } = await import('@/lib/expenseMaintenance');
        await maintainExpense(
          db,
          actorId,
          tripId,
          prepared.expenseId,
          prepared.operation,
          prepared.input,
          getEnv().JWT_SECRET,
          undefined,
          onReceipt
        );
      } else if (prepared.kind === 'expenses') {
        const { createExpenseForActor } = await import('@/lib/expenseCreate');
        await createExpenseForActor(
          { tripId, actorId, input: prepared.input },
          afterResponse,
          onReceipt
        );
      } else {
        const { writePayment } = await import('@/lib/paymentWrite');
        const { deliverPaymentNotification } = await import('@/lib/notify');
        await writePayment(
          db,
          actorId,
          tripId,
          'payment.create',
          prepared.input,
          getEnv().JWT_SECRET,
          undefined,
          deliverPaymentNotification,
          onReceipt
        );
      }
      return 'applied';
    } catch (error) {
      if (error instanceof RosterChanged) return close('conflict');
      // Includes a concurrent confirmation or a lost commit response. Never issue a new UUID.
      const latest = await ownedDraft(db, actorId, id, form === null);
      if (latest && status(latest.draft) !== 'pending') return status(latest.draft);
      throw error;
    }
  });
}
