import mongoose, { Types } from 'mongoose';
import type { z } from 'zod';
import { Trip, Expense } from '@/models';
import type { StatsData, PersonalTripStat, ExpenseDetail } from '@/types';
import { baseCurrency, validateLedgerChildrenBatch } from './ledger';
import { roundMoney, moneyTotal } from './money';
import { dbConnect } from './mongodb';
import { generateStatsInsights, STATS_INSIGHT_RULE_VERSION } from './statsInsights';
import { aggregateTimeline, resolveTimelineInterval } from './histogram';
import { personalShare, projectShares } from './personalSpending';
import { readStatsPage } from './readStatsPage';
import type { personalStatsSchema, personalStatsPageSchema } from './validation';
type GetStatsOptions = z.infer<typeof personalStatsSchema>;

type LeanStatExpense = {
  amount: number;
  _id: { toString(): string };
  category: string | null;
  date: Date;
  description: string;
  splits: { user: { toString(): string }; shareAmount: number }[];
  trip: Types.ObjectId;
  baseCurrency?: string;
  tags?: string[] | null;
};

type StatsAggregate = {
  categoryStats: StatsData['categoryStats'];
  tripStats: PersonalTripStat[];
  tagStats: StatsData['tagStats'];
  totalAmount: number;
  totalExpenses: number;
  tripCount: number;
  details: ExpenseDetail[];
  earliest?: string;
  latest?: string;
};

async function personalScope(userId: string, options: GetStatsOptions) {
  await dbConnect();
  // Always resolve current memberships again, even on continuation pages.
  const userTrips = await Trip.find({ 'members.user': userId })
    .select('_id name startDate baseCurrency members.budget')
    .lean<
      {
        _id: Types.ObjectId;
        name: string;
        startDate?: Date | null;
        baseCurrency?: string;
        members: { budget?: object | null }[];
      }[]
    >();
  const ledger = options.displayCurrency
    ? undefined
    : { baseCurrency: options.baseCurrency ?? 'TWD', moneyScale: 2 as const };
  const selectedTrips = ledger
    ? userTrips.filter((trip) => baseCurrency(trip) === ledger.baseCurrency)
    : userTrips;
  await validateLedgerChildrenBatch(mongoose.connection.db!, selectedTrips);
  return {
    ledger,
    selectedTrips,
    currencies: [...new Set(['TWD', ...userTrips.map(baseCurrency)])].sort(),
  };
}

function aggregatePersonalStats(
  expenses: LeanStatExpense[],
  amounts: (number | null)[],
  trips: Awaited<ReturnType<typeof personalScope>>['selectedTrips']
): StatsAggregate {
  const byTrip = new Map(trips.map((trip) => [trip._id.toString(), trip]));
  type Bucket = { total: number; count: number };
  const categoryMap = new Map<string, Bucket>();
  const tripMap = new Map<string, PersonalTripStat>();
  const tagMap = new Map<string, Bucket>();
  // Only insights need grouped details. Timeline rows point to those same objects.
  const details: ExpenseDetail[] = [];
  let earliest: string | undefined;
  let latest: string | undefined;

  function accumulate(map: Map<string, Bucket>, key: string, amount: number | null) {
    const bucket = map.get(key) ?? { total: 0, count: 0 };
    if (amount !== null) bucket.total = moneyTotal([bucket.total, amount]);
    bucket.count++;
    map.set(key, bucket);
  }

  for (const [index, expense] of expenses.entries()) {
    const share = amounts[index];
    const category = expense.category || 'other';
    const tripId = expense.trip.toString();
    const trip = byTrip.get(tripId);
    const date = expense.date.toISOString().slice(0, 10);
    if (!earliest || date < earliest) earliest = date;
    if (!latest || date > latest) latest = date;
    const detail: ExpenseDetail = {
      id: expense._id.toString(),
      date,
      description: expense.description || '',
      amount: share ?? 0,
      tripName: trip?.name ?? '',
      tripId,
      category,
      tags: expense.tags ?? [],
    };
    details.push(detail);
    accumulate(categoryMap, category, share);
    for (const tag of expense.tags ?? []) accumulate(tagMap, tag, share);
    const bucket: PersonalTripStat = tripMap.get(tripId) ?? {
      tripId,
      tripName: detail.tripName,
      tripStartDate: trip?.startDate?.toISOString().slice(0, 10) ?? null,
      total: 0,
      count: 0,
      details: [],
    };
    if (share !== null) bucket.total = moneyTotal([bucket.total, share]);
    bucket.count++;
    bucket.details.push(detail);
    tripMap.set(tripId, bucket);
  }
  const descending = (a: Bucket, b: Bucket) => b.total - a.total;
  const categoryStats = Array.from(categoryMap, ([category, value]) => ({
    category,
    ...value,
  })).sort(descending);
  const tripStats = [...tripMap.values()].sort(descending);
  const tagStats = Array.from(tagMap, ([tag, value]) => ({ tag, ...value })).sort(descending);
  return {
    categoryStats,
    tripStats,
    tagStats,
    totalAmount: moneyTotal(categoryStats.map((c) => c.total)),
    totalExpenses: expenses.length,
    tripCount: tripStats.length,
    details,
    earliest,
    latest,
  };
}

