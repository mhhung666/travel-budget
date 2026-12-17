import { z } from 'zod';
import {
  currencyCodeSchema,
  dateSchema,
  idSchema,
  ledgerSchema,
  originalShare,
} from './primitives.ts';
import { remainingTripBudget } from './itinerary.ts';

const signedAmount = z
  .number()
  .finite()
  .refine((value) => originalShare.safeParse(Math.abs(value)).success);

/** Newly loaded private amounts. Existing trip and budget write contracts are unchanged. */
export const personalBudgetSchema = z
  .strictObject({
    tripId: idSchema,
    ledger: ledgerSchema,
    day: dateSchema,
    startDate: dateSchema.nullable(),
    endDate: dateSchema.nullable(),
    total: originalShare.nullable(),
    spent: originalShare,
    todaySpent: originalShare,
    display: z
      .strictObject({
        currency: currencyCodeSchema,
        spent: originalShare.nullable(), // historical share rates, complete only
        reference: z
          .strictObject({
            date: dateSchema,
            total: originalShare,
            remaining: signedAmount,
          })
          .nullable(),
      })
      .nullable(),
  })
  .refine(
    (row) =>
      row.todaySpent <= row.spent &&
      row.display?.currency !== row.ledger.baseCurrency &&
      (!row.display?.reference || (row.total !== null && row.display.reference.date <= row.day))
  );
export type PersonalBudget = z.infer<typeof personalBudgetSchema>;

/** Extra private figures may finish loading after the ledger, day or budget has changed. */
export function matchesPersonalBudget(
  row: PersonalBudget | undefined,
  current: Pick<PersonalBudget, 'tripId' | 'day' | 'spent' | 'total'> &
    Partial<Pick<PersonalBudget, 'startDate' | 'endDate'>> & {
      currency: string;
      preferredCurrency?: string;
    }
): row is PersonalBudget {
  return (
    !!row &&
    row.tripId === current.tripId &&
    row.ledger.baseCurrency === current.currency &&
    row.day === current.day &&
    row.total === current.total &&
    row.spent === current.spent &&
    (current.startDate === undefined || row.startDate === current.startDate) &&
    (current.endDate === undefined || row.endDate === current.endDate) &&
    (!row.display ||
      !current.preferredCurrency ||
      row.display.currency === current.preferredCurrency)
  );
}

type PaceInput = Pick<PersonalBudget, 'total' | 'spent' | 'startDate' | 'endDate' | 'day'>;
export type BudgetStatus = 'unset' | 'ok' | 'near' | 'used' | 'over';
export const BUDGET_WARNING_PERCENT = 80;

/**
 * Dates are literal calendar days. Elapsed and available days both include today.
 * Only divide an unspent balance. Round the daily allowance down so it fits the ledger.
 */
export function budgetPace({ total, spent, startDate, endDate, day }: PaceInput) {
  const remaining = remainingTripBudget(total, spent);
  const spentCents = Math.round(spent * 100);
  const totalCents = total === null ? null : Math.round(total * 100);
  const ratio = totalCents ? spentCents / totalCents : null;
  const status: BudgetStatus =
    remaining === null
      ? 'unset'
      : remaining < 0
        ? 'over'
        : remaining === 0
          ? 'used'
          : ratio !== null && ratio >= BUDGET_WARNING_PERCENT / 100
            ? 'near'
            : 'ok';
  const summary = { remaining, status, ratio };
  if (
    !startDate ||
    !endDate ||
    startDate > endDate ||
    ![startDate, endDate, day].every((value) => dateSchema.safeParse(value).success)
  ) {
    return { ...summary, calendar: null };
  }
  const days = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 86400000 + 1;
  const duration = days(startDate, endDate);
  const active = day >= startDate && day <= endDate;
  const elapsed = day < startDate ? 0 : day > endDate ? duration : days(startDate, day);
  const daysLeft = day > endDate ? 0 : day < startDate ? duration : days(day, endDate);
  const available = remaining === null ? null : Math.max(0, Math.round(remaining * 100));
  const perDay = available !== null && daysLeft ? Math.floor(available / daysLeft) / 100 : null;
  // Simple run rate. Count all recorded shares, including advances. Never store this projection.
  const projectedCents =
    active && elapsed < duration && spentCents > 0 && totalCents !== null
      ? Math.round((spentCents * duration) / elapsed)
      : null;
  const forecast =
    projectedCents !== null && Number.isSafeInteger(spentCents * duration)
      ? projectedCents / 100
      : null;
  return { ...summary, calendar: { active, duration, elapsed, daysLeft, perDay, forecast } };
}
export type BudgetPace = ReturnType<typeof budgetPace>;

/** Avoid rounding 79.99% up to the warning threshold or 99.99% to a depleted balance. */
export function usedBudgetPercent(ratio: number) {
  return Math.floor(ratio * 100 + Number.EPSILON * 100);
}
