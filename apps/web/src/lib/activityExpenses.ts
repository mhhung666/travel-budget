import { mongo } from 'mongoose';
import {
  activityExpensesSchema,
  type ActivityLink,
  type ActivityExpenseGroup,
} from '@travel-budget/contracts';
import { Expense } from '@/models';
import { currentLedger, assertUnit } from './ledger';
import { expenseDayShares } from './tripStats';
import { normalizeShares, moneyTotal, roundMoney } from './money';
import type { TripTransactionOptions } from './tripWriteTransaction';

// Both adapters authorize the member and ledger before reading. Only return the actor's share.
export async function readActivityExpenses(tripId: string, actorId: string) {
  const ledger = currentLedger();
  const rows = await Expense.find({
    trip: tripId,
    $or: [{ itineraryActivity: { $type: 'objectId' } }, { 'itineraryDays.0': { $exists: true } }],
  })
    .select(
      '_id itineraryActivity itineraryDays date description amount baseCurrency splits.user splits.shareAmount'
    )
    .sort({ date: -1, createdAt: -1, _id: -1 })
    .lean<
      {
        _id: mongo.ObjectId;
        itineraryActivity?: mongo.ObjectId;
        itineraryDays?: mongo.ObjectId[];
        splits?: { user?: mongo.ObjectId; shareAmount: number }[];
        date: Date;
        description: string;
        amount: number;
        baseCurrency?: string;
      }[]
    >();
  const groups = new Map<string, ActivityExpenseGroup>();
  const daily = new Map<string, number>();
  for (const row of rows) {
    assertUnit(row, ledger.baseCurrency);
    if (row.itineraryDays?.length) {
      for (const { dayId, share } of expenseDayShares(row.amount, row.itineraryDays.map(String))) {
        if (dayId) daily.set(dayId, moneyTotal([daily.get(dayId) ?? 0, share]));
      }
    }
    if (!row.itineraryActivity) continue;
    const activityId = row.itineraryActivity.toString();
    const group: ActivityExpenseGroup = groups.get(activityId) ?? {
      activityId,
      total: 0,
      myShare: 0,
      items: [],
    };
    const splits = row.splits ?? [];
    const shares = normalizeShares(
      row.amount,
      splits.map((s) => s.shareAmount ?? 0)
    );
    group.myShare = moneyTotal([
      group.myShare ?? 0,
      ...shares.filter((_, i) => splits[i].user?.toString() === actorId),
    ]);
    const amount = roundMoney(row.amount);
    group.total = moneyTotal([group.total, amount]);
    group.items.push({
      id: row._id.toString(),
      date: row.date.toISOString().slice(0, 10),
      description: row.description,
      amount,
    });
    groups.set(activityId, group);
  }
  return activityExpensesSchema.parse({
    ledger,
    groups: [...groups.values()],
    days: Array.from(daily, ([dayId, total]) => ({ dayId, total })),
  });
}

// Validate the exact activity and its current day inside the existing trip-fenced write.
export async function activityBelongsToDay(
  db: mongo.Db,
  tripId: string,
  link: ActivityLink,
  options: TripTransactionOptions
) {
  return Boolean(
    await db.collection('itinerarydays').findOne(
      {
        _id: new mongo.ObjectId(link.dayId),
        trip: new mongo.ObjectId(tripId),
        'activities._id': new mongo.ObjectId(link.activityId),
      },
      { ...options, projection: { _id: 1 } }
    )
  );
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
