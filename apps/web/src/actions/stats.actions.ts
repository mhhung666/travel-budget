'use server';

import {
  ledgerActionFailure,
  authorizeLedger,
  baseCurrency,
  ledgerOf,
  validateLedgerChildrenBatch,
} from '@/lib/ledger';

import mongoose, { Types } from 'mongoose';
import type { z } from 'zod';
import { roundMoney, moneyTotal } from '@/lib/money';
import { personalShare, projectShares } from '@/lib/personalSpending';
import { readStatsPage } from '@/lib/readStatsPage';
import { readTripShareEstimates } from '@/lib/tripShareEstimates';
import { tripEstimateIds, type TripShareEstimates } from '@travel-budget/contracts';
import { personalStatsSchema, personalStatsPageSchema } from '@/lib/validation';
import { dbConnect } from '@/lib/mongodb';
import { Trip, Expense, ItineraryDay } from '@/models';
import { getTripMembership } from '@/lib/permissions';
import { computeTripStats } from '@/lib/tripStats';
import { withLedgerAuth as withAuth } from './withAuth';
import type { ActionResult } from './types';
import type {
  StatsData,
  CategoryStat,
  TagStat,
  ExpenseDetail,
  PersonalTripStat,
  StatsExpensePage,
  TripStatsData,
} from '@/types';
import { logger } from '@/lib/logger';
import { generateStatsInsights, STATS_INSIGHT_RULE_VERSION } from '@/lib/statsInsights';
import { aggregateTimeline, resolveTimelineInterval } from '@/lib/histogram';
import {
  toTripStatsInputs,
  type TripStatExpenseInput,
  type TripStatsTripInput,
  type TripStatsDayInput,
} from '@/lib/dto';

type GetStatsOptions = z.infer<typeof personalStatsSchema>;
export const getLedgerTripShareEstimates = withAuth(
  async (session, tripIds: string[]): Promise<ActionResult<TripShareEstimates>> => ({
    success: true,
    data: await readTripShareEstimates(session.userId, tripEstimateIds.parse(tripIds)),
  })
);
export type GetStatsExpensePageOptions = z.infer<typeof personalStatsPageSchema>;

type LeanStatExpense = {
  amount: number;
  _id: { toString(): string };
  category: string | null;
  date: Date;
  description: string;
  splits: { user: { toString(): string }; shareAmount: number }[];
  trip: { _id: { toString(): string }; name: string; startDate?: Date | null } | null;
  baseCurrency?: string;
  tags?: string[] | null;
};

type StatsAggregate = {
  categoryStats: CategoryStat[];
  tripStats: PersonalTripStat[];
  tagStats: TagStat[];
  totalAmount: number;
  totalExpenses: number;
  tripCount: number;
  recentExpenses: ExpenseDetail[];
};

