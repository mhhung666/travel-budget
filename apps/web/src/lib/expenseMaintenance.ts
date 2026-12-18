import { activityBelongsToDay } from './activityExpenses';
import { z } from 'zod';
import { confirmedExpenseShares } from './expenseSplitConfirmation';
import { getEnv } from '@/lib/env';
import {
  deleteExpenseRecords,
  readExpenseReceipt,
  recordExpenseActivity,
  withExpenseReceipt,
  type ExpenseTerminal as Terminal,
} from './expenseMaintenanceTransaction';
import {
  parseLedgerInput,
  ledgerFingerprint,
  ledgerMismatch,
  authorizeLedger,
  ledgerStamp,
  assertUnit,
  currentLedger,
  LedgerError,
} from './ledger';
import { assertBlobsAvailable, RetiredBlobError } from '@/lib/blobReferences';
import { allocateMoney, roundMoney } from '@/lib/money';
import {
  allocateShares,
  itineraryDaysBelongToTrip,
  resolveAttachments,
  splitsMatchAmount,
} from '@/lib/expenseCreate';
import { Expense, Trip } from '@/models';
import { updateExpenseSchema, type UpdateExpenseInput } from '@/lib/validation';
import type { ActionResult } from '@/actions/types';
import { logger } from '@/lib/logger';
import { createHash, createHmac } from 'node:crypto';
import mongoose, { mongo } from 'mongoose';
import {
  activityLinkSchema,
  expenseCategories,
  expenseEditContextSchema,
  expenseUpdateV2Input,
  expenseDeleteInput,
  expenseCreateInput,
  MAX_EXPENSE_AMOUNT,
  isCentShare,
  MAX_EXPENSE_MEMBERS,
  type ExpenseEditContext,
  type ExpenseMutationResult,
  type ExpenseUpdateV2Input,
  type expenseSplitModeSchema,
} from '@travel-budget/contracts';
import {
  withTripWrite,
  TripWriteError,
  withTripWriteInDatabase,
  withTripReadInDatabase,
} from './tripWriteTransaction';
import { TripEntryError } from './tripEntry';
import { getAllCurrencyCodes, isSupportedCurrency } from '@/constants/currencies';
import { computeSplits } from './expenseSplit';
import { retireUnreferencedBlobs } from './blobReferences';
import { cleanupRetiredBlobs } from './blobCleanup';

interface RawExpense extends mongo.Document {
  _id: mongo.ObjectId;
  trip: mongo.ObjectId;
  payer?: mongo.ObjectId;
  amount: number;
  originalAmount?: number;
  exchangeRate?: number;
  currency?: string;
  baseCurrency?: string;
  description: string;
  category?: string;
  date: Date;
  splits?: { user: mongo.ObjectId; shareAmount: number }[];
  attachments?: { key: string }[];
  itineraryDays?: mongo.ObjectId[];
  itineraryActivity?: mongo.ObjectId;
}
interface Parent extends mongo.Document {
  baseCurrency?: string;
  members: { user: mongo.ObjectId; joinedAt?: Date }[];
  currencySettings?: {
    defaultCurrency?: string;
    currencies?: { code: string; rate?: number | null }[];
  } | null;
}
// Canonicalize raw BSON, including missing vs null; never hash populated or repaired DTOs.
function canonical(value: unknown): unknown {
  if (value === undefined) return { missing: true };
  if (value instanceof Date) return { date: value.toISOString() };
  if (value instanceof mongo.ObjectId) return { id: value.toHexString() };
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => [k, canonical(v)])
    );
  return value;
}
function expenseRequest(key: string, fingerprintInput: unknown) {
  return {
    key,
    fingerprint: createHash('sha256')
      .update(JSON.stringify(canonical(fingerprintInput)))
      .digest('hex'),
  };
}
const businessFields = [
  'payer',
  'amount',
  'originalAmount',
  'currency',
  'exchangeRate',
  'description',
  'category',
  'date',
  'splits',
  'attachments',
  'tags',
  'itineraryDays',
] as const;
const revisionProjection = [...businessFields, 'itineraryActivity'].join(' ');
export function expenseRevision(
  secret: string,
  tripId: string,
  expense: mongo.Document,
  members: unknown[]
) {
  return createHmac('sha256', secret)
    .update(
      JSON.stringify(
        canonical({
          domain: 'expense-maintenance/v1',
          ledger: currentLedger(),
          contractVersion: 2,
          tripId,
          expenseId: expense._id,
          // Keep existing revisions valid for rows without links.
          fields: {
            ...Object.fromEntries(businessFields.map((k) => [k, expense[k]])),
            ...(expense.itineraryActivity ? { itineraryActivity: expense.itineraryActivity } : {}),
          },
          members,
        })
      )
    )
    .digest('hex');
}
export function webExpenseRevision(
  secret: string,
  tripId: string,
  expense: mongo.Document,
  members: { user: { toString(): string } }[]
) {
  const ref = (value: unknown) =>
    value && typeof value === 'object' && '_id' in value ? (value as { _id: unknown })._id : value;
  return expenseRevision(
    secret,
    tripId,
    {
      ...expense,
      payer: ref(expense.payer),
      splits: (expense.splits ?? []).map((s: { user: unknown; shareAmount: number }) => ({
        ...s,
        user: ref(s.user),
      })),
    },
    members.map((m) => m.user.toString())
  );
}
async function contextInSnapshot(
  db: mongo.Db,
  session: mongo.ClientSession,
  tripId: string,
  expenseId: string,
  secret: string
): Promise<
  | (ExpenseEditContext & {
      activityId?: string;
      itineraryDayIds: string[];
      completeSplit: boolean;
      capabilities: { splitModes: z.infer<typeof expenseSplitModeSchema>[] };
    })
  | null
