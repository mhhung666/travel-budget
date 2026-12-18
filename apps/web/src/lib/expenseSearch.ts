import { createHash } from 'node:crypto';
import { mongo } from 'mongoose';
import {
  expenseCategories,
  expenseSearchInputSchema,
  expenseSearchV2Schema,
  type ExpenseSearchInput,
} from '@travel-budget/contracts';
import { toExpenseDto, type ExpenseDtoInput } from './dto';
import { EMPTY_EXPENSE_FILTERS, filterExpenses } from './expenseFilters';
import { computeTripStats, expenseDayShares } from './tripStats';
import { currentLedger } from './ledger';
import { moneyTotal } from './money';
import { withTripReadInDatabase } from './tripWriteTransaction';
import { toMobileExpenseDetail } from './mobile/expenses';

export class ExpenseSearchChanged extends Error {}
export class ExpenseItineraryDayNotFound extends Error {}
export class ExpenseActivityNotFound extends Error {}
export function parseExpenseSearch(url: URL): ExpenseSearchInput {
  const values: Record<string, string> = {};
  for (const [key, value] of url.searchParams) {
    if (key in values) throw new Error('Duplicate query parameter');
    values[key] = value;
  }
  return expenseSearchInputSchema.parse(values);
}
type SearchRow = ExpenseDtoInput & { itineraryActivity?: mongo.ObjectId };
export type ExpenseSearchOptions = {
  includeItineraryDayIds?: boolean;
  includeSplits?: boolean;
  includeActivity?: boolean;
  activityId?: string;
  itineraryDayId?: string;
};
/** Shared Web filters/calculator, applied before pagination to one authorized snapshot. */
export function searchExpenseRows(
  rows: SearchRow[],
  actorId: string,
  tripId: string,
  input: ExpenseSearchInput,
  options?: ExpenseSearchOptions
) {
  const { cursor, ...filters } = expenseSearchInputSchema.parse(input);
  const identities = new Map<
    string,
    { userId: string | null; displayName: string; isVirtual?: boolean }
  >();
  const identity = (ref: SearchRow['payer']) => {
    const id = ref?._id.toString() ?? '';
    identities.set(id, {
      userId: id || null,
      displayName: ref?.displayName ?? '',
      ...(typeof ref?.isVirtual === 'boolean' ? { isVirtual: ref.isVirtual } : {}),
    });
    return id;
  };
  const payerIds = new Set<string>();
  const activityByExpense = new Map<string, string>();
  const dtos = rows.map((row) => {
    payerIds.add(identity(row.payer));
    row.splits?.forEach((s) => identity(s.user));
    const dto = toExpenseDto(row, tripId, { attachments: false });
    if (options?.includeActivity && row.itineraryActivity)
      activityByExpense.set(dto.id, row.itineraryActivity.toString());
    // Match the existing native DTO's unknown-category bucket; hidden tags never affect search.
    return {
      ...dto,
      category: expenseCategories.includes(dto.category as (typeof expenseCategories)[number])
        ? dto.category
        : 'other',
      tags: [],
      payer_name: row.payer?.displayName ?? '',
    };
  });
  const baseMatches = filterExpenses(dtos, {
    ...EMPTY_EXPENSE_FILTERS,
    keyword: filters.keyword,
    category: filters.category ?? 'all',
    payerId: filters.payerId === 'missing' ? '' : (filters.payerId?.toLowerCase() ?? 'all'),
    dateFrom: filters.dateFrom ?? '',
    dateTo: filters.dateTo ?? '',
  });
  const filtered = options?.activityId
    ? baseMatches.filter((e) => activityByExpense.get(e.id) === options.activityId)
    : baseMatches;
  const dayFilter = options?.itineraryDayId?.toLowerCase();
  // Filtering by a linked day selects whole expenses. Its allocation is a separate
  // ledger total, independent of payment dates and the members' shares.
  const dayAmounts = new Map<string, number>();
  const matches = dayFilter
    ? filtered.filter((e) => {
        if (!e.itinerary_day_ids.includes(dayFilter)) return false;
        const amount = expenseDayShares(e.amount, e.itinerary_day_ids)
          .filter(({ dayId }) => dayId === dayFilter)
          .map(({ share }) => share);
        dayAmounts.set(e.id, moneyTotal(amount));
        return true;
      })
    : filtered;
  const stats = computeTripStats(
    matches.map((e) => ({
      id: e.id,
      category: e.category,
      date: e.date,
      description: e.description,
      amount: e.amount,
      payerId: e.payer_id,
      payerName: e.payer_name,
      splits: e.splits.map((s) => ({ userId: s.user_id, shareAmount: s.share_amount })),
    })),
    [...identities].map(([userId, value]) => ({ userId, name: value.displayName })),
    {}
  );
  // Missing references still belong to the matching accounting totals (no invented identity).
  const missingPaid = matches.filter((e) => !e.payer_id).map((e) => e.amount);
  const ledger = currentLedger();
  const revision = createHash('sha256')
    .update(
      JSON.stringify([
        actorId,
        tripId,
        ledger,
        filters,
        ...(dayFilter ? [dayFilter] : []),
        ...(options?.includeSplits ? ['includeSplits'] : []),
        ...(options?.includeActivity
          ? [{ activityId: options.activityId, links: [...activityByExpense] }]
          : []),
        dtos,
        [...identities],
      ])
    )
    .digest('hex');
  let offset = 0;
  if (cursor) {
    const [previous, index] = cursor.split('.');
    offset = Number(index);
    if (previous !== revision || offset % 20 !== 0 || offset >= matches.length)
      throw new ExpenseSearchChanged();
  }
  const page = matches.slice(offset, offset + 20);
  const parsed = expenseSearchV2Schema.parse({
    ledger,
    filters,
    revision,
    items: page.map((e) => ({
      ...toMobileExpenseDetail(e),
      ledger,
      ...(identities.get(e.payer_id)?.isVirtual === undefined
        ? {}
        : { payerIsVirtual: identities.get(e.payer_id)!.isVirtual }),
    })),
    nextCursor: offset + 20 < matches.length ? `${revision}.${offset + 20}` : null,
    payers: [...payerIds].map((id) => identities.get(id)!),
    summary: {
      count: stats.totalExpenses,
      total: stats.totalAmount,
      mySpent: stats.memberSpends.find((m) => m.userId === actorId)?.share ?? 0,
      categories: stats.categoryStats.map(({ category, count, total }) => ({
        category,
        count,
        total,
      })),
      members: stats.memberSpends
        .map((m) => ({
          ...identities.get(m.userId)!,
          paid: m.userId ? m.paid : moneyTotal(missingPaid),
          share: m.share,
        }))
        .filter((m) => m.paid !== 0 || m.share !== 0),
    },
  });
  if (!options?.includeItineraryDayIds) return parsed;
  return {
    ...parsed,
    ...(dayFilter ? { itineraryDayTotal: moneyTotal([...dayAmounts.values()]) } : {}),
    items: parsed.items.map((item, index) => ({
      ...item,
      itineraryDayIds: page[index].itinerary_day_ids,
      ...(activityByExpense.has(item.id) ? { activityId: activityByExpense.get(item.id) } : {}),
      ...(dayFilter ? { itineraryDayAmount: dayAmounts.get(item.id) } : {}),
      ...(options.includeSplits
        ? {
            splits: page[index].splits.map((s) => ({
              userId: s.user_id || null,
              shareAmount: s.share_amount,
            })),
          }
        : {}),
    })),
  };
}
type StoredExpense = Omit<SearchRow, 'payer' | 'splits'> & {
  _id: mongo.ObjectId;
  trip: mongo.ObjectId;
  payer: mongo.ObjectId | null;
  splits: { user: mongo.ObjectId | null; shareAmount: number }[];
};
type ReadUser = { _id: mongo.ObjectId; displayName: string; isVirtual?: boolean };
export async function readExpenseSearch(
  db: mongo.Db,
  actorId: string,
  tripId: string,
  input: ExpenseSearchInput,
  options?: ExpenseSearchOptions
) {
  return withTripReadInDatabase(
    db,
    tripId,
    actorId,
    async (_session, cursorOptions) => {
      if (options?.itineraryDayId) {
        const day = await db
          .collection('itinerarydays')
          .findOne(
            { _id: new mongo.ObjectId(options.itineraryDayId), trip: new mongo.ObjectId(tripId) },
            { ...cursorOptions(), projection: { _id: 1 } }
          );
        if (!day) throw new ExpenseItineraryDayNotFound();
      }
      if (options?.activityId) {
        if (
          !options.includeActivity ||
          !(await db.collection('itinerarydays').findOne(
            {
              trip: new mongo.ObjectId(tripId),
              'activities._id': new mongo.ObjectId(options.activityId),
            },
            { ...cursorOptions(), projection: { _id: 1 } }
          ))
        )
          throw new ExpenseActivityNotFound();
      }
      const rows = await db
        .collection<StoredExpense>('expenses')
        .find(
          { trip: new mongo.ObjectId(tripId) },
          {
            ...cursorOptions(),
            projection: {
              baseCurrency: 1,
              payer: 1,
              amount: 1,
              originalAmount: 1,
              currency: 1,
              exchangeRate: 1,
              description: 1,
              category: 1,
              date: 1,
              createdAt: 1,
              splits: 1,
              ...(options?.includeActivity ? { itineraryActivity: 1 } : {}),
              ...(options?.includeItineraryDayIds || options?.itineraryDayId
                ? { itineraryDays: 1 }
                : {}),
            },
          }
        )
        .sort({ date: -1, createdAt: -1, _id: -1 })
        .toArray();
      const refs = new Map<string, mongo.ObjectId>();
      for (const row of rows)
        for (const id of [row.payer, ...(row.splits ?? []).map((s) => s.user)])
          if (id) refs.set(id.toString(), id);
      const users = await db
        .collection<ReadUser>('users')
        .find(
          { _id: { $in: [...refs.values()] } },
          { ...cursorOptions(), projection: { displayName: 1, isVirtual: 1 } }
        )
        .toArray();
      const byId = new Map(users.map((u) => [u._id.toString(), { ...u, username: '' }]));
      const user = (id: mongo.ObjectId | null) => (id ? (byId.get(id.toString()) ?? null) : null);
      return searchExpenseRows(
        rows.map((row) => ({
          ...row,
          payer: user(row.payer),
          splits: (row.splits ?? []).map((s) => ({ ...s, user: user(s.user) })),
        })),
        actorId,
        tripId,
        input,
        options
      );
    },
    true
  );
}
