'use server';

import { ledgerActionFailure, authorizeLedger } from '@/lib/ledger';
import { readPersonalReport, readPersonalReportPage } from '@/lib/personalReport';
import type { z } from 'zod';
import { readTripShareEstimates } from '@/lib/tripShareEstimates';
import {
  utcOffsetMinutes,
  tripEstimateIds,
  type TripShareEstimates,
} from '@travel-budget/contracts';
import { personalStatsSchema, personalStatsPageSchema } from '@/lib/validation';
import { Trip, Expense, ItineraryDay } from '@/models';
import { getTripMembership } from '@/lib/permissions';
import { computeTripStats } from '@/lib/tripStats';
import { accountMismatch } from './accountScope';
import { withLedgerAuth as withAuth } from './withAuth';
import type { ActionResult } from './types';
import type { StatsData, StatsExpensePage, TripStatsData } from '@/types';
import { logger } from '@/lib/logger';
import {
  toTripStatsInputs,
  type TripStatExpenseInput,
  type TripStatsTripInput,
  type TripStatsDayInput,
} from '@/lib/dto';

type GetStatsOptions = z.infer<typeof personalStatsSchema>;
export const getLedgerTripShareEstimates = withAuth(
  async (
    session,
    tripIds: string[],
    offsetMinutes: number = 0
  ): Promise<ActionResult<TripShareEstimates>> => ({
    success: true,
    data: await readTripShareEstimates(
      session.userId,
      tripEstimateIds.parse(tripIds),
      utcOffsetMinutes.parse(offsetMinutes)
    ),
  })
);
export type GetStatsExpensePageOptions = z.infer<typeof personalStatsPageSchema>;

/** All ledgers for display reports. An explicit baseCurrency retains exact single-ledger reporting. */
export const getLedgerStats = withAuth(
  async (
    session,
    options: GetStatsOptions = {},
    expectedAccount?: string
  ): Promise<ActionResult<StatsData>> => {
    const mismatch = accountMismatch(session, expectedAccount);
    if (mismatch) return mismatch;
    const parsed = personalStatsSchema.parse(options);
    try {
      return {
        success: true,
        data: await readPersonalReport(session.userId, parsed, { includeNewest: true }),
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
    options: GetStatsExpensePageOptions = {},
    expectedAccount?: string
  ): Promise<ActionResult<StatsExpensePage>> => {
    const mismatch = accountMismatch(session, expectedAccount);
    if (mismatch) return mismatch;
    const parsed = personalStatsPageSchema.parse(options);
    return { success: true, data: await readPersonalReportPage(session.userId, parsed) };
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