> {
  const parent = await db
    .collection<Parent>('trips')
    .findOne({ _id: new mongo.ObjectId(tripId) }, { session });
  const raw = await db
    .collection<RawExpense>('expenses')
    .findOne({ _id: new mongo.ObjectId(expenseId), trip: new mongo.ObjectId(tripId) }, { session });
  if (!raw || !parent) return null;
  const base = authorizeLedger(parent).baseCurrency;
  assertUnit(raw, base);
  const users = await db
    .collection<{ _id: mongo.ObjectId; displayName: string; isVirtual?: boolean }>('users')
    .find(
      {
        _id: {
          $in: [
            ...parent.members.map((m) => m.user),
            ...(raw.payer ? [raw.payer] : []),
            ...(raw.splits ?? []).map((s) => s.user),
          ],
        },
      },
      { session, projection: { displayName: 1, isVirtual: 1 } }
    )
    .toArray();
  const virtual = new Map(users.map((u) => [u._id.toString(), u.isVirtual === true]));
  const names = new Map(users.map((u) => [u._id.toString(), u.displayName]));
  const members = parent.members
    .filter((m) => names.has(m.user.toString()))
    .sort((a, b) =>
      (a.joinedAt?.toISOString() ?? '').localeCompare(b.joinedAt?.toISOString() ?? '')
    )
    .map((m) => ({
      id: m.user.toString(),
      displayName: names.get(m.user.toString())!,
      isVirtual: virtual.get(m.user.toString())!,
    }));
  const known = new Set(members.map((m) => m.id));
  const splits = raw.splits ?? [];
  const currency = raw.currency ?? 'TWD';
  const rate = raw.exchangeRate ?? 1;
  const original = raw.originalAmount ?? raw.amount;
  const selected = new Set(splits.map((s) => s.user?.toString()));
  const validMoney =
    expenseCreateInput.shape.original_amount.safeParse(original).success &&
    roundMoney(original) === original &&
    isSupportedCurrency(currency) &&
    Number.isFinite(rate) &&
    rate > 0 &&
    (currency !== base || rate === 1) &&
    Number.isFinite(original * rate) &&
    roundMoney(original * rate) <= MAX_EXPENSE_AMOUNT &&
    raw.amount === roundMoney(original * rate);
  const validStructure =
    validMoney &&
    raw.originalAmount !== undefined &&
    raw.exchangeRate !== undefined &&
    raw.currency !== undefined &&
    splits.length >= 1 &&
    splits.length <= MAX_EXPENSE_MEMBERS &&
    splits.every((s) => isCentShare(s.shareAmount)) &&
    selected.size === splits.length;
  const validMembers =
    !!raw.payer &&
    known.has(raw.payer.toString()) &&
    splits.every((s) => known.has(s.user?.toString()));
  // The DB has no split-mode field. Only exact equality with the canonical original-currency
  // allocation permits legacy equal-mode recalculation; explicit split mode replaces the old
  // allocation only after confirming a completely specified new split.
  const equalShares =
    validStructure && validMembers
      ? computeSplits(
          'equal',
          members.map((m) => ({
            id: m.id,
            selected: selected.has(m.id),
            value: '',
          })),
          original,
          rate
        ).twd
      : {};
  const recalculate =
    validStructure &&
    validMembers &&
    splits.every((s) => equalShares[s.user.toString()] === s.shareAmount);
  const reason = recalculate
    ? currency === 'TWD'
      ? null
      : 'foreign'
    : !validStructure
      ? 'historical'
      : !validMembers
        ? 'members'
        : 'historical';
  const member = (id?: mongo.ObjectId) => (id && names.has(id.toString()) ? id.toString() : null);
  const context = expenseEditContextSchema.parse({
    expense: {
      id: raw._id.toString(),
      description: raw.description,
      date: raw.date.toISOString().slice(0, 10),
      category: expenseCategories.includes(raw.category as (typeof expenseCategories)[number])
        ? raw.category
        : 'other',
      payerId: member(raw.payer),
      payerIsVirtual: raw.payer ? virtual.get(raw.payer.toString()) : undefined,
      payerName: raw.payer ? (names.get(raw.payer.toString()) ?? '') : '',
      amount: raw.amount,
      originalAmount: original,
      currency,
      exchangeRate: rate,
      splits: splits.map((s) => ({
        userId: member(s.user),
        displayName: names.get(s.user?.toString()) ?? '',
        isVirtual: virtual.get(s.user?.toString()),
        shareAmount: s.shareAmount,
      })),
    },
    category: raw.category ?? null,
    options: {
      members,
      categories: [...expenseCategories],
      supportedCurrencies: getAllCurrencyCodes(),
      currencySettings: parent.currencySettings
        ? {
            default_currency: parent.currencySettings.defaultCurrency ?? null,
            currencies: (parent.currencySettings.currencies ?? []).map((c) => ({
              code: c.code,
              rate: c.rate ?? null,
            })),
          }
        : null,
    },
    revision: expenseRevision(secret, tripId, raw, [
      parent.members.map((m) => m.user),
      members.map((m) => m.id),
    ]),
    capabilities: {
      basic: true,
      equal: recalculate,
      recalculate,
      reason,
    },
  });
  return {
    ...context,
    activityId: raw.itineraryActivity?.toString(),
    itineraryDayIds: [...new Set((raw.itineraryDays ?? []).map((d) => d.toString()))],
    // Do not treat display defaults for missing historical currency fields as stored values.
    completeSplit: validStructure && validMembers,
    capabilities: {
      ...context.capabilities,
      splitModes: ['equal', 'amount', 'percent', 'shares'],
    },
  };
}
export function readAssistantExpense(
  db: mongo.Db,
  actorId: string,
  tripId: string,
  expenseId: string,
  secret: string,
  includeActivity = false
) {
  return withTripReadInDatabase(db, tripId, actorId, async (session) => {
    const current = await contextInSnapshot(db, session, tripId, expenseId, secret);
    if (!current) return null;
    return {
      tripId,
      ledger: currentLedger(),
      expense: {
        ...current.expense,
        itineraryDayIds: current.itineraryDayIds,
        ...(includeActivity && current.activityId ? { activityId: current.activityId } : {}),
      },
      revision: current.revision,
      members: current.options.members,
    };
  });
}
export function readExpenseEditContext(
  db: mongo.Db,
  actorId: string,
  tripId: string,
  expenseId: string,
  secret: string
) {
  return withTripWriteInDatabase(db, tripId, actorId, async (session) => {
    const context = await contextInSnapshot(db, session, tripId, expenseId, secret);
    if (!context) throw new TripEntryError('NOT_FOUND');
    const {
      activityId,
      completeSplit: _completeSplit,
      itineraryDayIds: _itineraryDayIds,
      ...publicContext
    } = context;
    return {
      ...publicContext,
      expense: { ...publicContext.expense, ...(activityId ? { activityId } : {}) },
      capabilities: { ...publicContext.capabilities, activityLink: true as const },
    };
  });
}
function mobileExpenseChanges(
  update: ExpenseUpdateV2Input,
  current: ExpenseEditContext
): Record<string, unknown> | null {
  let set: Record<string, unknown> = {};
  const { changes } = update;
  if (changes.description !== undefined) set.description = changes.description;
  if (changes.category !== undefined) set.category = changes.category;
  if (changes.date !== undefined) set.date = new Date(changes.date);
  if (update.mode === 'equal' || update.mode === 'split') {
    const { original_amount, payer_id, splits } = update.changes;
    const currency = update.changes.currency ?? 'TWD';
    const rate = update.changes.exchange_rate ?? 1;
    const product = original_amount * rate;
    const selected = new Set(splits.map((s) => s.user_id));
    const members = current.options.members;
    const confirmed =
      update.mode === 'split' ? confirmedExpenseShares(update.changes, members) : null;
    const shares =
      update.mode === 'split'
        ? (confirmed ?? {})
        : isSupportedCurrency(currency) &&
            Number.isFinite(product) &&
            roundMoney(product) <= MAX_EXPENSE_AMOUNT
          ? computeSplits(
              'equal',
              members.map((m) => ({
                id: m.id,
                selected: selected.has(m.id),
                value: '',
              })),
              original_amount,
              rate
            ).twd
          : {};
    if (
      (update.mode === 'split'
        ? !confirmed
        : !(update.changes.currency === undefined
            ? current.capabilities.equal
            : current.capabilities.recalculate)) ||
      roundMoney(original_amount) !== original_amount ||
      !isSupportedCurrency(currency) ||
      !Number.isFinite(product) ||
      roundMoney(product) > MAX_EXPENSE_AMOUNT ||
      !members.some((m) => m.id === payer_id) ||
      splits.some((s) => shares[s.user_id] !== s.share_amount) ||
      members.filter((m) => selected.has(m.id)).length !== splits.length
    )
      return null;
    set = {
      ...set,
      ...ledgerStamp(),
      originalAmount: original_amount,
      amount: roundMoney(product),
      payer: new mongo.ObjectId(payer_id),
      currency,
      exchangeRate: rate,
      splits: members
        .filter((m) => selected.has(m.id))
        .map((m) => ({ user: new mongo.ObjectId(m.id), shareAmount: shares[m.id] })),
    };
  }
  return set;
}
const itineraryDayIdsSchema = z
  .array(z.string().regex(/^[a-f0-9]{24}$/i))
  .max(60)
  .transform((ids) => ids.map((id) => id.toLowerCase()))
  .refine((ids) => new Set(ids).size === ids.length);

