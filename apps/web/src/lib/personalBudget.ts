import { mongo } from 'mongoose';
import {
  localReportDay,
  personalBudgetSchema,
  remainingTripBudget,
  type PersonalBudget,
} from '@travel-budget/contracts';
import { currentLedger, LedgerError } from './ledger';
import { moneyTotal } from './money';
import { personalShare, readShareRates, projectShares, type LedgerShare } from './personalSpending';
import { readCurrencyPreference } from './accountProfile';
import { splitMemberFilter } from './statsExpenseQuery';
import { TripWriteError, withTripReadInDatabase } from './tripWriteTransaction';

type ShareRow = Parameters<typeof personalShare>[0];
type BudgetDisplay = NonNullable<PersonalBudget['display']>;

async function displayAmounts(
  shares: LedgerShare[],
  target: string,
  currency: string,
  day: string,
  total: number | null,
  spent: number,
  offsetMinutes: number
): Promise<BudgetDisplay> {
  // A single provider read covers both purposes. Never subtract historical conversions
  // from a current quote. Convert the remaining ledger amount independently, including its sign.
  const allowance = {
    date: day,
    currency,
    shareAmount: total === null ? 0 : Math.max(total, spent),
  };
  const rates = await readShareRates([...shares, allowance], target, undefined, offsetMinutes);
  const converted = await projectShares(shares, target, offsetMinutes, rates);
  const displaySpent =
    converted.report.status === 'complete'
      ? moneyTotal(converted.amounts.map((value) => value ?? 0))
      : null;
  const quote = total === null ? null : rates.quote(allowance);
  const balance = remainingTripBudget(total, spent);
  const reference =
    quote?.quoteDate && total !== null && balance !== null
      ? {
          date: quote.quoteDate,
          total: moneyTotal([total * quote.rate]),
          remaining: moneyTotal([balance * quote.rate]),
        }
      : null;
  return { currency: target, spent: displaySpent, reference };
}

/** Only the requesting member's budget, never a group total or another member's settings. */
export async function readPersonalBudget(
  db: mongo.Db,
  actor: string,
  tripId: string,
  offsetMinutes = 0
): Promise<PersonalBudget> {
  const day = localReportDay(Date.now(), offsetMinutes);
  const user = new mongo.ObjectId(actor);
  const trip = new mongo.ObjectId(tripId);
  const access = { _id: trip, 'members.user': user, expenseDeliveryDeleting: { $ne: true } };
  const snapshot = await withTripReadInDatabase(
    db,
    tripId,
    actor,
    async (_session, options) => {
      const parent = await db.collection('trips').findOne(access, {
        ...options(),
        projection: { startDate: 1, endDate: 1, 'members.$': 1 },
      });
      if (!parent) throw new TripWriteError('FORBIDDEN');
      const total: number | null = parent.members[0].budget?.total ?? null;
      const ledger = currentLedger();
      const rows = db
        .collection<ShareRow & { trip: mongo.ObjectId }>('expenses')
        .find(
          { trip, 'splits.user': splitMemberFilter(user) },
          { ...options(), projection: { amount: 1, baseCurrency: 1, date: 1, splits: 1 } }
        );
      const shares: LedgerShare[] = [];
      for await (const row of rows) shares.push(personalShare(row, actor));
      const spent = moneyTotal(shares.map((row) => row.shareAmount));
      const todaySpent = moneyTotal(
        shares.filter((row) => row.date === day).map((row) => row.shareAmount)
      );
      return {
        shares,
        base: {
          tripId,
          day,
          ledger,
          total,
          spent,
          todaySpent,
          startDate: parent.startDate?.toISOString().slice(0, 10) ?? null,
          endDate: parent.endDate?.toISOString().slice(0, 10) ?? null,
        },
      };
    },
    true
  );
  // Provider calls must not hold a transaction open.
  const { preferredCurrency } = await readCurrencyPreference(actor);
  const { base, shares } = snapshot;
  let display: BudgetDisplay | null = null;
  if (preferredCurrency !== base.ledger.baseCurrency && (base.spent > 0 || base.total !== null)) {
    display = await displayAmounts(
      shares,
      preferredCurrency,
      base.ledger.baseCurrency,
      day,
      base.total,
      base.spent,
      offsetMinutes
    );
    if (!(await db.collection('trips').findOne(access, { projection: { _id: 1 } })))
      throw new TripWriteError('FORBIDDEN');
  }
  const result = personalBudgetSchema.safeParse({ ...base, display });
  if (!result.success) throw new LedgerError('LEDGER_DATA_INVALID');
  return result.data;
}
