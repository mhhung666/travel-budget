import mongoose, { Types } from 'mongoose';
import type { z } from 'zod';
import { Trip } from '@/models';
import {
  personalExpenseRows,
  personalMembership,
  verifyPersonalMembership,
} from './personalExpenseRead';
import type { StatsData, PersonalTripStat, ExpenseDetail } from '@/types';
import { baseCurrency, validateLedgerChildrenBatch } from './ledger';
import { roundMoney, moneyTotal } from './money';
import { dbConnect } from './mongodb';
import { generateStatsInsights, STATS_INSIGHT_RULE_VERSION } from './statsInsights';
import { aggregateTimeline, resolveTimelineInterval } from './histogram';
import { localReportDay, previousYearRange } from '@travel-budget/contracts';
import { personalShare, projectShares, readShareRates } from './personalSpending';
import { readStatsPage, newestStatsPage } from './readStatsPage';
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
  spendingDays: number;
  items: NonNullable<StatsData['itemStats']>;
  details: ExpenseDetail[];
  earliest?: string;
  latest?: string;
};

async function personalScope(userId: string, options: GetStatsOptions) {
  await dbConnect();
  // Always resolve current memberships again, even on continuation pages.
  const userTrips = await Trip.find(personalMembership(userId))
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
  const itemMap = new Map<string, NonNullable<StatsData['itemStats']>[number]>();
  const days = new Set<string>();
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
    // Use a representative authorized expense ID for drill-downs. Never put personal text in a URL.
    if (detail.description) {
      const key = category + '\0' + detail.description;
      const item = itemMap.get(key) ?? {
        itemId: detail.id,
        category,
        description: detail.description,
        total: 0,
        count: 0,
      };
      if (detail.id < item.itemId) item.itemId = detail.id;
      if (share !== null) item.total = moneyTotal([item.total, share]);
      item.count++;
      itemMap.set(key, item);
    }
    if (share !== null && share > 0) days.add(date);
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
    spendingDays: days.size,
    items: [...itemMap.values()],
    details,
    earliest,
    latest,
  };
}

/** Called after Web session or v2 bearer validation with parsed, account-independent options. */
export async function readPersonalReport(
  userId: string,
  options: GetStatsOptions,
  { includeNewest = false } = {}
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

  // Expense dates remain calendar days, including when the user is traveling.
  const rangeStart = startDate ? new Date(`${startDate}T00:00:00.000Z`) : null;
  const rangeEnd = endDate ? new Date(`${endDate}T23:59:59.999Z`) : null;

  const dateFilter: Record<string, Date> = {};
  if (rangeStart) dateFilter.$gte = rangeStart;
  if (rangeEnd) dateFilter.$lte = rangeEnd;

  const expenses = await personalExpenseRows<LeanStatExpense>(
    userId,
    tripIds,
    {
      amount: 1,
      category: 1,
      date: 1,
      description: 1,
      splits: 1,
      trip: 1,
      tags: 1,
      baseCurrency: 1,
    },
    rangeStart || rangeEnd ? { date: dateFilter } : {}
  );

  const period = expenses.length
    ? previousYearRange(startDate, endDate, localReportDay(Date.now(), options.offsetMinutes))
    : null;
  const previous = period
    ? await personalExpenseRows<Parameters<typeof personalShare>[0]>(
        userId,
        tripIds,
        { amount: 1, date: 1, splits: 1, baseCurrency: 1 },
        {
          date: {
            $gte: new Date(period.startDate),
            $lte: new Date(period.endDate + 'T23:59:59.999Z'),
          },
        }
      )
    : [];
  const shares = expenses.map((e) => personalShare(e, userId));
  const priorShares = previous.map((e) => personalShare(e, userId));
  // Share a single cut-off and bounded rate fetch across both periods.
  const rates = displayCurrency
    ? await readShareRates(
        [...shares, ...priorShares],
        displayCurrency,
        undefined,
        options.offsetMinutes
      )
    : undefined;
  const projection = displayCurrency
    ? await projectShares(shares, displayCurrency, options.offsetMinutes, rates)
    : undefined;
  const prior =
    displayCurrency && priorShares.length
      ? await projectShares(priorShares, displayCurrency, options.offsetMinutes, rates)
      : undefined;
  const report = projection?.report;
  const complete = !report || report.status === 'complete';
  const current = aggregatePersonalStats(
    expenses,
    projection?.amounts ?? shares.map((row) => row.shareAmount),
    selectedTrips
  );
  const priorTotal =
    complete && priorShares.length && (!prior || prior.report.status === 'complete')
      ? moneyTotal(prior?.amounts.map((a) => a ?? 0) ?? priorShares.map((row) => row.shareAmount))
      : null;
  const comparison =
    period && priorTotal !== null && priorTotal > 0
      ? { ...period, totalAmount: priorTotal, estimated: prior?.report.estimated ?? false }
      : null;
  const itemStats = current.items
    .sort(
      (a, b) =>
        (complete ? b.total - a.total : 0) || b.count - a.count || a.itemId.localeCompare(b.itemId)
    )
    .slice(0, 20);
  const insights = complete ? generateStatsInsights({ tripStats: current.tripStats }) : [];
  const effectiveStart = startDate || current.earliest || '';
  const effectiveEnd = endDate || current.latest || '';
  const item = timelineFilters.itemId
    ? current.details.find((row) => row.id === timelineFilters.itemId)
    : undefined;
  const timelineExpenses = current.details.filter(
    (detail) =>
      (!timelineFilters.itemId ||
        (item && detail.category === item.category && detail.description === item.description)) &&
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
  const firstExpensePage =
    includeNewest && expenses.length && !Object.values(timelineFilters).some(Boolean)
      ? newestStatsPage(
          userId,
          selectedTrips,
          ledger,
          {
            startDate,
            endDate,
            displayCurrency,
            ratesAsOf: report?.ratesAsOf,
            offsetMinutes: report?.offsetMinutes,
          },
          { rows: expenses, details: current.details, shares, rates }
        )
      : undefined;
  await verifyPersonalMembership(userId, tripIds);
  return {
    ...(firstExpensePage ? { firstExpensePage } : {}),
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
    spendingDays: complete ? current.spendingDays : null,
    averagePerDay:
      complete && current.spendingDays
        ? roundMoney(current.totalAmount / current.spendingDays)
        : null,
    comparison,
    itemStats,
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
  const page = await readStatsPage(userId, selectedTrips, ledger, options);
  await verifyPersonalMembership(
    userId,
    selectedTrips.map((trip) => trip._id)
  );
  return page;
}