const basicEmptyUpdateInput = z.strictObject({
  client_request_id: z.string().uuid(),
  expected_revision: z.string().regex(/^[a-f0-9]{64}$/),
  base_currency: z.string().min(1),
  mode: z.literal('basic'),
  changes: z.strictObject({}),
});

/** Both adapters use a trip-fenced transaction. Terminal refusals and success compete on one UUID. */
export async function maintainExpense(
  db: mongo.Db,
  actorId: string,
  tripId: string,
  expenseId: string,
  operation: 'expense.update' | 'expense.delete',
  body: unknown,
  secret: string,
  cleanup = cleanupRetiredBlobs,
  onReceipt?: (
    session: mongo.ClientSession,
    committed: boolean,
    meta?: {
      revision?: string;
      before?: ExpenseEditContext['expense'];
      beforeItineraryDayIds?: string[];
      incomplete?: boolean;
    }
  ) => Promise<void>,
  extra?: { itineraryDayIds?: string[] }
): Promise<ExpenseMutationResult> {
  let nextItineraryDayIds: string[] | undefined;
  if (operation === 'expense.update' && extra?.itineraryDayIds !== undefined) {
    const parsedDays = itineraryDayIdsSchema.safeParse(extra.itineraryDayIds);
    if (!parsedDays.success) throw new TripEntryError('VALIDATION_ERROR');
    nextItineraryDayIds = parsedDays.data;
  }
  const basicEmpty =
    operation === 'expense.update' &&
    nextItineraryDayIds !== undefined &&
    basicEmptyUpdateInput.safeParse(body).success;
  const input =
    operation === 'expense.update'
      ? basicEmpty
        ? parseLedgerInput(basicEmptyUpdateInput, body)
        : parseLedgerInput(expenseUpdateV2Input, body)
      : parseLedgerInput(expenseDeleteInput, body);
  const request = expenseRequest(
    `${actorId.toLowerCase()}:${input.client_request_id}`,
    ledgerFingerprint({
      operation,
      tripId,
      expenseId,
      input,
      ...(nextItineraryDayIds !== undefined ? { itineraryDayIds: nextItineraryDayIds } : {}),
    })
  );
  for (let attempt = 0; attempt < 10; attempt++) {
    try {
      const accepted = await withTripWriteInDatabase(db, tripId, actorId, (session) =>
        withExpenseReceipt(db, session, request, async () => {
          const current = await contextInSnapshot(db, session, tripId, expenseId, secret);
          const reject = async (
            code:
              'RESOURCE_GONE' | 'RESOURCE_CHANGED' | 'VALIDATION_ERROR' | 'LEDGER_CURRENCY_MISMATCH'
          ) => {
            await onReceipt?.(session, false);
            return {
              terminal: { status: 'rejected' as const, operation, tripId, code },
              keys: [],
            };
          };
          if (ledgerMismatch()) return reject('LEDGER_CURRENCY_MISMATCH');
          if (!current) return reject('RESOURCE_GONE');
          if (current.revision !== input.expected_revision) return reject('RESOURCE_CHANGED');

          let keys: string[] = [];
          let description = current.expense.description;
          let incomplete = false;
          if (operation === 'expense.update') {
            if (nextItineraryDayIds !== undefined && nextItineraryDayIds.length > 0) {
              const matchedDays = await db.collection('itinerarydays').countDocuments(
                {
                  _id: { $in: nextItineraryDayIds.map((id) => new mongo.ObjectId(id)) },
                  trip: new mongo.ObjectId(tripId),
                },
                { session }
              );
              if (matchedDays !== nextItineraryDayIds.length) return reject('VALIDATION_ERROR');
            }
            const link = basicEmpty
              ? undefined
              : (input as ExpenseUpdateV2Input).changes.itinerary_activity;
            if (link && !(await activityBelongsToDay(db, tripId, link, session)))
              return reject('RESOURCE_CHANGED');
            let set: Record<string, unknown> | null;
            if (basicEmpty) {
              set = {};
            } else {
              const update = input as ExpenseUpdateV2Input;
              incomplete =
                (update.mode !== 'basic' && !current.completeSplit) ||
                (update.changes.category !== undefined &&
                  current.expense.category !== current.category);
              set = mobileExpenseChanges(update, current);
              if (!set) return reject('VALIDATION_ERROR');
              description = update.changes.description ?? description;
            }
            if (link) set.itineraryActivity = new mongo.ObjectId(link.activityId);
            if (nextItineraryDayIds !== undefined) {
              set.itineraryDays = nextItineraryDayIds.map((id) => new mongo.ObjectId(id));
            }
            await db
              .collection('expenses')
              .updateOne(
                { _id: new mongo.ObjectId(expenseId), trip: new mongo.ObjectId(tripId) },
                { $set: set, ...(link === null ? { $unset: { itineraryActivity: '' } } : {}) },
                { session }
              );
          } else {
            keys = await deleteExpenseRecords(db, session, tripId, expenseId);
          }
          await recordExpenseActivity(db, session, {
            tripId,
            actorId,
            actorName: current.options.members.find((m) => m.id === actorId)?.displayName ?? '',
            type: operation === 'expense.update' ? 'expense_updated' : 'expense_deleted',
            meta: { expense_id: expenseId, description },
          });
          const next =
            operation === 'expense.update'
              ? await contextInSnapshot(db, session, tripId, expenseId, secret)
              : null;
          await onReceipt?.(session, true, {
            revision: next?.revision,
            before: current.expense,
            beforeItineraryDayIds: current.itineraryDayIds,
            incomplete,
          });
          return {
            terminal: {
              status: 'committed',
              operation,
              resourceId: expenseId,
              result: {
                tripId,
                expenseId,
                ...(next ? { revision: next.revision } : { deleted: true as const }),
              },
            },
            keys,
          };
        })
      );
      if (accepted.terminal.status === 'rejected') throw new TripEntryError(accepted.terminal.code);
      await Promise.resolve()
        .then(() => cleanup(db, accepted.keys))
        .catch(() => undefined);
      return accepted.terminal.result as ExpenseMutationResult;
    } catch (error) {
      if (error instanceof TripWriteError && error.code === 'CONFLICT')
        throw new TripEntryError('IDEMPOTENCY_CONFLICT');
      if ((error as { code?: number })?.code === 11000 && attempt < 9) continue;
      throw error;
    }
  }
  throw new TripEntryError('BUSY');
}

