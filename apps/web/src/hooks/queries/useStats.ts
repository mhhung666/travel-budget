'use client';

import { useExpectedAccount } from '@/components/providers/PrivateScope';
import { queryAccessChanged, unwrapActionResult } from '@/lib/actionQuery';

import { useQuery } from '@tanstack/react-query';
import { getStats } from '@/actions';
import type { StatsData } from '@/types';
import { statsKey, type StatsFilters } from './keys';

/**
 * Authenticated, cross-trip statistics for the current user, optionally
 * filtered by date range. Not trip-scoped, so it lives outside tripKeys; the
 * date range is part of the key so each range is cached independently.
 *
 * Pass `enabled: false` until the user is known to avoid a guaranteed
 * UNAUTHORIZED fetch before auth resolves.
 */
export function useStats(filters: StatsFilters, enabled = true) {
  const expectedAccount = useExpectedAccount();
  const { startDate, endDate, timelineInterval = 'day', timelineFilters = {} } = filters;
  const { offsetMinutes } = filters;
  const { tripId, category, tag, expenseId, itemId } = timelineFilters;
  return useQuery({
    queryKey: statsKey(filters),
    queryFn: async (): Promise<StatsData> => {
      const result = await getStats(
        {
          offsetMinutes,
          baseCurrency: filters.baseCurrency,
          displayCurrency: filters.displayCurrency,
          startDate: startDate || undefined,
          endDate: endDate || undefined,
          timelineInterval,
          timelineFilters: { tripId, category, tag, expenseId, itemId },
        },
        expectedAccount
      );
      return unwrapActionResult(result);
    },
    // Never show old figures for another unit or another date range.
    placeholderData: (previous, query) =>
      !queryAccessChanged({
        error: query?.state.error,
        failureReason: query?.state.fetchFailureReason,
      }) &&
      query?.queryKey[1] === (filters.displayCurrency ?? null) &&
      query.queryKey[2] === (filters.baseCurrency ?? null) &&
      query.queryKey[3] === (startDate ?? null) &&
      query.queryKey[4] === (endDate ?? null) &&
      query.queryKey.at(-1) === offsetMinutes
        ? previous
        : undefined,
    enabled,
  });
}
