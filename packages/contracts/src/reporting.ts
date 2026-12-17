import { z } from 'zod';
import {
  currencyCodeSchema,
  dateSchema,
  idSchema,
  ledgerSchema,
  originalShare,
} from './primitives.ts';
import { expenseCategories } from './expenses.ts';

// Minutes east of UTC, measured on the device. Only the reporting cut-off is localized.
// Expense, trip and rate dates are stored calendar days and must never be shifted.
export const utcOffsetMinutes = z.number().int().min(-720).max(840);

export function localReportDay(instant: number, offsetMinutes = 0): string {
  return new Date(instant + offsetMinutes * 60_000).toISOString().slice(0, 10);
}

export function parseOffsetParameter(value: string | null) {
  if (value === null) return 0;
  return /^-?\d{1,3}$/.test(value) ? utcOffsetMinutes.safeParse(Number(value)).data : undefined;
}

const count = z.number().int().nonnegative();
const interval = z.enum(['day', 'week', 'month']);
const range = {
  startDate: dateSchema.optional(),
  endDate: dateSchema.optional(),
  offsetMinutes: utcOffsetMinutes.optional(),
};
function validRange({ startDate, endDate }: { startDate?: string; endDate?: string }) {
  return (!startDate && !endDate) || !!(startDate && endDate && startDate <= endDate);
}
export const spendingQuery = z
  .strictObject({ ...range, interval: interval.optional() })
  .refine(validRange);
export const spendingPageQuery = z
  .strictObject({
    ...range,
    displayCurrency: currencyCodeSchema,
    ratesAsOf: z.number().int().positive(),
    tripId: idSchema.optional(),
    category: z.enum(expenseCategories).optional(),
    itemId: idSchema.optional(),
    periodStart: dateSchema.optional(),
    periodEnd: dateSchema.optional(),
    cursor: z.string().min(1).max(512).optional(),
  })
  .refine(validRange)
  .refine((q) => validRange({ startDate: q.periodStart, endDate: q.periodEnd }));

const bucket = { total: originalShare, count };
export const comparisonSchema = z.strictObject({
  startDate: dateSchema,
  endDate: dateSchema,
  totalAmount: originalShare,
  estimated: z.boolean(),
});

export const spendingSummarySchema = z
  .strictObject({
    displayCurrency: currencyCodeSchema,
    ratesAsOf: z.number().int().positive(),
    offsetMinutes: utcOffsetMinutes,
    status: z.enum(['complete', 'partial', 'unavailable']),
    estimated: z.boolean(),
    includedCount: count,
    totalExpenses: count,
    totalAmount: originalShare.nullable(),
    tripCount: count,
    spendingDays: count.nullable(),
    averagePerTrip: originalShare.nullable(),
    averagePerDay: originalShare.nullable(),
    comparison: comparisonSchema.nullable(),
    categories: z
      .array(z.strictObject({ ...bucket, category: z.enum(expenseCategories) }))
      .max(expenseCategories.length),
    trips: z.array(z.strictObject({ ...bucket, tripId: idSchema, tripName: z.string() })).max(20),
    items: z
      .array(
        z.strictObject({
          ...bucket,
          itemId: idSchema,
          category: z.enum(expenseCategories),
          description: z.string(),
        })
      )
      .max(20),
    interval,
    periods: z
      .array(
        z.strictObject({ startDate: dateSchema, endDate: dateSchema, amount: originalShare, count })
      )
      .max(366),
    periodsTruncated: z.boolean(),
  })
  .refine(
    (s) =>
      s.includedCount <= s.totalExpenses &&
      (s.status === 'complete'
        ? s.includedCount === s.totalExpenses && s.totalAmount !== null
        : s.averagePerTrip === null &&
          s.averagePerDay === null &&
          s.comparison === null &&
          (s.status === 'unavailable'
            ? s.includedCount === 0 && s.totalAmount === null
            : s.includedCount > 0 && s.includedCount < s.totalExpenses && s.totalAmount !== null))
  );

export const spendingPageSchema = z.strictObject({
  displayCurrency: currencyCodeSchema,
  items: z
    .array(
      z
        .strictObject({
          id: idSchema,
          tripId: idSchema,
          tripName: z.string(),
          date: dateSchema,
          description: z.string(),
          category: z.enum(expenseCategories),
          ledger: ledgerSchema,
          amount: originalShare,
          displayAmount: originalShare.nullable(),
          quoteDate: dateSchema.nullable(),
          unavailableReason: z.enum(['future', 'missing']).optional(),
        })
        .refine((row) => (row.displayAmount === null) === !!row.unavailableReason)
    )
    .max(20),
  nextCursor: z.string().max(512).nullable(),
});

export type SpendingQuery = z.infer<typeof spendingQuery>;
export type SpendingPageQuery = z.infer<typeof spendingPageQuery>;
export type SpendingSummary = z.infer<typeof spendingSummarySchema>;
export type SpendingPage = z.infer<typeof spendingPageSchema>;
export type SpendingComparison = z.infer<typeof comparisonSchema>;

/** Only compare completed calendar days to a non-overlapping range, clamping leap day. */
export function previousYearRange(
  startDate: string | undefined,
  endDate: string | undefined,
  today: string
) {
  if (!startDate || !endDate || startDate > endDate || endDate > today || startDate < '0002-01-01')
    return null;
  const prior = (day: string) => {
    const candidate = String(Number(day.slice(0, 4)) - 1).padStart(4, '0') + day.slice(4);
    return candidate.endsWith('-02-29') ? candidate.slice(0, 8) + '28' : candidate;
  };
  const end = prior(endDate);
  if (end >= startDate) return null;
  return { startDate: prior(startDate), endDate: end };
}

export function spendingPreset(preset: 'month' | 'year' | 'all', today: string) {
  if (preset === 'all') return { startDate: '', endDate: '' };
  return {
    startDate: preset === 'year' ? today.slice(0, 4) + '-01-01' : today.slice(0, 7) + '-01',
    endDate: today,
  };
}