const restoreExpenseInputSchema = z.discriminatedUnion('mode', [
  z.strictObject({
    client_request_id: z.string().uuid(),
    expected_revision: z.string().regex(/^[a-f0-9]{64}$/),
    base_currency: z.string().min(1),
    mode: z.literal('basic'),
    previous: z
      .strictObject({
        description: z.string().trim().min(1).max(200).optional(),
        category: z.enum(expenseCategories).optional(),
        date: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional(),
        itineraryDayIds: itineraryDayIdsSchema.optional(),
        itineraryActivity: activityLinkSchema.nullable().optional(),
      })
      .refine((v) => Object.keys(v).length > 0),
  }),
  z.strictObject({
    client_request_id: z.string().uuid(),
    expected_revision: z.string().regex(/^[a-f0-9]{64}$/),
    base_currency: z.string().min(1),
    mode: z.literal('split'),
    previous: z.strictObject({
      description: z.string().trim().min(1).max(200),
      category: z.enum(expenseCategories),
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      payerId: z.string().regex(/^[a-f0-9]{24}$/i),
      amount: z.number().positive(),
      originalAmount: z.number().positive(),
      currency: z.string().min(1),
      exchangeRate: z.number().positive(),
      splits: z
        .array(
          z.strictObject({
            userId: z.string().regex(/^[a-f0-9]{24}$/i),
            shareAmount: z.number().min(0),
          })
        )
        .min(1)
        .max(MAX_EXPENSE_MEMBERS),
      itineraryDayIds: itineraryDayIdsSchema.optional(),
      itineraryActivity: activityLinkSchema.nullable().optional(),
    }),
  }),
]);