/** Called after Web session or v2 bearer validation with parsed, account-independent options. */
export async function readPersonalReport(
  userId: string,
  options: GetStatsOptions
): Promise<StatsData> {
  const {
    startDate,
    endDate,
    displayCurrency,
    timelineInterval = 'day',
    timelineFilters = {},
  } = options;
  const { ledger, currencies, selectedTrips } = await personalScope(userId, options);
  const tripIds = selectedTrips.map((t) => t._id);

  // 查詢區間（分類統計依支出 date）
  const rangeStart = startDate ? new Date(`${startDate}T00:00:00.000Z`) : null;
  const rangeEnd = endDate ? new Date(`${endDate}T23:59:59.999Z`) : null;

  // 2. Get expenses where the user is in the splits（含內嵌 splits）
  const dateFilter: Record<string, Date> = {};
  if (rangeStart) dateFilter.$gte = rangeStart;
  if (rangeEnd) dateFilter.$lte = rangeEnd;

  const expenses = await Expense.find({
    trip: { $in: tripIds },
    'splits.user': userId,
    ...(rangeStart || rangeEnd ? { date: dateFilter } : {}),
  })
    .select('amount category date description splits trip tags baseCurrency')
    .lean<LeanStatExpense[]>();

  const shares = expenses.map((e) => personalShare(e, userId));
  const projection = displayCurrency
    ? await projectShares(shares, displayCurrency, options.offsetMinutes)
    : undefined;
  const report = projection?.report;
  const complete = !report || report.status === 'complete';
  const current = aggregatePersonalStats(
    expenses,
    projection?.amounts ?? shares.map((row) => row.shareAmount),
    selectedTrips
  );
  const insights = complete ? generateStatsInsights({ tripStats: current.tripStats }) : [];
  const effectiveStart = startDate || current.earliest || '';
  const effectiveEnd = endDate || current.latest || '';
  const timelineExpenses = current.details.filter(
    (detail) =>
      (!timelineFilters.tripId || detail.tripId === timelineFilters.tripId) &&
      (!timelineFilters.category || detail.category === timelineFilters.category) &&
      (!timelineFilters.tag || detail.tags?.includes(timelineFilters.tag)) &&
      (!timelineFilters.expenseId || detail.id === timelineFilters.expenseId)
  );
  const timeline =
    effectiveStart && effectiveEnd
      ? aggregateTimeline(
          timelineExpenses,
          resolveTimelineInterval(effectiveStart, effectiveEnd, timelineInterval),
          effectiveStart,
          effectiveEnd
        )
      : {
          interval: timelineInterval,
          dataPoints: [],
          totalAmount: 0,
          totalCount: 0,
        };
  return {
    ledger,
    report,
    currencies,
    categoryStats: current.categoryStats.map((stat) => ({
      ...stat,
      ledger,
    })),
    tripStats: current.tripStats.map(({ details: _details, ...stat }) => ({
      ...stat,
      ledger,
    })),
    tagStats: current.tagStats.map((stat) => ({ ...stat, ledger })),
    totalAmount: report?.status === 'unavailable' ? null : current.totalAmount,
    totalExpenses: current.totalExpenses,
    tripCount: current.tripCount,
    averagePerTrip: !complete
      ? null
      : current.tripCount
        ? roundMoney(current.totalAmount / current.tripCount)
        : 0,
    startDate: effectiveStart || null,
    endDate: effectiveEnd || null,
    timeline: { ...timeline, ledger },
    insights,
    insightRuleVersion: STATS_INSIGHT_RULE_VERSION,
  };
}

export async function readPersonalReportPage(
  userId: string,
  options: z.infer<typeof personalStatsPageSchema>
) {
  const { selectedTrips, ledger } = await personalScope(userId, options);
  return readStatsPage(userId, selectedTrips, ledger, options);
}
