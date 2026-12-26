import type { mongo } from 'mongoose';
import { z } from 'zod';
import { getEnv } from '@/lib/env';
import { currentLedger } from '@/lib/ledger';
import { withTripReadInDatabase } from '@/lib/tripWriteTransaction';
import { roster } from '@/lib/memberManagement';
import { journeyRecap } from '@travel-budget/companion';
import { readPaymentContext, readTripClosingContext } from '@/lib/paymentWrite';
import {
  readExpenseSearch,
  ExpenseSearchChanged,
  ExpenseActivityNotFound,
  ExpenseItineraryDayNotFound,
} from '@/lib/expenseSearch';
import { expenseSearchInputSchema, idSchema } from '@travel-budget/contracts';

export const expenseListSchema = expenseSearchInputSchema.safeExtend({
  tripId: idSchema,
  itineraryDayId: idSchema.toLowerCase().optional(),
  includeSplits: z.boolean().optional(),
  activityId: idSchema.toLowerCase().optional(),
});
export async function getExpense(
  db: mongo.Db,
  actorId: string,
  tripId: string,
  expenseId: string,
  includeActivity = false
) {
  const { readAssistantExpense } = await import('@/lib/expenseMaintenance');
  return readAssistantExpense(db, actorId, tripId, expenseId, getEnv().JWT_SECRET, includeActivity);
}
export function listMembers(db: mongo.Db, actorId: string, tripId: string) {
  return withTripReadInDatabase(db, tripId, actorId, async (_, options) => {
    const { members, revision } = await roster(db, options, actorId, tripId, getEnv().JWT_SECRET);
    return {
      tripId,
      ledger: currentLedger(),
      revision,
      members: members.map(({ id, displayName, isVirtual }) => ({
        id,
        displayName,
        isVirtual,
        isMe: id === actorId,
      })),
    };
  });
}
type ClosingRequest = { today: string; includeBudget: boolean; includeExpenseCount: boolean };
function summarizeTrip(
  actorId: string,
  request: ClosingRequest,
  context: Awaited<ReturnType<typeof readTripClosingContext>>
) {
  const { settlement, closing } = context;
  const mine = settlement.balances.find((b) => b.userId === actorId);
  if (!mine) return null;
  const ledger = currentLedger();
  const summary = journeyRecap({
    ...closing,
    userId: actorId,
    today: request.today,
    currency: ledger.baseCurrency,
    mySpent: mine.totalOwed,
    settlement: {
      ledger,
      totalExpenses: settlement.totalExpenses,
      balances: settlement.balances,
      payments: settlement.payments,
    },
    transfers: settlement.suggestedTransfers,
  });
  if (!summary) return null;
  // Return only counts for repayments. Keep hints, recorded payments and actual transfers distinct.
  return {
    status: summary.status,
    days: summary.days,
    myShare: summary.share,
    myPaid: summary.paid,
    averageDailyShare: summary.average,
    myOutstanding: summary.balance,
    mySuggestedTransferCount: summary.mine,
    suggestedTransferCount: summary.transfers,
    recordedPaymentCount: summary.payments,
    ...(request.includeExpenseCount && { expenseCount: summary.expenseCount }),
    ...(request.includeBudget && { remainingBudget: summary.remaining }),
  };
}

export async function settlement(
  db: mongo.Db,
  actorId: string,
  tripId: string,
  request?: ClosingRequest
) {
  const secret = getEnv().JWT_SECRET;
  const closing =
    request && (await readTripClosingContext(db, actorId, tripId, secret, request.includeBudget));
  const { settlement, settlementRevision } =
    closing ?? (await readPaymentContext(db, actorId, tripId, secret));
  // Settlement permission does not include payment notes or individual expense history.
  const { status, totalExpenses, balances, suggestedTransfers } = settlement;
  return {
    tripId,
    ledger: currentLedger(),
    revision: settlementRevision,
    status,
    totalExpenses,
    balances,
    suggestedTransfers,
    ...(request && closing && { recap: summarizeTrip(actorId, request, closing) }),
  };
}
export async function listExpenses(
  db: mongo.Db,
  actorId: string,
  tripId: string,
  args: unknown,
  includeActivity = false
) {
  const {
    tripId: _,
    itineraryDayId,
    includeSplits,
    activityId,
    ...filters
  } = expenseListSchema.parse(args);
  if (activityId && !includeActivity) return { error: 'NOT_FOUND' };
  try {
    const result = await readExpenseSearch(db, actorId, tripId, filters, {
      includeItineraryDayIds: true,
      includeSplits,
      includeActivity,
      activityId,
      ...(itineraryDayId ? { itineraryDayId } : {}),
    });
    const { ledger, items, nextCursor, summary } = result;
    return {
      tripId,
      ledger,
      items,
      ...('itineraryDayTotal' in result ? { itineraryDayTotal: result.itineraryDayTotal } : {}),
      nextCursor,
      count: summary.count,
      total: summary.total,
      mySpent: summary.mySpent,
    };
  } catch (e) {
    if (e instanceof ExpenseActivityNotFound) return { error: 'NOT_FOUND' };
    if (e instanceof ExpenseSearchChanged) return { error: 'RESOURCE_CHANGED' };
    if (e instanceof ExpenseItineraryDayNotFound) return { error: 'ITINERARY_DAY_NOT_FOUND' };
    throw e;
  }
}