export async function restoreExpense(
  db: mongo.Db,
  actorId: string,
  tripId: string,
  expenseId: string,
  body: unknown,
  secret: string,
  onReceipt?: (session: mongo.ClientSession, committed: boolean) => Promise<void>
): Promise<ExpenseMutationResult> {
  const parsed = restoreExpenseInputSchema.safeParse(body);
  if (!parsed.success) throw new TripEntryError('VALIDATION_ERROR');
  const input = parsed.data;
  const request = expenseRequest(
    `${actorId.toLowerCase()}:${input.client_request_id.toLowerCase()}`,
    ledgerFingerprint({ operation: 'expense.restore', tripId, expenseId, input })
  );
  for (let attempt = 0; attempt < 10; attempt++) {
    try {
      const accepted = await withTripWriteInDatabase(db, tripId, actorId, (session) =>
        withExpenseReceipt(db, session, request, async () => {
          if (ledgerMismatch() || currentLedger().baseCurrency !== input.base_currency)
            throw new TripEntryError('LEDGER_CURRENCY_MISMATCH');
          const current = await contextInSnapshot(db, session, tripId, expenseId, secret);
          if (!current) throw new TripEntryError('RESOURCE_GONE');
          if (current.revision !== input.expected_revision)
            throw new TripEntryError('RESOURCE_CHANGED');

          const set: Record<string, unknown> = {};
          let description = current.expense.description;
          if (input.mode === 'basic') {
            const { description: prevDesc, category, date } = input.previous;
            if (date !== undefined) {
              const dt = new Date(date + 'T00:00:00.000Z');
              if (Number.isNaN(dt.getTime()) || dt.toISOString().slice(0, 10) !== date)
                throw new TripEntryError('VALIDATION_ERROR');
              set.date = dt;
            }
            if (prevDesc !== undefined) {
              set.description = prevDesc;
              description = prevDesc;
            }
            if (category !== undefined) set.category = category;
          } else {
            const p = input.previous;
            const dt = new Date(p.date + 'T00:00:00.000Z');
            if (
              Number.isNaN(dt.getTime()) ||
              dt.toISOString().slice(0, 10) !== p.date ||
              !isSupportedCurrency(p.currency) ||
              (p.currency === currentLedger().baseCurrency && p.exchangeRate !== 1) ||
              !Number.isFinite(p.originalAmount * p.exchangeRate) ||
              roundMoney(p.originalAmount) !== p.originalAmount ||
              p.amount < 0.01 ||
              p.amount > MAX_EXPENSE_AMOUNT ||
              roundMoney(p.originalAmount * p.exchangeRate) !== p.amount
            )
              throw new TripEntryError('VALIDATION_ERROR');

            const memberIds = new Set(current.options.members.map((m) => m.id));
            if (!memberIds.has(p.payerId.toLowerCase()))
              throw new TripEntryError('VALIDATION_ERROR');
            const seen = new Set<string>();
            let sum = 0;
            const splits: { user: mongo.ObjectId; shareAmount: number }[] = [];
            for (const s of p.splits) {
              const uid = s.userId.toLowerCase();
              if (
                seen.has(uid) ||
                !memberIds.has(uid) ||
                !isCentShare(s.shareAmount) ||
                s.shareAmount > MAX_EXPENSE_AMOUNT
              )
                throw new TripEntryError('VALIDATION_ERROR');
              seen.add(uid);
              sum += s.shareAmount;
              splits.push({ user: new mongo.ObjectId(uid), shareAmount: s.shareAmount });
            }
            if (roundMoney(sum - p.amount) !== 0) throw new TripEntryError('VALIDATION_ERROR');

            description = p.description;
            set.description = p.description;
            set.category = p.category;
            set.date = dt;
            set.payer = new mongo.ObjectId(p.payerId.toLowerCase());
            set.amount = p.amount;
            set.originalAmount = p.originalAmount;
            set.currency = p.currency;
            set.exchangeRate = p.exchangeRate;
            set.splits = splits;
          }
          const link = input.previous.itineraryActivity;
          if (link) {
            if (!(await activityBelongsToDay(db, tripId, link, session)))
              throw new TripEntryError('RESOURCE_CHANGED');
            set.itineraryActivity = new mongo.ObjectId(link.activityId);
          }
          if (input.previous.itineraryDayIds !== undefined) {
            if (input.previous.itineraryDayIds.length > 0) {
              const matchedDays = await db.collection('itinerarydays').countDocuments(
                {
                  _id: { $in: input.previous.itineraryDayIds.map((id) => new mongo.ObjectId(id)) },
                  trip: new mongo.ObjectId(tripId),
                },
                { session }
              );
              if (matchedDays !== input.previous.itineraryDayIds.length)
                throw new TripEntryError('VALIDATION_ERROR');
            }
            set.itineraryDays = input.previous.itineraryDayIds.map((id) => new mongo.ObjectId(id));
          }

          await db
            .collection('expenses')
            .updateOne(
              { _id: new mongo.ObjectId(expenseId), trip: new mongo.ObjectId(tripId) },
              { $set: set, ...(link === null ? { $unset: { itineraryActivity: '' } } : {}) },
              { session }
            );
          await recordExpenseActivity(db, session, {
            tripId,
            actorId,
            actorName: current.options.members.find((m) => m.id === actorId)?.displayName ?? '',
            type: 'expense_updated',
            meta: { expense_id: expenseId, description },
          });
          const next = await contextInSnapshot(db, session, tripId, expenseId, secret);
          await onReceipt?.(session, true);
          return {
            terminal: {
              status: 'committed' as const,
              operation: 'expense.update' as const,
              resourceId: expenseId,
              result: {
                tripId,
                expenseId,
                ...(next ? { revision: next.revision } : {}),
              },
            },
            keys: [],
          };
        })
      );
      if (accepted.terminal.status === 'rejected') throw new TripEntryError(accepted.terminal.code);
      return accepted.terminal.result as ExpenseMutationResult;
    } catch (error) {
      if (error instanceof TripWriteError && error.code === 'CONFLICT')
        throw new TripEntryError('IDEMPOTENCY_CONFLICT');
      if ((error as { code?: number })?.code === 11000 && attempt < 9) continue;
      throw error;
    }
  }
  throw new TripEntryError('BUSY');
}

