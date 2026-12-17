import { parseOffsetParameter, spendingQuery, spendingPageQuery } from '@travel-budget/contracts';
import { ApiError } from './http';
import { readCurrencyPreference } from '../accountProfile';
import { readPersonalReport, readPersonalReportPage } from '../personalReport';
import { suggestInterval } from '../histogram';

function parameters(request: Request) {
  const search = new URL(request.url).searchParams;
  const raw = Object.fromEntries(search);
  if (Object.keys(raw).length !== search.size) throw new ApiError(400, 'VALIDATION_ERROR');
  const offsetMinutes = parseOffsetParameter(search.get('offsetMinutes'));
  if (offsetMinutes === undefined) throw new ApiError(400, 'VALIDATION_ERROR');
  return { ...raw, offsetMinutes };
}

/** Explicit allow-list. Never expose the roster, payers, tags, other splits or settlement data. */
export async function memberSpending(actor: string, request: Request) {
  const parsed = spendingQuery.safeParse(parameters(request));
  if (!parsed.success) throw new ApiError(400, 'VALIDATION_ERROR');
  const { interval, startDate, endDate, offsetMinutes = 0 } = parsed.data;
  const { preferredCurrency: displayCurrency } = await readCurrencyPreference(actor);
  const result = await readPersonalReport(actor, {
    startDate,
    endDate,
    displayCurrency,
    offsetMinutes,
    timelineInterval:
      interval ?? (startDate && endDate ? suggestInterval(startDate, endDate) : 'month'),
  });
  const { report, timeline, categoryStats, tripStats } = result;
  if (!report) throw new ApiError(503, 'LEDGER_DATA_INVALID');
  const complete = report.status === 'complete';
  const trips = complete ? tripStats : [...tripStats].sort((a, b) => b.count - a.count);
  return {
    displayCurrency,
    offsetMinutes,
    ratesAsOf: report.ratesAsOf,
    status: report.status,
    estimated: report.estimated,
    includedCount: report.includedCount,
    totalExpenses: result.totalExpenses,
    totalAmount: result.totalAmount,
    tripCount: result.tripCount,
    spendingDays: result.spendingDays,
    averagePerTrip: result.averagePerTrip,
    averagePerDay: result.averagePerDay,
    comparison: result.comparison,
    categories: categoryStats.map(({ category, total, count }) => ({ category, total, count })),
    trips: trips
      .slice(0, 20)
      .map(({ tripId, tripName, total, count }) => ({ tripId, tripName, total, count })),
    items: result.itemStats,
    interval: timeline.interval,
    periods: timeline.dataPoints.slice(-366),
    periodsTruncated: timeline.dataPoints.length > 366,
  };
}

export async function memberSpendingPage(actor: string, request: Request) {
  const raw = parameters(request);
  const cutoff = new URL(request.url).searchParams.get('ratesAsOf');
  if (!cutoff || !/^\d{1,16}$/.test(cutoff) || Number(cutoff) > Date.now())
    throw new ApiError(400, 'VALIDATION_ERROR');
  const parsed = spendingPageQuery.safeParse({ ...raw, ratesAsOf: Number(cutoff) });
  if (!parsed.success) throw new ApiError(400, 'VALIDATION_ERROR');
  const { startDate, endDate, displayCurrency, offsetMinutes, ratesAsOf, cursor, ...filters } =
    parsed.data;
  const { preferredCurrency } = await readCurrencyPreference(actor);
  if (displayCurrency !== preferredCurrency) throw new ApiError(409, 'PREFERENCE_CHANGED');
  const page = await readPersonalReportPage(actor, {
    startDate,
    endDate,
    displayCurrency,
    offsetMinutes,
    ratesAsOf,
    cursor,
    filters,
  });
  return {
    displayCurrency,
    nextCursor: page.nextCursor,
    items: page.items.map(
      ({ id, tripId, tripName, category, date, description, ledger, amount, conversion }) => ({
        id,
        tripId,
        tripName,
        category,
        date,
        description,
        ledger,
        amount,
        displayAmount: conversion?.displayAmount,
        quoteDate: conversion?.quoteDate,
        ...(conversion?.unavailableReason
          ? { unavailableReason: conversion.unavailableReason }
          : {}),
      })
    ),
  };
}
