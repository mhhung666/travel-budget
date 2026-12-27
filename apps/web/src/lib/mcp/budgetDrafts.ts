import type { TransactionOptions } from '@/lib/mongoDeadline';
import { randomUUID } from 'node:crypto';
import type { mongo } from 'mongoose';
import { directResult, operationIdentity } from './direct';
import { requestGuard } from './insertOnce';
import { z } from 'zod';
import {
  budgetV2Input,
  clientRequestIdSchema,
  currencyCodeSchema,
  expenseCategories,
  expenseCategorySchema,
  idSchema,
  isPositiveCentAmount,
  MAX_EXPENSE_AMOUNT,
  resourceRevisionSchema,
  type BudgetFields,
} from '@travel-budget/contracts';
import { ROUTES } from '@/constants/routes';
import { readBudget } from '@/lib/budgetRead';
import { withLedgerV2 } from '@/lib/ledger';
import { TripWriteError, withTripWriteInDatabase } from '@/lib/tripWriteTransaction';
import { auditChanges, type Audit } from './activityChanges';
import { normalizeBudget } from '@/lib/budgetWrite';
import { webSettingsRevision, writeBudgetInTripTransaction } from '@/lib/webSettingsWrite';
import { hasScope, mutationScope, type OAuthGrant } from './access';
import { hash, oauthConfig } from './oauth/config';
import { draftGrant, memberTrips, withinLimit } from './oauth/grants';

const amount = z.number().min(0.01).max(MAX_EXPENSE_AMOUNT).refine(isPositiveCentAmount);
export const proposalSchema = z
  .strictObject({
    tripId: idSchema,
    requestId: clientRequestIdSchema,
    expectedRevision: resourceRevisionSchema,
    baseCurrency: currencyCodeSchema,
    setTotal: amount.optional(),
    setCategories: z
      .array(z.strictObject({ category: expenseCategorySchema, amount }))
      .min(1)
      .max(expenseCategories.length)
      .refine((rows) => new Set(rows.map((r) => r.category)).size === rows.length)
      .optional(),
  })
  .refine((p) => p.setTotal !== undefined || !!p.setCategories?.length);
export const draftIdSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export const statusSchema = z.strictObject({ tripId: idSchema, draftId: draftIdSchema });
type Proposal = z.infer<typeof proposalSchema>;
type Draft = {
  direct?: boolean;
  _id: string;
  actorId: string;
  grantId: string;
  clientId: string;
  tripId: string;
  proposal: Proposal;
  before: BudgetFields | null;
  operationId: string;
  decidedAt?: Date;
  status: 'pending' | 'applied' | 'discarded' | 'conflict';
  createdAt: Date;
  expiresAt: Date;
  purgeAt: Date;
};
const drafts = (db: mongo.Db) => db.collection<Draft>('mcpbudgetdrafts');
const day = 86400000;
function status(draft: Draft) {
  return draft.status === 'pending' && draft.expiresAt.getTime() <= Date.now()
    ? 'expired'
    : draft.status;
}
export function budgetChanges(before: BudgetFields | null, proposal: Proposal) {
  const rows: {
    field: 'total' | BudgetFields['categories'][number]['category'];
    from: number | null;
    to: number;
  }[] = [];
  if (proposal.setTotal !== undefined)
    rows.push({ field: 'total', from: before?.total ?? null, to: proposal.setTotal });
  for (const { category, amount } of proposal.setCategories ?? []) {
    rows.push({
      field: category,
      from: before?.categories.find((c) => c.category === category)?.amount ?? null,
      to: amount,
    });
  }
  return rows;
}