export async function attachExpenseReceipts(
  db: mongo.Db,
  actorId: string,
  tripId: string,
  expenseId: string,
  input: {
    client_request_id: string;
    expected_revision: string;
    base_currency: string;
    attachments: { key: string; contentType: string; size: number }[];
  },
  secret: string,
  onReceipt?: (session: mongo.ClientSession, committed: boolean) => Promise<void>
): Promise<ExpenseMutationResult> {
  if (!input.attachments.length || input.attachments.length > 10)
    throw new TripEntryError('VALIDATION_ERROR');
  const resolved = await resolveAttachments(tripId, actorId, input.attachments);
  const request = expenseRequest(
    `${actorId.toLowerCase()}:${input.client_request_id}`,
    ledgerFingerprint({ operation: 'expense.attach_receipts', tripId, expenseId, input })
  );
  for (let attempt = 0; attempt < 10; attempt++) {
    try {
      const accepted = await withTripWriteInDatabase(db, tripId, actorId, (session) =>
        withExpenseReceipt(db, session, request, async () => {
          const current = await contextInSnapshot(db, session, tripId, expenseId, secret);
          const reject = async (
            code:
              'RESOURCE_GONE' | 'RESOURCE_CHANGED' | 'VALIDATION_ERROR' | 'LEDGER_CURRENCY_MISMATCH'
          ) => {
            await onReceipt?.(session, false);
            return {
              terminal: {
                status: 'rejected' as const,
                operation: 'expense.update' as const,
                tripId,
                code,
              },
              keys: [],
            };
          };
          if (ledgerMismatch() || currentLedger().baseCurrency !== input.base_currency)
            return reject('LEDGER_CURRENCY_MISMATCH');
          if (!current) return reject('RESOURCE_GONE');
          if (current.revision !== input.expected_revision) return reject('RESOURCE_CHANGED');
          if (!resolved || resolved.length !== input.attachments.length)
            return reject('VALIDATION_ERROR');
          const raw = await db
            .collection<RawExpense>('expenses')
            .findOne(
              { _id: new mongo.ObjectId(expenseId), trip: new mongo.ObjectId(tripId) },
              { session, projection: { attachments: 1 } }
            );
          if (!raw) return reject('RESOURCE_GONE');
          const existingKeys = new Set((raw.attachments ?? []).map((a) => a.key));
          const toAdd = resolved.filter((a) => !existingKeys.has(a.key));
          if ((raw.attachments ?? []).length + toAdd.length > 10) return reject('VALIDATION_ERROR');
          await assertBlobsAvailable(
            db,
            session,
            toAdd.map((a) => a.key)
          );
          if (toAdd.length) {
            await db
              .collection('expenses')
              .updateOne(
                { _id: new mongo.ObjectId(expenseId), trip: new mongo.ObjectId(tripId) },
                { $push: { attachments: { $each: toAdd } } } as mongo.Document,
                { session }
              );
          }
          await recordExpenseActivity(db, session, {
            tripId,
            actorId,
            actorName: current.options.members.find((m) => m.id === actorId)?.displayName ?? '',
            type: 'expense_updated',
            meta: { expense_id: expenseId, description: current.expense.description },
          });
          const next = await contextInSnapshot(db, session, tripId, expenseId, secret);
          await onReceipt?.(session, true);
          return {
            terminal: {
              status: 'committed' as const,
              operation: 'expense.update' as const,
              resourceId: expenseId,
              result: {
                tripId,
                expenseId,
                ...(next ? { revision: next.revision } : {}),
              },
            },
            keys: [],
          };
        })
      );
      if (accepted.terminal.status === 'rejected') throw new TripEntryError(accepted.terminal.code);
      return accepted.terminal.result as ExpenseMutationResult;
    } catch (error) {
      if (error instanceof TripWriteError && error.code === 'CONFLICT')
        throw new TripEntryError('IDEMPOTENCY_CONFLICT');
      if ((error as { code?: number })?.code === 11000 && attempt < 9) continue;
      throw error;
    }
  }
  throw new TripEntryError('BUSY');
}