async function personalScope(userId: string, options: GetStatsOptions) {
  await dbConnect();
  // Always resolve current memberships again, even on continuation pages.
  const userTrips = await Trip.find({ 'members.user': userId })
    .select('_id name baseCurrency members')
    .lean<
      {
        _id: Types.ObjectId;
        name: string;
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
  amounts: (number | null)[]
): StatsAggregate {
  const categoryMap = new Map<string, { total: number; count: number; details: ExpenseDetail[] }>();
  const tripMap = new Map<
    string,
    {
      tripName: string;
      tripStartDate: string | null;
      total: number;
      count: number;
      details: ExpenseDetail[];
    }
  >();
  const tagMap = new Map<string, { total: number; count: number; details: ExpenseDetail[] }>();
  const allDetails: ExpenseDetail[] = [];

  for (const [index, expense] of expenses.entries()) {
    // Missing quotes contribute to counts only.
    const share = amounts[index];
    const category = expense.category || 'other';
    const tripId = expense.trip?._id.toString() || '';
    const detail: ExpenseDetail = {
      ledger: ledgerOf(expense),
      id: expense._id.toString(),
      date: expense.date instanceof Date ? expense.date.toISOString().slice(0, 10) : expense.date,
      description: expense.description || '',
      amount: share ?? 0,
      tripName: expense.trip?.name || '',
      tripId,
      category,
      tags: expense.tags ?? [],
    };
    allDetails.push(detail);

    const categoryValue = categoryMap.get(category) || { total: 0, count: 0, details: [] };
    if (share !== null) categoryValue.total = moneyTotal([categoryValue.total, share]);
    categoryValue.count++;
    categoryValue.details.push(detail);
    categoryMap.set(category, categoryValue);
    if (tripId) {
      const tripValue = tripMap.get(tripId) || {
        tripName: expense.trip?.name || '',
        tripStartDate: expense.trip?.startDate?.toISOString().slice(0, 10) ?? null,
        total: 0,
        count: 0,
        details: [],
      };
      if (share !== null) tripValue.total = moneyTotal([tripValue.total, share]);
      tripValue.count++;
      tripValue.details.push(detail);
      tripMap.set(tripId, tripValue);
    }

    for (const tag of expense.tags ?? []) {
      const tagValue = tagMap.get(tag) || { total: 0, count: 0, details: [] };
      if (share !== null) tagValue.total = moneyTotal([tagValue.total, share]);
      tagValue.count++;
      tagValue.details.push(detail);
      tagMap.set(tag, tagValue);
    }
  }

  const sortDetails = (details: ExpenseDetail[]) =>
    details.sort((a, b) => b.date.localeCompare(a.date));
  const categoryStats: CategoryStat[] = Array.from(categoryMap, ([category, value]) => ({
    category,
    total: roundMoney(value.total),
    count: value.count,
    details: sortDetails(value.details),
  })).sort((a, b) => b.total - a.total);
  const tripStats: PersonalTripStat[] = Array.from(tripMap, ([tripId, value]) => ({
    tripId,
    tripName: value.tripName,
    tripStartDate: value.tripStartDate,
    total: roundMoney(value.total),
    count: value.count,
    details: sortDetails(value.details),
  })).sort((a, b) => b.total - a.total);
  const tagStats: TagStat[] = Array.from(tagMap, ([tag, value]) => ({
    tag,
    total: roundMoney(value.total),
    count: value.count,
    details: sortDetails(value.details),
  })).sort((a, b) => b.total - a.total);

  return {
    categoryStats,
    tripStats,
    tagStats,
    totalAmount: moneyTotal(categoryStats.map((c) => c.total)),
    totalExpenses: expenses.length,
    tripCount: tripStats.length,
    recentExpenses: sortDetails(allDetails),
  };
}

/** All ledgers for display reports. An explicit baseCurrency retains exact single-ledger reporting. */
export const getLedgerStats = withAuth(
  async (session, options: GetStatsOptions = {}): Promise<ActionResult<StatsData>> => {
    const {
      startDate,
      endDate,
      displayCurrency,
      timelineInterval = 'day',
      timelineFilters = {},
    } = personalStatsSchema.parse(options);
    try {
      const { ledger, currencies, selectedTrips } = await personalScope(session.userId, options);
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
        'splits.user': session.userId,
        ...(rangeStart || rangeEnd ? { date: dateFilter } : {}),
      })
        .select('amount category date description splits trip tags baseCurrency')
        .populate('trip', 'name startDate')
        .lean<LeanStatExpense[]>();

      const shares = expenses.map((e) => personalShare(e, session.userId));
      const projection = displayCurrency ? await projectShares(shares, displayCurrency) : undefined;
      const report = projection?.report;
      const complete = !report || report.status === 'complete';
      const current = aggregatePersonalStats(
        expenses,
        projection?.amounts ?? shares.map((row) => row.shareAmount)
      );
      const insights = complete ? generateStatsInsights({ tripStats: current.tripStats }) : [];
      const effectiveStart = startDate || current.recentExpenses.at(-1)?.date || '';
      const effectiveEnd = endDate || current.recentExpenses.at(0)?.date || '';
      const timelineExpenses = current.recentExpenses.filter(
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
        success: true,
        data: {
          ledger,
          report,
          currencies,
          categoryStats: current.categoryStats.map(({ details: _details, ...stat }) => ({
            ...stat,
            ledger,
          })),
          tripStats: current.tripStats.map(({ details: _details, ...stat }) => ({
            ...stat,
            ledger,
          })),
          tagStats: current.tagStats.map(({ details: _details, ...stat }) => ({ ...stat, ledger })),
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
        },
      };
    } catch (error) {
      const failure = ledgerActionFailure(error);
      if (failure) return failure;
      logger.error('Get stats error', error);
      return { success: false, error: 'INTERNAL_ERROR', code: 'INTERNAL_ERROR' };
    }
  }
);

/** Never attach an unbounded expense list to the overview. */
export const getLedgerStatsExpensePage = withAuth(
  async (
    session,
    options: GetStatsExpensePageOptions = {}
  ): Promise<ActionResult<StatsExpensePage>> => {
    const parsed = personalStatsPageSchema.parse(options);
    const { selectedTrips, ledger } = await personalScope(session.userId, parsed);
    return {
      success: true,
      data: await readStatsPage(session.userId, selectedTrips, ledger, parsed),
    };
  }
);

/**
 * Group (whole-trip) statistics — unlike getStats this is per-trip and NOT
 * filtered by splits.user: amounts are the full expense, plus a payer/share
 * ranking and average-per-person-per-day. Heavy lifting is the pure
 * computeTripStats; this only authorizes + loads (one trip + its expenses).
 */
export const getLedgerTripStats = withAuth(
  async (session, tripIdOrCode: string): Promise<ActionResult<TripStatsData>> => {
    try {
      const membership = await getTripMembership(session.userId, tripIdOrCode);
      if (!membership) {
        return { success: false, error: 'NOT_FOUND', code: 'NOT_FOUND' };
      }

      authorizeLedger(membership);
      const { tripId } = membership;

      const [trip, expenses, days] = await Promise.all([
        Trip.findById(tripId)
          .populate('members.user', 'displayName')
          .select('members startDate endDate')
          .lean<TripStatsTripInput>(),
        Expense.find({ trip: tripId })
          .select('category date description amount payer splits itineraryDays tags')
          .populate('payer', 'displayName')
          .lean<TripStatExpenseInput[]>(),
        ItineraryDay.find({ trip: tripId })
          .select('dayNumber title')
          .sort({ dayNumber: 1 })
          .lean<TripStatsDayInput[]>(),
      ]);

      const {
        members,
        expenses: mapped,
        range,
        days: mappedDays,
      } = toTripStatsInputs(trip, expenses, days);
      return {
        success: true,
        data: {
          ...computeTripStats(mapped, members, range, mappedDays),
          ledger: authorizeLedger(membership),
        },
      };
    } catch (error) {
      const failure = ledgerActionFailure(error);
      if (failure) return failure;
      logger.error('Get trip stats error', error);
      return { success: false, error: 'INTERNAL_ERROR', code: 'INTERNAL_ERROR' };
    }
  }
);