// The immutable proposal fixes the fields a reviewer can edit. Never accept a replacement budget from a form.
export function reviewedBudget(
  before: BudgetFields | null,
  proposal: Proposal,
  data: FormData | null
) {
  const categories = new Map((before?.categories ?? []).map((c) => [c.category, c.amount]));
  let total = before?.total ?? null;
  for (const { field, to } of budgetChanges(before, proposal)) {
    const values = data === null ? [String(to)] : data.getAll('amount:' + field);
    const raw = values[0];
    if (
      values.length !== 1 ||
      typeof raw !== 'string' ||
      !/^\d{1,10}(?:\.\d{1,2})?$/.test(raw) ||
      !isPositiveCentAmount(Number(raw))
    )
      return null;
    if (field === 'total') total = Number(raw);
    else categories.set(field, Number(raw));
  }
  return {
    total,
    categories: Array.from(categories, ([category, amount]) => ({ category, amount })),
  };
}

function summary(draft: Draft, issuer: string) {
  return {
    draftId: draft._id,
    tripId: draft.tripId,
    status: status(draft),
    expiresAt: draft.expiresAt.toISOString(),
    reviewUrl: issuer + ROUTES.BUDGET_DRAFT(draft._id),
  };
}
const hidden = { error: 'NOT_FOUND' } as const;

export async function budgetDraftTool(
  db: mongo.Db,
  grant: OAuthGrant,
  name: 'propose_my_budget' | 'get_draft_status',
  args: unknown,
  direct = false
) {
  const parsed =
    name === 'propose_my_budget' ? proposalSchema.safeParse(args) : statusSchema.safeParse(args);
  if (!parsed.success) return { error: 'INVALID_ARGUMENTS' };
  const input = parsed.data;
  const tripId = input.tripId.toLowerCase();
  const { actorId, grantId, clientId } = grant;
  const ref = { actorId, grantId, clientId, tripId };
  const config = oauthConfig();
  const needed = mutationScope('budget', direct);
  if (!config || !grant.trips.some((t) => t.tripId === tripId && hasScope(t.scopes, needed)))
    return hidden;
  const authorize = (options?: TransactionOptions) =>
    draftGrant(db, config, 'budget', { ...ref, direct }, options);
  const access = await authorize();
  if (!access) return hidden;
  if ('draftId' in input) {
    const draft = await drafts(db).findOne({ _id: input.draftId, ...ref });
    return draft && !draft.direct ? summary(draft, config.issuer) : hidden;
  }
  const proposal = { ...input, tripId, requestId: input.requestId.toLowerCase() };
  const _id = hash(JSON.stringify([grantId, tripId, proposal.requestId]));
  const response = async (row: Draft) => {
    if (!!row.direct !== direct || JSON.stringify(row.proposal) !== JSON.stringify(proposal))
      return { error: 'REQUEST_ID_REUSED' };
    if (direct) return directResult(row, await decideBudget(db, operationIdentity(row), null));
    return {
      ...summary(row, config.issuer),
      baseCurrency: proposal.baseCurrency,
      changes: budgetChanges(row.before, proposal),
    };
  };
  const lookup = () => drafts(db).findOne({ _id, ...ref });
  const existing = await lookup();
  if (existing) return response(existing);
  const guard = requestGuard(db, lookup, authorize, response);
  if (!(await withinLimit(db, 'propose:' + actorId + ':' + clientId, 20)))
    return guard.recover('RATE_LIMITED');
  const context = await readBudget(db, actorId, tripId);
  if (context.ledger.baseCurrency !== proposal.baseCurrency)
    return guard.recover('LEDGER_CURRENCY_MISMATCH');
  if (context.revision !== proposal.expectedRevision) return guard.recover('RESOURCE_CHANGED');
  if (!budgetChanges(context.budget, proposal).some((c) => c.from !== c.to))
    return guard.recover('NO_CHANGES');
  const now = Date.now();
  const draft: Draft = {
    _id,
    ...ref,
    ...(direct ? { direct: true } : {}),
    proposal,
    before: context.budget,
    operationId: randomUUID(),
    status: 'pending',
    createdAt: new Date(now),
    expiresAt: new Date(Math.min(now + day, access.expiresAt.getTime())),
    purgeAt: new Date(now + 31 * day),
  };
  const stored = await guard.insert(draft, (value, options) =>
    drafts(db).insertOne(value, options())
  );
  return response(stored);
}