/** Web advanced editing retains its existing whitelist and upload validation. */
export const updateExpenseForActor = async (
  actorId: string,
  tripId: string,
  expenseId: string,
  input: UpdateExpenseInput
): Promise<ActionResult<{ message: string; revision?: string }>> => {
  try {
    const validation = updateExpenseSchema.safeParse(input);
    if (!validation.success) {
      return {
        success: false,
        error: validation.error.issues[0].message,
        code: 'VALIDATION_ERROR',
      };
    }

    if (
      !validation.data.base_currency ||
      !validation.data.client_request_id ||
      !validation.data.expected_revision
    )
      return { success: false, error: 'VALIDATION_ERROR', code: 'VALIDATION_ERROR' };
    const {
      original_amount,
      currency,
      exchange_rate,
      description,
      category,
      payer_id,
      date,
      splits,
      attachments,
      itinerary_day_ids,
      itinerary_activity,
      tags,
    } = validation.data;

    const request = expenseRequest(
      `${actorId.toLowerCase()}:${validation.data.client_request_id.toLowerCase()}`,
      {
        contractVersion: 2,
        baseCurrency: validation.data.base_currency,
        operation: 'web.expense.update',
        tripId,
        expenseId,
        input: validation.data,
      }
    );
    // Attachment verification is external I/O. A replay must not depend on the
    // continued existence of the expense or an already retired receipt blob.
    if (attachments !== undefined) {
      const previous = await withTripReadInDatabase(
        mongoose.connection.db!,
        tripId,
        actorId,
        (session) => readExpenseReceipt(mongoose.connection.db!, session, request)
      );
      if (previous?.status === 'rejected')
        return { success: false, error: previous.code, code: previous.code };
      if (previous?.status === 'committed')
        return { success: true, data: { message: '支出已更新', ...previous.result } };
    }
    // Only attachments need an outside-transaction baseline; existence and
    // terminal outcomes are checked under the write fence below.
    const snapshot =
      attachments === undefined
        ? null
        : await Expense.findOne({ _id: expenseId, trip: tripId })
            .select('attachments.key')
            .lean<{ attachments?: { key: string }[] }>();

    const initialKeys = new Set((snapshot?.attachments ?? []).map((a) => a.key));
    const verified =
      attachments === undefined || !snapshot
        ? []
        : await resolveAttachments(
            tripId,
            actorId,
            attachments.filter((a) => !initialKeys.has(a.key))
          );
    if (!verified) return { success: false, error: 'VALIDATION_ERROR', code: 'VALIDATION_ERROR' };
    const { keys, terminal } = await withTripWrite(tripId, actorId, (transactionSession) =>
      withExpenseReceipt(mongoose.connection.db!, transactionSession, request, async () => {
        // 讀取目前值（同時作為 existence check）
        const current = await Expense.findOne({ _id: expenseId, trip: tripId })
          .session(transactionSession)
          .select(revisionProjection)
          .lean<{
            originalAmount: number;
            exchangeRate: number;
            description: string;
            splits: { user: { toString(): string }; shareAmount: number }[];
            attachments?: {
              key: string;
              contentType: string;
              size: number;
              uploadedBy: { toString(): string };
              uploadedAt: Date;
            }[];
          }>();

        const unit = validation.data.base_currency!;
        const body = validation.data;
        const parent = await Trip.findById(tripId)
          .session(transactionSession)
          .select('members baseCurrency')
          .lean();
        const revision = current
          ? webExpenseRevision(getEnv().JWT_SECRET, tripId, current, parent!.members)
          : undefined;
        if (
          !current ||
          unit !== currentLedger().baseCurrency ||
          body.expected_revision !== revision ||
          (itinerary_activity &&
            !(await activityBelongsToDay(
              mongoose.connection.db!,
              tripId,
              itinerary_activity,
              transactionSession
            )))
        ) {
          return {
            keys: [],
            terminal: {
              status: 'rejected',
              operation: 'expense.update',
              tripId,
              code: !current
                ? 'RESOURCE_GONE'
                : unit !== currentLedger().baseCurrency
                  ? 'LEDGER_CURRENCY_MISMATCH'
                  : 'RESOURCE_CHANGED',
            },
          };
        }
        const raw = current as typeof current & { currency: string; amount: number };
        const oa = original_amount ?? current.originalAmount,
          er = exchange_rate ?? current.exchangeRate,
          code = currency ?? raw.currency;
        if (
          (original_amount !== undefined ||
            currency !== undefined ||
            exchange_rate !== undefined ||
            splits !== undefined ||
            payer_id !== undefined) &&
          ((code === unit && er !== 1) ||
            !isSupportedCurrency(code) ||
            !Number.isSafeInteger(Math.round(oa * 100)) ||
            roundMoney(oa) !== oa ||
            !Number.isFinite(oa * er) ||
            roundMoney(oa * er) > MAX_EXPENSE_AMOUNT ||
            splits?.some((s) => !isCentShare(s.share_amount)) ||
            ((original_amount !== undefined ||
              currency !== undefined ||
              exchange_rate !== undefined) &&
              (!splits ||
                original_amount === undefined ||
                currency === undefined ||
                exchange_rate === undefined)))
        )
          throw new TripWriteError('VALIDATION_ERROR');

        // Updates must preserve the same trip-member boundary as creation. Without
        // this check, a client that knows an outside user id could replace the payer
        // or a split participant after the expense was created.
        if (payer_id !== undefined || splits !== undefined) {
          const memberIds = new Set(parent!.members.map((member) => member.user.toString()));
          if (
            (payer_id !== undefined && !memberIds.has(payer_id)) ||
            splits?.some((split) => !memberIds.has(split.user_id))
          ) {
            throw new TripWriteError('VALIDATION_ERROR');
          }
        }

        const set: Record<string, unknown> = {};
        if (itinerary_activity) set.itineraryActivity = itinerary_activity.activityId;
        if (description !== undefined) set.description = description.trim();
        if (original_amount !== undefined) set.originalAmount = original_amount;
        if (currency !== undefined) set.currency = currency;
        if (exchange_rate !== undefined) set.exchangeRate = exchange_rate;
        if (category !== undefined) set.category = category;
        if (payer_id !== undefined) set.payer = payer_id;
        if (date !== undefined) set.date = new Date(date);

        // 關聯行程日（可複選）：欄位出現才處理；傳空陣列可清除關聯，傳的 id 須全屬本 trip。
        if (itinerary_day_ids !== undefined) {
          if (!(await itineraryDaysBelongToTrip(tripId, itinerary_day_ids, transactionSession))) {
            throw new TripWriteError('VALIDATION_ERROR');
          }
          set.itineraryDays = [...new Set(itinerary_day_ids)];
        }

        // 自訂標籤：欄位出現才處理；傳空陣列可清除標籤。
        if (tags !== undefined) {
          set.tags = [...new Set(tags)];
        }

        // Recalculate ledger amount if needed
        let newAmount: number | undefined;
        if (original_amount !== undefined || exchange_rate !== undefined) {
          const oa = original_amount ?? current.originalAmount;
          const er = exchange_rate ?? current.exchangeRate;
          newAmount = roundMoney(oa * er);
          set.amount = newAmount;
        }

        if (splits !== undefined) {
          // Validate against the effective amount (recomputed if amount/rate changed,
          // otherwise the expense's current amount). See splitsMatchAmount.
          const effectiveAmount =
            newAmount ?? roundMoney(current.originalAmount * current.exchangeRate);
          if (!splitsMatchAmount(splits, effectiveAmount)) {
            throw new TripWriteError('VALIDATION_ERROR');
          }
          const shareAmounts = allocateShares(splits, effectiveAmount);
          set.splits = splits.map((s, i) => ({
            user: s.user_id,
            shareAmount: shareAmounts[i],
          }));
        } else if (newAmount !== undefined && current.splits.length > 0) {
          // 金額改變但未提供 splits：依人數平均重算；尾差要分配掉，否則加總會少於金額
          const shares = allocateMoney(
            newAmount,
            current.splits.map(() => 1)
          );
          set.splits = current.splits.map((s, i) => ({ user: s.user, shareAmount: shares[i] }));
        }

        let removed: string[] = [];
        if (attachments !== undefined) {
          const currentByKey = new Map((current.attachments ?? []).map((a) => [a.key, a]));
          const verifiedByKey = new Map(verified.map((a) => [a.key, a]));
          const nextKeys = new Set(attachments.map((a) => a.key));
          removed = [...currentByKey.keys()].filter((key) => !nextKeys.has(key));
          set.attachments = attachments.map((a) => {
            const value = currentByKey.get(a.key) ?? verifiedByKey.get(a.key);
            if (!value) throw new TripWriteError('CONFLICT');
            return value;
          });
        }

        if (attachments)
          await assertBlobsAvailable(
            mongoose.connection.db!,
            transactionSession,
            attachments.map((a) => a.key)
          );
        await Expense.updateOne(
          { _id: expenseId, trip: tripId },
          {
            $set: set,
            ...(itinerary_activity === null ? { $unset: { itineraryActivity: '' } } : {}),
          },
          { session: transactionSession }
        );

        await retireUnreferencedBlobs(mongoose.connection.db!, transactionSession, tripId, removed);
        const terminal: Terminal = {
          status: 'committed',
          operation: 'expense.update',
          resourceId: expenseId,
          result: {
            tripId,
            expenseId,
            revision: webExpenseRevision(
              getEnv().JWT_SECRET,
              tripId,
              (await Expense.findOne({ _id: expenseId, trip: tripId })
                .session(transactionSession)
                .select(revisionProjection)
                .lean())!,
              parent!.members
            ),
          },
        };
        const db = mongoose.connection.db!;
        await recordExpenseActivity(db, transactionSession, {
          tripId,
          actorId,
          type: 'expense_updated',
          meta: { expense_id: expenseId, description: description ?? current.description },
        });
        return { keys: removed, terminal };
      })
    );
    if (terminal.status === 'rejected')
      return {
        success: false,
        error: terminal.code,
        code: terminal.code,
      };
    await cleanupRetiredBlobs(mongoose.connection.db!, keys).catch(() => undefined);

    return {
      success: true,
      data: { message: '支出已更新', ...(terminal.status === 'committed' ? terminal.result : {}) },
    };
  } catch (error) {
    if (error instanceof LedgerError)
      return { success: false, error: error.code, code: error.code };
    if (error instanceof RetiredBlobError)
      return { success: false, error: error.code, code: error.code };
    if (error instanceof TripWriteError)
      return { success: false, error: error.code, code: error.code };
    logger.error('Update expense error', error);
    return { success: false, error: 'INTERNAL_ERROR', code: 'INTERNAL_ERROR' };
  }
};

