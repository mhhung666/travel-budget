'use server';

import { z } from 'zod';
import { currencyCodeSchema } from '@/lib/validation';
import { personalShare, projectShares } from '@/lib/personalSpending';

import mongoose, { Types } from 'mongoose';
import { baseCurrency, ledgerActionFailure, validateLedgerChildrenBatch } from '@/lib/ledger';
import { utcOffsetMinutes, type Ledger } from '@travel-budget/contracts';
import { dbConnect } from '@/lib/mongodb';
import { Trip, ItineraryDay, FlightRecord, StayRecord } from '@/models';
import {
  personalExpenseRows,
  personalMembership,
  verifyPersonalMembership,
} from '@/lib/personalExpenseRead';
import { withLedgerAuth as withAuth } from './withAuth';
import type { ActionResult } from './types';
import type { YearInReviewData, Location, PersonalReport } from '@/types';
import {
  computeYearInReview,
  availableReviewYears,
  type YearInReviewTrip,
  type YearInReviewPlace,
  type YearInReviewExpense,
  type YearInReviewFlight,
  type YearInReviewStay,
} from '@/lib/yearInReview';
import { logger } from '@/lib/logger';
import { airportPoint } from '@/lib/airports';

/** 年度回顧 action 的回傳：選定年份的數字 + 可切換的年份清單。 */
export interface YearInReviewResult {
  review: YearInReviewData;
  /** 有資料可回顧的年份（新到舊）；空＝此使用者尚無旅行/支出。 */
  availableYears: number[];
  report?: PersonalReport;
  monetaryGroups?: { ledger: Ledger; review: YearInReviewData }[];
}

type LeanMember = {
  budget?: object | null;
  user?: { _id: Types.ObjectId; isVirtual?: boolean } | null;
};
type LeanTrip = {
  _id: Types.ObjectId;
  baseCurrency?: string;
  startDate?: Date | null;
  endDate?: Date | null;
  destinationLocation?: Location | null;
  members: LeanMember[];
};
type LeanExpense = {
  amount: number;
  baseCurrency?: string;
  date: Date;
  category: string | null;
  splits: { user: Types.ObjectId; shareAmount: number }[];
};
type LeanDay = { trip: Types.ObjectId; location?: Location | null };

const toYmd = (d: Date | null | undefined): string | null =>
  d ? new Date(d).toISOString().slice(0, 10) : null;

const toPoint = (loc: Location | null | undefined) =>
  loc && typeof loc.lat === 'number' && typeof loc.lon === 'number'
    ? { lat: loc.lat, lon: loc.lon, countryCode: loc.country_code }
    : null;

/**
 * 年度旅行回顧（Travel Wrapped）。個人跨旅程視角（比照 getStats，不走 getTripMembership）。
 *
 * 撈使用者所有旅程（地理）+ 自己有分攤的支出（花費）+ 行程日地點（城市），交給純函式
 * [computeYearInReview] 彙整。`year` 省略/ null 時取最近一個有資料的年份。
 * 金額（總花費/分類）只在此登入 action 回傳；公開分享走另一支去識別化路由。
 */