// Only identifiers for the latest pending reviews, never amounts or previous budget snapshots.
export async function pendingBudgetDrafts(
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
      { projection: { grantId: 1, tripId: 1, createdAt: 1, clientId: 1, expiresAt: 1 } }
    )
    .sort({ createdAt: -1 })
    .limit(50)
    .toArray();
}

export async function budgetReview(db: mongo.Db, actorId: string, id: string) {
  const config = oauthConfig();
  if (!config || !draftIdSchema.safeParse(id).success) return null;
  const draft = await drafts(db).findOne({ _id: id, actorId });
  if (!draft || draft.direct) return null;
  const access = await draftGrant(db, config, 'budget', draft);
  if (!access) return null;
  const [trip] = await memberTrips(db, actorId, [draft.tripId]);
  if (!trip) return null;
  return {
    id,
    actorId,
    tripId: trip.id,
    tripName: trip.name,
    clientName: access.clientName,
    operationId: draft.operationId,
    expiresAt: draft.expiresAt,
    status: status(draft),
    currency: draft.proposal.baseCurrency,
    changes: budgetChanges(draft.before, draft.proposal),
  };
}

export type ReviewIdentity = { id: string; actorId: string; tripId: string; operationId: string };
export async function decideBudget(db: mongo.Db, identity: ReviewIdentity, data: FormData | null) {
  const config = oauthConfig();
  const { id, actorId, tripId, operationId } = identity;
  const decision = data === null ? 'apply' : data.get('decision');
  if (
    !config ||
    (data !== null && data.getAll('decision').length !== 1) ||
    (decision !== 'discard' && decision !== 'apply')
  )
    return 'invalid';
  return withLedgerV2(() =>
    withTripWriteInDatabase(db, tripId, actorId, async (_, options) => {
      const key = { _id: id, actorId, tripId, operationId };
      const draft = await drafts(db).findOne(key, options());
      if (
        !draft ||
        !!draft.direct !== (data === null) ||
        !(await draftGrant(db, config, 'budget', draft, options))
      )
        throw new TripWriteError('FORBIDDEN');
      // The receipt, budget and final status commit together. A retry always observes the same outcome.
      const current = status(draft);
      if (current !== 'pending') return current;
      let audit: Audit | undefined;
      let next: Draft['status'] = 'discarded';
      if (decision === 'apply') {
        const reviewed = reviewedBudget(draft.before, draft.proposal, data);
        if (!reviewed) return 'invalid';
        const body = budgetV2Input.parse({
          ...reviewed,
          client_request_id: operationId,
          expected_revision: draft.proposal.expectedRevision,
          base_currency: draft.proposal.baseCurrency,
        });
        const terminal = await writeBudgetInTripTransaction(db, options, actorId, tripId, body);
        next = terminal.status === 'committed' ? 'applied' : 'conflict';
        if (next === 'applied') {
          const currency = draft.proposal.baseCurrency;
          const revision = webSettingsRevision(
            tripId,
            actorId,
            { baseCurrency: currency },
            'budget',
            normalizeBudget(body)
          );
          audit = auditChanges(
            budgetChanges(draft.before, draft.proposal).map(({ field, from }) =>
              field === 'total'
                ? { field, before: from, after: reviewed.total, unit: currency }
                : {
                    field: 'categoryBudget',
                    label: field,
                    before: from,
                    after: reviewed.categories.find((c) => c.category === field)!.amount,
                    unit: currency,
                  }
            ),
            { kind: 'budget', currency, previous: draft.before },
            revision
          );
        }
      }
      const result = await drafts(db).updateOne(
        { ...key, status: 'pending', expiresAt: { $gt: new Date() } },
        { $set: { status: next, decidedAt: new Date(), ...(audit && { audit }) } },
        options()
      );
      if (!result.matchedCount) throw new TripWriteError('CONFLICT');
      return next;
    })
  );
}