export const deleteExpenseForActor = async (
  actorId: string,
  tripId: string,
  expenseId: string,
  confirmation?: { client_request_id: string; expected_revision: string; base_currency: string }
): Promise<ActionResult<{ message: string }>> => {
  try {
    const { terminal, keys } = await withTripWrite(tripId, actorId, async (transactionSession) => {
      if (
        !confirmation ||
        !z.string().uuid().safeParse(confirmation.client_request_id).success ||
        !/^[a-f0-9]{64}$/.test(confirmation.expected_revision)
      )
        throw new TripWriteError('VALIDATION_ERROR');
      const db = mongoose.connection.db!;
      const request = expenseRequest(
        `${actorId.toLowerCase()}:${confirmation.client_request_id.toLowerCase()}`,
        {
          contractVersion: 2,
          operation: 'web.expense.delete',
          tripId,
          expenseId,
          input: confirmation,
        }
      );
      return withExpenseReceipt(db, transactionSession, request, async () => {
        const doc = await Expense.findOne({ _id: expenseId, trip: tripId })
          .session(transactionSession)
          .select(revisionProjection)
          .lean<{ attachments?: { key: string }[]; description?: string }>();

        const parent = await Trip.findById(tripId)
          .session(transactionSession)
          .select('members baseCurrency')
          .lean();
        const code =
          confirmation.base_currency !== currentLedger().baseCurrency
            ? 'LEDGER_CURRENCY_MISMATCH'
            : !doc
              ? 'RESOURCE_GONE'
              : confirmation.expected_revision !==
                  webExpenseRevision(getEnv().JWT_SECRET, tripId, doc, parent!.members)
                ? 'RESOURCE_CHANGED'
                : null;
        if (code)
          return {
            keys: [],
            terminal: { status: 'rejected', operation: 'expense.delete', tripId, code },
          };
        const keys = await deleteExpenseRecords(db, transactionSession, tripId, expenseId);
        await recordExpenseActivity(db, transactionSession, {
          tripId,
          actorId,
          type: 'expense_deleted',
          meta: { description: doc?.description ?? '', baseCurrency: currentLedger().baseCurrency },
        });
        return {
          keys,
          terminal: {
            status: 'committed',
            operation: 'expense.delete',
            resourceId: expenseId,
            result: { tripId, expenseId, deleted: true },
          },
        };
      });
    });

    if (terminal.status === 'rejected')
      return { success: false, error: terminal.code, code: 'CONFLICT' };
    await cleanupRetiredBlobs(mongoose.connection.db!, keys).catch(() => undefined);

    return { success: true, data: { message: '支出已刪除' } };
  } catch (error) {
    if (error instanceof TripWriteError)
      return { success: false, error: error.code, code: error.code };
    logger.error('Delete expense error', error);
    return { success: false, error: 'INTERNAL_ERROR', code: 'INTERNAL_ERROR' };
  }
};
