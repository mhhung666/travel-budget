import { mongo } from 'mongoose';
import { budgetContextV2Schema, budgetPace } from '@travel-budget/contracts';
import { toDateOnly } from './itineraryDayTarget';
import { computeBudgetProgress } from './budget';
import { currentLedger, moneyTotal, LedgerError } from './ledger';
import { roundMoney } from './money';
import { withTripReadInDatabase } from './tripWriteTransaction';
import { webSettingsRevision } from './webSettingsWrite';

/** One authorized snapshot. All expense shares use the same calculator as the Web budget view. */
export async function readBudget(db: mongo.Db, actorId: string, tripId: string, today?: string) {
  return withTripReadInDatabase(db, tripId, actorId, async (_, options) => {
    const trip = await db
      .collection('trips')
      .findOne({ _id: new mongo.ObjectId(tripId) }, options());
    const stored = trip!.members.find(
      (m: { user: mongo.ObjectId }) => m.user.toString() === actorId
    )?.budget;
    const budget = stored
      ? {
          total: stored.total ?? null,
          categories: (stored.categories ?? []).map((c: { category: string; amount: number }) => ({
            category: c.category,
            amount: c.amount,
          })),
        }
      : null;
    const rows = await db
      .collection('expenses')
      .find(
        { trip: trip!._id },
        {
          ...options(),
          projection: { category: 1, amount: 1, splits: 1, ...(today && { date: 1 }) },
        }
      )
      .toArray();
    const expenses = rows.map((row) => ({
      date: today ? toDateOnly(row.date) : null,
      category: row.category ?? 'other',
      amount: row.amount,
      splits: (row.splits ?? []).map(
        (s: { user?: { toString(): string } | null; shareAmount: number }) => ({
          user_id: s.user?.toString() ?? '',
          share_amount: s.shareAmount,
        })
      ),
    }));
    const progress = computeBudgetProgress(budget, expenses, actorId);
    moneyTotal([progress.totalSpent]);
    progress.categories.forEach((c) => moneyTotal([c.spent]));
    const result = budgetContextV2Schema.safeParse({
      ledger: currentLedger(),
      tripId,
      revision: webSettingsRevision(tripId, actorId, trip!, 'budget', stored),
      budget,
      progress: {
        ...progress,
        remaining:
          progress.total === null ? null : roundMoney(progress.total - progress.totalSpent),
        categories: progress.categories.map((c) => ({
          ...c,
          remaining: c.budget === null ? null : roundMoney(c.budget - c.spent),
        })),
      },
    });
    if (!result.success) throw new LedgerError('LEDGER_DATA_INVALID');
    if (!today) return result.data;
    // Use the same normalized shares and payment dates as the Web budget. This view
    // is ledger-only: it never reads currency preferences or consults a rate provider.
    const todaySpent = computeBudgetProgress(
      null,
      expenses.filter((row) => row.date === today),
      actorId
    ).totalSpent;
    const pace = budgetPace({
      day: today,
      startDate: toDateOnly(trip!.startDate),
      endDate: toDateOnly(trip!.endDate),
      total: progress.total,
      spent: progress.totalSpent,
    });
    return { ...result.data, pace: { day: today, todaySpent, ...pace } };
  });
}
