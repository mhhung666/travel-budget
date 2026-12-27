import type { TransactionOptions } from '@/lib/mongoDeadline';
import { ledgerChanges, type Audit } from './activityChanges';
import { randomUUID } from 'node:crypto';
import { mongo } from 'mongoose';
import { directResult, operationIdentity } from './direct';
import { requestGuard } from './insertOnce';
import { ROUTES } from '@/constants/routes';
import { getEnv } from '@/lib/env';
import { withLedgerV2 } from '@/lib/ledger';
import { roster } from '@/lib/memberManagement';
import { TripWriteError, withTripWriteInDatabase } from '@/lib/tripWriteTransaction';
import type { AfterResponse } from '@/lib/expenseCreate';
import { hasScope, mutationScope, type ExtraScope, type OAuthGrant } from './access';
import {
  finalizeDraftUploads,
  MAX_ATTACHMENTS_PER_ITEM,
  insertDraftWithUploads,
  signDraftAttachments,
  type StoredDraftAttachment,
} from './attachments';
import { hash, oauthConfig } from './oauth/config';
import { draftGrant, memberTrips, withinLimit } from './oauth/grants';
import type { ActivityLink, ExpenseEditContext } from '@travel-budget/contracts';
import {
  expenseUpdateProposal,
  expenseDeleteProposal,
  expenseReceiptsProposal,
  expenseScope,
  expenseScopes,
  proposalActivity,
  proposalUploadIds,
  proposalItineraryDayIds,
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

export type StoredDraftItineraryDay = {
  id: string;
  dayNumber: number;
  title: string;
};

export type LinkedActivity = ActivityLink & { dayNumber: number; title: string; revision: number };

async function linkedActivity(
  db: mongo.Db,
  tripId: string,
  activityId: string,
  options?: TransactionOptions
): Promise<LinkedActivity | undefined> {
  const day = await db
    .collection<{
      _id: mongo.ObjectId;
      dayNumber: number;
      activities: { _id: mongo.ObjectId; title: string; revision?: number }[];
    }>('itinerarydays')
    .findOne(
      { trip: new mongo.ObjectId(tripId), 'activities._id': new mongo.ObjectId(activityId) },
      {
        ...options?.(),
        projection: {
          dayNumber: 1,
          'activities._id': 1,
          'activities.title': 1,
          'activities.revision': 1,
        },
      }
    );
  const activity = day?.activities.find((a) => a._id.toString() === activityId);
  if (!day || !activity) return undefined;
  return {
    dayId: day._id.toString(),
    dayNumber: day.dayNumber,
    activityId,
    title: activity.title,
    revision: activity.revision ?? 0,
  };
}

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
  beforeActivity?: LinkedActivity;
  activity?: LinkedActivity;
  beforeItineraryDayIds?: string[];
  beforeItineraryDays?: StoredDraftItineraryDay[];
  itineraryDays?: StoredDraftItineraryDay[];
  requiredScope?: ReturnType<typeof expenseScope>;
  requiredScopes?: ExtraScope[];
  attachments?: StoredDraftAttachment[];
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
async function resolveTripItineraryDays(
  db: mongo.Db,
  tripId: string,
  dayIds: readonly string[],
  requireAll: boolean
): Promise<StoredDraftItineraryDay[] | null> {
  if (!dayIds.length) return [];
  const docs = await db
    .collection<{ _id: mongo.ObjectId; dayNumber: number; title?: string }>('itinerarydays')
    .find(
      {
        _id: { $in: dayIds.map((id) => new mongo.ObjectId(id)) },
        trip: new mongo.ObjectId(tripId),
      },
      { projection: { _id: 1, dayNumber: 1, title: 1 } }
    )
    .toArray();
  if (requireAll && docs.length !== dayIds.length) return null;
  const byId = new Map(
    docs.map((d) => [
      d._id.toString(),
      { id: d._id.toString(), dayNumber: d.dayNumber, title: d.title ?? '' },
    ])
  );
  // Daily spending allocates rounding remainders in stored order. Show that order at review.
  return dayIds.map((id) => byId.get(id)).filter((d): d is StoredDraftItineraryDay => !!d);
}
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
    | 'propose_expense_receipts'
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
    propose_expense_receipts: expenseReceiptsProposal,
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
  const extras = 'draftId' in input ? [] : expenseScopes(input);
  const allowed = (required: readonly ExtraScope[]) =>
    grant.trips.some(
      (t) =>
        t.tripId === tripId &&
        hasScope(t.scopes, needed) &&
        required.every((s) => hasScope(t.scopes, s))
    );
  if (!config || !allowed(extras)) return hidden;
  const authorize = (options?: TransactionOptions) =>
    draftGrant(db, config, kind, { ...ref, direct }, options, extras);
  const access = await authorize();
  if (!access) return hidden;
  if ('draftId' in input) {
    const found = await drafts(db).findOne({ ...ref, kind, _id: input.draftId });
    if (!found || found.direct) return hidden;
    const required = expenseScopes(found.proposal);
    if (
      required.length &&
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
      preview: prepareProposal(row.proposal, row.members, row.operationId, row.attachments)
        ?.preview,
    };
  };
  const lookup = () => drafts(db).findOne({ _id, ...ref });
  const previous = await lookup();
  if (previous) return response(previous);
  const guard = requestGuard(db, lookup, authorize, response);
  if (!(await withinLimit(db, 'ledger:' + actorId + ':' + clientId, 20)))
    return guard.recover('RATE_LIMITED');
  const context = await listMembers(db, actorId, tripId);
  if (context.ledger.baseCurrency !== input.baseCurrency)
    return guard.recover('LEDGER_CURRENCY_MISMATCH');
  let before: Draft['before'];
  let beforeItineraryDayIds: string[] | undefined;
  const requestedActivity = proposalActivity(input);
  let beforeActivity: LinkedActivity | undefined;
  let participants: Participant[] = context.members;
  if ('expenseId' in input) {
    const current = await getExpense(
      db,
      actorId,
      tripId,
      input.expenseId,
      requestedActivity !== undefined
    );
    if (!current) return guard.recover('NOT_FOUND');
    if (current.ledger.baseCurrency !== input.baseCurrency)
      return guard.recover('LEDGER_CURRENCY_MISMATCH');
    if (current.revision !== input.expectedRevision) return guard.recover('RESOURCE_CHANGED');
    const { itineraryDayIds: existingDayIds, activityId, ...beforeExpense } = current.expense;
    if (activityId && requestedActivity !== undefined) {
      beforeActivity = await linkedActivity(db, tripId, activityId);
      if (!beforeActivity) return guard.recover('RESOURCE_CHANGED');
    }
    before = beforeExpense;
    beforeItineraryDayIds = existingDayIds ?? [];
    participants = current.members.map((m) => ({ ...m, isVirtual: m.isVirtual === true }));
  } else if (expense) {
    if (input.expectedRevision !== context.revision) return guard.recover('RESOURCE_CHANGED');
  } else {
    const latest = await settlement(db, actorId, tripId);
    if (
      latest.revision !== input.expectedRevision ||
      latest.ledger.baseCurrency !== input.baseCurrency
    )
      return guard.recover('SETTLEMENT_CHANGED');
  }
  const operationId = randomUUID();
  const members = participants.map(({ id, displayName, isVirtual }) => ({
    id,
    displayName,
    isVirtual,
  }));
  const activity = requestedActivity
    ? await linkedActivity(db, tripId, requestedActivity.activityId)
    : undefined;
  if (requestedActivity && activity?.dayId !== requestedActivity.dayId)
    return guard.recover('RESOURCE_CHANGED');
  const requestedDayIds = proposalItineraryDayIds(input);
  let itineraryDays: StoredDraftItineraryDay[] | undefined;
  let beforeItineraryDays: StoredDraftItineraryDay[] | undefined;
  if (requestedDayIds !== undefined) {
    const resolved = await resolveTripItineraryDays(db, tripId, requestedDayIds, true);
    if (!resolved) return guard.recover('ITINERARY_DAY_NOT_FOUND');
    itineraryDays = resolved;
    if (beforeItineraryDayIds?.length) {
      beforeItineraryDays =
        (await resolveTripItineraryDays(db, tripId, beforeItineraryDayIds, false)) ?? [];
    }
  }
  const uploadIds = proposalUploadIds(input);
  if ('expenseId' in input && 'uploadIds' in input) {
    const existingExpense = await db
      .collection<{ attachments?: unknown[] }>('expenses')
      .findOne(
        { _id: new mongo.ObjectId(input.expenseId), trip: new mongo.ObjectId(tripId) },
        { projection: { attachments: 1 } }
      );
    if (
      existingExpense &&
      (existingExpense.attachments?.length ?? 0) + uploadIds.length > MAX_ATTACHMENTS_PER_ITEM
    )
      return guard.recover('ATTACHMENT_LIMIT');
  }
  if (!prepareProposal(input, members, operationId)) return { error: 'INVALID_ARGUMENTS' };
  const now = Date.now();
  const expiresAt = new Date(Math.min(now + day, access.expiresAt.getTime()));
  const primaryScope = expenseScope(input);
  const draft: Draft = {
    _id,
    ...ref,
    ...(direct ? { direct: true } : {}),
    kind,
    proposal: input,
    ...(primaryScope ? { requiredScope: primaryScope } : {}),
    ...(extras.length ? { requiredScopes: extras } : {}),
    ...(before ? { before } : {}),
    ...(beforeActivity && { beforeActivity }),
    ...(activity && { activity }),
    ...(beforeItineraryDayIds !== undefined ? { beforeItineraryDayIds } : {}),
    ...(beforeItineraryDays?.length ? { beforeItineraryDays } : {}),
    ...(itineraryDays?.length ? { itineraryDays } : {}),
    members,
    rosterRevision: context.revision,
    operationId,
    status: 'pending',
    createdAt: new Date(now),
    expiresAt,
    purgeAt: new Date(now + 31 * day),
  };
  const stored = await insertDraftWithUploads<Draft>(
    db,
    draft,
    'receipt',
    uploadIds,
    (value, options) => drafts(db).insertOne(value, options),
    guard
  );
  return 'error' in stored ? stored : response(stored);
}
export async function pendingLedgerDrafts(
  db: mongo.Db,
  actorId: string,
  grantIds: string[],
  tripId?: string
) {
  if (!grantIds.length) return [];
  return drafts(db)
    .find(
      {
        actorId,
        ...(tripId ? { tripId } : {}),
        direct: { $ne: true },
        grantId: { $in: grantIds },
        status: 'pending',
        expiresAt: { $gt: new Date() },
      },
      {
        projection: {
          grantId: 1,
          tripId: 1,
          createdAt: 1,
          clientId: 1,
          expiresAt: 1,
          kind: 1,
          requiredScope: 1,
          requiredScopes: 1,
        },
      }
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
    expenseScopes(draft.proposal)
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
  const state = status(draft);
  const attachments = state === 'pending' ? await signDraftAttachments(draft.attachments) : [];
  return {
    id,
    tripId,
    tripName,
    clientName,
    before: draft.before,
    beforeActivity: draft.beforeActivity,
    activity: draft.activity,
    beforeItineraryDays: draft.beforeItineraryDays ?? [],
    itineraryDays: draft.itineraryDays ?? [],
    attachments,
    kind,
    proposal,
    members,
    expiresAt,
    operationId,
    status: state,
  };
}
class DraftContextChanged extends Error {}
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
  async function finish(
    options: TransactionOptions,
    next: Exclude<Draft['status'], 'pending'>,
    audit?: Audit
  ) {
    if (!(await draftGrant(db, config, draft.kind, draft, options, expenseScopes(draft.proposal))))
      throw new TripWriteError('FORBIDDEN');
    if (next === 'applied') {
      const current = await roster(db, options, actorId, tripId, getEnv().JWT_SECRET);
      if (current.revision !== draft.rosterRevision) throw new DraftContextChanged();
      // A move/rename can leave the expense revision unchanged while invalidating the review.
      for (const stop of [draft.beforeActivity, draft.activity]) {
        if (!stop) continue;
        const now = await linkedActivity(db, tripId, stop.activityId, options);
        if (
          !now ||
          now.dayId !== stop.dayId ||
          now.dayNumber !== stop.dayNumber ||
          now.revision !== stop.revision ||
          now.title !== stop.title
        )
          throw new DraftContextChanged();
      }
    }
    const saved = await drafts(db).updateOne(
      { _id: id, actorId, tripId, operationId, status: 'pending', expiresAt: { $gt: new Date() } },
      { $set: { status: next, decidedAt: new Date(), ...(audit && { audit }) } },
      options()
    );
    if (!saved.matchedCount) throw new TripWriteError('CONFLICT');
    await finalizeDraftUploads(
      db,
      options().session,
      tripId,
      id,
      draft.attachments,
      next === 'applied' ? 'committed' : 'retired',
      options
    );
  }
  const close = (next: 'discarded' | 'conflict') =>
    withTripWriteInDatabase(db, tripId, actorId, async (_, options) => {
      await finish(options, next);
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
    } else if (form && 'expenseId' in draft.proposal && 'uploadIds' in draft.proposal) {
      if (form.has('proposal')) return 'invalid';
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
    const prepared =
      reviewed && prepareProposal(reviewed, draft.members, operationId, draft.attachments);
    if (!reviewed || !prepared || prepared.kind !== draft.kind) return 'invalid';
    const onReceipt = (
      options: TransactionOptions,
      committed: boolean,
      meta?: {
        revision?: string;
        before?: ExpenseEditContext['expense'];
        beforeItineraryDayIds?: string[];
        incomplete?: boolean;
      }
    ) =>
      finish(
        options,
        committed ? 'applied' : 'conflict',
        committed
          ? ledgerChanges(
              reviewed,
              draft.members,
              meta?.before ?? draft.before,
              meta?.revision,
              meta?.incomplete,
              {
                beforeActivity: draft.beforeActivity,
                activity: draft.activity,
                beforeItineraryDayIds: meta?.beforeItineraryDayIds ?? draft.beforeItineraryDayIds,
                itineraryDayLabels: new Map(
                  [...(draft.beforeItineraryDays ?? []), ...(draft.itineraryDays ?? [])].map(
                    (d) => [
                      d.id,
                      d.title ? `Day ${d.dayNumber} · ${d.title}` : `Day ${d.dayNumber}`,
                    ]
                  )
                ),
              }
            )
          : undefined
      );
    try {
      if ('operation' in prepared && prepared.operation === 'expense.attach_receipts') {
        const { attachExpenseReceipts } = await import('@/lib/expenseMaintenance');
        await attachExpenseReceipts(
          db,
          actorId,
          tripId,
          prepared.expenseId,
          prepared.input,
          getEnv().JWT_SECRET,
          onReceipt
        );
      } else if ('operation' in prepared) {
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
          onReceipt,
          ...('itineraryDayIds' in prepared && prepared.itineraryDayIds !== undefined
            ? [{ itineraryDayIds: prepared.itineraryDayIds }]
            : [])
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
      if (error instanceof DraftContextChanged) return close('conflict');
      // Includes a concurrent confirmation or a lost commit response. Never issue a new UUID.
      const latest = await ownedDraft(db, actorId, id, form === null);
      if (latest && status(latest.draft) !== 'pending') return status(latest.draft);
      throw error;
    }
  });
}
