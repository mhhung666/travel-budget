import { mongo } from 'mongoose';
import { activityExpensesSchema, type ActivityExpenseGroup } from '@travel-budget/contracts';
import { Expense } from '@/models';
import { currentLedger, assertUnit } from './ledger';
import { moneyTotal, roundMoney } from './money';
import type { TripTransactionOptions } from './tripWriteTransaction';

// Both adapters authorize the member and ledger before reading. Never populate private fields.
export async function readActivityExpenses(tripId: string) {
  const ledger = currentLedger();
  const rows = await Expense.find({ trip: tripId, itineraryActivity: { $type: 'objectId' } })
    .select('_id itineraryActivity date description amount baseCurrency')
    .sort({ date: -1, createdAt: -1, _id: -1 })
    .lean<
      {
        _id: mongo.ObjectId;
        itineraryActivity: mongo.ObjectId;
        date: Date;
        description: string;
        amount: number;
        baseCurrency?: string;
      }[]
    >();
  const groups = new Map<string, ActivityExpenseGroup['items']>();
  for (const row of rows) {
    assertUnit(row, ledger.baseCurrency);
    const id = row.itineraryActivity.toString();
    const items = groups.get(id) ?? [];
    items.push({
      id: row._id.toString(),
      date: row.date.toISOString().slice(0, 10),
      description: row.description,
      amount: roundMoney(row.amount),
    });
    groups.set(id, items);
  }
  return activityExpensesSchema.parse({
    ledger,
    groups: Array.from(groups, ([activityId, items]) => ({
      activityId,
      items,
      total: moneyTotal(items.map((item) => item.amount)),
    })),
  });
}

// Only sever the activity pointer. Neither the ledger nor the independently selected days change.
export async function unlinkActivityExpenses(
  db: mongo.Db,
  tripId: string,
  ids: string[],
  options: TripTransactionOptions
) {
  if (!ids.length) return;
  await db.collection('expenses').updateMany(
    {
      trip: new mongo.ObjectId(tripId),
      itineraryActivity: { $in: ids.map((id) => new mongo.ObjectId(id)) },
    },
    { $unset: { itineraryActivity: '' } },
    options
  );
}
