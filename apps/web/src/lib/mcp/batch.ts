import { z } from 'zod';
import { dateSchema } from '@travel-budget/contracts';
import { ITINERARY_IMPORT_LIMITS as limits } from '@/lib/ai/importLimits';
import { expenseProposal, identity } from './ledgerProposal';
import { appendDaySchema, type DayProposal } from './itineraryProposal';

// Limit sequential writes per RPC. Each new item still consumes the single-item quota.
export const maxBatchSize = 10;
const expenseItem = expenseProposal.omit({
  tripId: true,
  expectedRevision: true,
  baseCurrency: true,
});
const dayItem = appendDaySchema.omit({ kind: true }).extend({ requestId: identity.requestId });
export const expenseBatchSchema = z.strictObject({
  tripId: identity.tripId,
  baseCurrency: identity.baseCurrency,
  expectedRevision: identity.expectedRevision,
  expenses: z.array(expenseItem).min(1).max(maxBatchSize),
});
export const itineraryBatchSchema = z.strictObject({
  tripId: identity.tripId,
  expectedStartDate: dateSchema,
  expectedEndDate: dateSchema.nullable(),
  days: z.array(dayItem).min(1).max(maxBatchSize),
});

// Check shared fields and routing keys before any mutation. Validate the remaining
// fields strictly per item so a malformed split or activity cannot cancel other rows.
const key = z.looseObject({ requestId: identity.requestId });
const expenseEnvelope = expenseBatchSchema.extend({
  expenses: z.array(key).min(1).max(maxBatchSize),
});
const itineraryEnvelope = itineraryBatchSchema.extend({
  days: z
    .array(key.extend({ date: dateSchema }))
    .min(1)
    .max(maxBatchSize),
});

export function parseBatch(action: 'propose_expenses' | 'propose_itinerary_batch', args: unknown) {
  if (action === 'propose_expenses') {
    const input = expenseEnvelope.safeParse(args).data;
    if (!input) return null;
    const { expenses, ...shared } = input;
    if (new Set(expenses.map((e) => e.requestId)).size !== expenses.length) return null;
    const items = expenses.map((raw) => {
      const entry = expenseItem.safeParse(raw).data;
      return { requestId: raw.requestId, input: entry ? { ...shared, ...entry } : null };
    });
    return { kind: 'expenses' as const, tripId: shared.tripId, items };
  }
  const input = itineraryEnvelope.safeParse(args).data;
  if (!input) return null;
  const { days, ...shared } = input;
  if (
    new Set(days.map((d) => d.requestId)).size !== days.length ||
    new Set(days.map((d) => d.date)).size !== days.length
  )
    return null;
  const items = days.map((raw) => {
    const parsed = dayItem.safeParse(raw).data;
    const ref = { requestId: raw.requestId, date: raw.date };
    if (!parsed) return { ...ref, input: null };
    const { requestId, ...fields } = parsed;
    const day: DayProposal = { kind: 'append', ...fields };
    return { ...ref, input: { ...shared, requestId, days: [day] } };
  });
  if (
    items.reduce((sum, item) => sum + (item.input?.days[0].activities.length ?? 0), 0) >
    limits.totalActivities
  )
    return null;
  return { kind: 'itinerary' as const, tripId: shared.tripId, items };
}