export const getLedgerYearInReview = withAuth(
  async (
    session,
    year?: number | null,
    displayCurrency?: string,
    offsetMinutes: number = 0
  ): Promise<ActionResult<YearInReviewResult>> => {
    z.number().int().min(1).max(9999).nullish().parse(year);
    currencyCodeSchema.optional().parse(displayCurrency);
    utcOffsetMinutes.parse(offsetMinutes);
    try {
      await dbConnect();

      const trips = await Trip.find(personalMembership(session.userId))
        .select('startDate endDate destinationLocation members baseCurrency')
        .populate('members.user', 'isVirtual')
        .lean<LeanTrip[]>();

      // Apply the same ledger integrity boundary as stats, including all roster budgets.
      await validateLedgerChildrenBatch(mongoose.connection.db!, trips);
      const tripIds = trips.map((t) => t._id);
      const hasTrips = tripIds.length > 0;

      type LeanFlightRec = {
        airline: string;
        date: Date;
        fromAirport?: string | null;
        toAirport?: string | null;
      };
      type LeanStayRec = { brand?: string | null; checkIn: Date };
      const [expenses, days, flightRecs, stayRecs] = await Promise.all([
        hasTrips
          ? personalExpenseRows<LeanExpense>(session.userId, tripIds, {
              amount: 1,
              date: 1,
              category: 1,
              splits: 1,
              baseCurrency: 1,
            })
          : Promise.resolve<LeanExpense[]>([]),
        hasTrips
          ? ItineraryDay.find({ trip: { $in: tripIds } })
              .select('trip location')
              .lean<LeanDay[]>()
          : Promise.resolve<LeanDay[]>([]),
        // 旅行成就（user-level，不限這些 trips、無旅程也可能有回填）：全歷史撈——
        // 「新解鎖」要看首次出現年份，availableYears 也要納入回填年份（P3）
        FlightRecord.find({ user: session.userId })
          .select('airline date fromAirport toAirport')
          .lean<LeanFlightRec[]>(),
        StayRecord.find({ user: session.userId }).select('brand checkIn').lean<LeanStayRec[]>(),
      ]);

      if (trips.length === 0 && flightRecs.length === 0 && stayRecs.length === 0) {
        return {
          success: true,
          data: { review: emptyReview(year ?? new Date().getFullYear()), availableYears: [] },
        };
      }

      // 投影成純函式輸入。
      const reviewTrips: YearInReviewTrip[] = trips.map((t) => ({
        id: t._id.toString(),
        startDate: toYmd(t.startDate),
        endDate: toYmd(t.endDate),
        destination: toPoint(t.destinationLocation),
        memberIds: t.members
          .filter((m) => m.user && !m.user.isVirtual)
          .map((m) => m.user!._id.toString()),
      }));

      const reviewExpenses = expenses.map((expense) => ({
        ...personalShare(expense, session.userId),
        category: expense.category ?? null,
      }));

      const reviewPlaces: YearInReviewPlace[] = [];
      for (const d of days) {
        const p = toPoint(d.location);
        if (p) reviewPlaces.push({ tripId: d.trip.toString(), ...p });
      }

      const reviewFlights: YearInReviewFlight[] = flightRecs.map((f) => ({
        airline: f.airline,
        date: toYmd(f.date) ?? '',
        from: airportPoint(f.fromAirport),
        to: airportPoint(f.toAirport),
      }));
      const reviewStays: YearInReviewStay[] = stayRecs.map((s) => ({
        brand: s.brand ?? null,
        checkIn: toYmd(s.checkIn) ?? '',
      }));

      // 年份切換納入成就紀錄年份（回填可早於任何旅程；該年其餘數字為零、成就區塊有值）
      const availableYears = availableReviewYears(reviewTrips, reviewExpenses, [
        ...reviewFlights.map((f) => f.date),
        ...reviewStays.map((s) => s.checkIn),
      ]);
      const targetYear = year ?? availableYears[0] ?? new Date().getFullYear();
      const yearExpenses = reviewExpenses.filter(
        (row) => row.date.slice(0, 4) === String(targetYear)
      );
      const compute = (rows: YearInReviewExpense[]) =>
        computeYearInReview(
          {
            trips: reviewTrips,
            itinerary: reviewPlaces,
            expenses: rows,
            flights: reviewFlights,
            stays: reviewStays,
            selfUserId: session.userId,
          },
          targetYear
        );

      if (displayCurrency) {
        const { amounts, report } = await projectShares(
          yearExpenses,
          displayCurrency,
          offsetMinutes
        );
        const review = compute(
          yearExpenses.flatMap((expense, i) => {
            const shareAmount = amounts[i];
            return shareAmount === null ? [] : [{ ...expense, shareAmount }];
          })
        );
        if (report.status !== 'complete') {
          // An incomplete year has an included subtotal, but no reliable ranking.
          review.expenseCount = report.totalCount;
          review.topCategory = null;
          review.categoryBreakdown = [];
          review.busiestMonth = null;
        }
        await verifyPersonalMembership(session.userId, tripIds);
        return { success: true, data: { review, report, availableYears } };
      }

      // Keep the exact per-ledger response for clients that do not request a display unit.
      const monetaryGroups = Array.from(new Set(['TWD', ...trips.map(baseCurrency)]))
        .sort()
        .map((currency) => ({
          ledger: { baseCurrency: currency, moneyScale: 2 as const },
          review: compute(yearExpenses.filter((row) => row.currency === currency)),
        }));
      const review = monetaryGroups.find((g) => g.ledger.baseCurrency === 'TWD')!.review;
      await verifyPersonalMembership(session.userId, tripIds);
      return { success: true, data: { review, availableYears, monetaryGroups } };
    } catch (error) {
      const failure = ledgerActionFailure(error);
      if (failure) return failure;
      logger.error('Get year in review error', error);
      return { success: false, error: 'INTERNAL_ERROR', code: 'INTERNAL_ERROR' };
    }
  }
);

/** 完全無資料時的零值回顧（避免前端特例）。 */
function emptyReview(year: number): YearInReviewData {
  return {
    year,
    tripCount: 0,
    countryCount: 0,
    cityCount: 0,
    distanceKm: 0,
    longestTripDays: 0,
    companionCount: 0,
    totalSpend: 0,
    expenseCount: 0,
    topCategory: null,
    categoryBreakdown: [],
    monthlySpend: new Array<number>(12).fill(0),
    busiestMonth: null,
  };
}
