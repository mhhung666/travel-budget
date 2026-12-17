import mongoose, { Types } from 'mongoose';
import type { TripShareEstimates } from '@travel-budget/contracts';
import { Trip } from '@/models';
import {
  personalExpenseRows,
  personalMembership,
  verifyPersonalMembership,
} from './personalExpenseRead';
import { dbConnect } from './mongodb';
import { readCurrencyPreference } from './accountProfile';
import { baseCurrency, ledgerOf, validateLedgerChildrenBatch } from './ledger';
import { moneyTotal } from './money';
import { convertShare, personalShare, readShareRates } from './personalSpending';

type TripRow = {
  _id: Types.ObjectId;
  baseCurrency?: string;
  members: { budget?: object | null }[];
};
type ExpenseRow = Parameters<typeof personalShare>[0] & { trip: Types.ObjectId };

/** Optional, independently loaded estimates for member cards. Never convert balances or paid amounts. */
export async function readTripShareEstimates(
  actor: string,
  ids: string[],
  offsetMinutes = 0
): Promise<TripShareEstimates> {
  await dbConnect();
  const { preferredCurrency: displayCurrency } = await readCurrencyPreference(actor);
  const selected = await Trip.find({ _id: { $in: ids }, ...personalMembership(actor) })
    .select('_id baseCurrency members.budget')
    .lean<TripRow[]>();
  const foreign = selected.filter((row) => baseCurrency(row) !== displayCurrency);
  const response: TripShareEstimates = { displayCurrency, items: [] };
  if (!foreign.length) return response;
  await validateLedgerChildrenBatch(mongoose.connection.db!, foreign);

  const tripIds = foreign.map((row) => row._id);
  const expenses = await personalExpenseRows<ExpenseRow>(actor, tripIds, {
    trip: 1,
    amount: 1,
    date: 1,
    baseCurrency: 1,
    splits: 1,
  });
  const shares = expenses.map((expense) => ({
    ...personalShare(expense, actor),
    tripId: expense.trip.toString(),
  }));
  const rates = await readShareRates(shares, displayCurrency, undefined, offsetMinutes);
  const totals = new Map<string, { mySpent: number; displayAmount: number | null }>();
  for (const share of shares) {
    const sum = totals.get(share.tripId) ?? { mySpent: 0, displayAmount: 0 };
    sum.mySpent = moneyTotal([sum.mySpent, share.shareAmount]);
    const { displayAmount } = convertShare(share, rates);
    sum.displayAmount =
      sum.displayAmount === null || displayAmount === null
        ? null
        : moneyTotal([sum.displayAmount, displayAmount]);
    totals.set(share.tripId, sum);
  }
  for (const trip of foreign) {
    const tripId = trip._id.toString();
    const sum = totals.get(tripId);
    if (!sum?.mySpent || sum.displayAmount === null) continue;
    response.items.push({
      tripId,
      ledger: ledgerOf(trip),
      mySpent: sum.mySpent,
      displayAmount: sum.displayAmount,
    });
  }
  await verifyPersonalMembership(actor, tripIds);
  return response;
}
