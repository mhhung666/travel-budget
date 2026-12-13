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
import { listMembers, settlement } from './ledgerReads';
import {
  expenseProposal,
  repaymentProposal,
  ledgerDraftId,
  ledgerStatusSchema,
  parseEdit,
  prepareLedger,
  type Proposal,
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
  proposal: Proposal;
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
  name: 'propose_expense' | 'propose_repayment' | 'get_draft_status',
  args: unknown,
  direct = false,
  afterResponse?: AfterResponse
) {
  const parsed = (
    name === 'propose_expense'
      ? expenseProposal
      : name === 'propose_repayment'
        ? repaymentProposal
        : ledgerStatusSchema
  ).safeParse(args);
  if (!parsed.success) return { error: 'INVALID_ARGUMENTS' };
  const input = parsed.data;
  const { actorId, clientId, grantId } = grant;
  const { tripId } = input;
  const ref = { actorId, clientId, grantId, tripId };
  const expense = 'draftId' in input ? input.draftId.startsWith('e_') : 'payerId' in input;
  const kind = expense ? 'expenses' : 'repayment';
  const config = oauthConfig();
  const needed = mutationScope(kind, direct);
  if (!config || !grant.trips.some((t) => t.tripId === tripId && hasScope(t.scopes, needed)))
    return hidden;
  const access = await draftGrant(db, config, kind, { ...ref, direct });
  if (!access || !(await memberTrips(db, actorId, [tripId])).length) return hidden;
  if ('draftId' in input) {
    const found = await drafts(db).findOne({ ...ref, kind, _id: input.draftId });
    return found && !found.direct ? summary(found, config.issuer) : hidden;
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
      preview: prepareLedger(row.proposal, row.members, row.operationId)?.preview,
    };
  };
  const previous = await drafts(db).findOne({ _id, ...ref });
  if (previous) return response(previous);
  if (!(await withinLimit(db, 'ledger:' + actorId + ':' + clientId, 20)))
    return { error: 'RATE_LIMITED' };
  const context = await listMembers(db, actorId, tripId);
  if (context.ledger.baseCurrency !== input.baseCurrency)
    return { error: 'LEDGER_CURRENCY_MISMATCH' };
  if (expense) {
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
  const members = context.members.map(({ id, displayName, isVirtual }) => ({
    id,
    displayName,
    isVirtual,
  }));
  if (!prepareLedger(input, members, operationId)) return { error: 'INVALID_ARGUMENTS' };
  const now = Date.now();
  const draft: Draft = {
    _id,
    ...ref,
    ...(direct ? { direct: true } : {}),
    kind,
    proposal: input,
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
      { projection: { grantId: 1, tripId: 1, createdAt: 1, kind: 1 } }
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
  const access = await draftGrant(db, config, draft.kind, draft);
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
    if (!(await draftGrant(db, config, draft.kind, draft, session)))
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
    let reviewed: Proposal | null = draft.proposal;
    if (form) {
      const raw = form.get('proposal');
      if (typeof raw !== 'string' || raw.length > 16384 || form.getAll('proposal').length !== 1)
        return 'invalid';
      let value: unknown;
      try {
        value = JSON.parse(raw);
      } catch {
        return 'invalid';
      }
      reviewed = parseEdit(draft.proposal, value);
    }
    const prepared = reviewed && prepareLedger(reviewed, draft.members, operationId);
    if (!prepared || prepared.kind !== draft.kind) return 'invalid';
    const onReceipt = (session: mongo.ClientSession, committed: boolean) =>
      finish(session, committed ? 'applied' : 'conflict');
    try {
      if (prepared.kind === 'expenses') {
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
