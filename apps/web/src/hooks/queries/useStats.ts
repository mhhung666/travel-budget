'use client';

import { useExpectedAccount } from '@/components/providers/PrivateScope';
import { queryAccessChanged, unwrapActionResult } from '@/lib/actionQuery';

import { replaceEqualDeep, useQuery, type InfiniteData } from '@tanstack/react-query';
import { getStats } from '@/actions';
import { statsExpensePagesKey } from './useStatsExpensePages';
import type { StatsData, StatsExpensePage } from '@/types';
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
    queryFn: async ({ client, signal, queryKey }): Promise<StatsData> => {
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
      const { firstExpensePage, ...overview } = unwrapActionResult(result);
      // Only the unfiltered newest page is included. Seed the exact infinite
      // query before revealing the summary, never a new account, sort or range.
      if (firstExpensePage && !signal.aborted) {
        const key = statsExpensePagesKey({
          baseCurrency: filters.baseCurrency,
          displayCurrency: filters.displayCurrency,
          startDate,
          endDate,
          ratesAsOf: overview.report?.ratesAsOf,
          offsetMinutes: overview.report?.offsetMinutes,
          sort: 'dateDesc',
        });
        const state = client.getQueryState<InfiniteData<StatsExpensePage>>(key);
        // An edit can leave the last row (and cursor) unchanged. Preserve a
        // loaded continuation only when the head and known totals still agree.
        const previous = client.getQueryData<StatsData>(queryKey);
        const pages = state?.data?.pages;
        const keepPages =
          pages &&
          pages.length > 1 &&
          state.status === 'success' &&
          !state.isInvalidated &&
          (!previous ||
            (previous.totalExpenses === overview.totalExpenses &&
              previous.totalAmount === overview.totalAmount)) &&
          replaceEqualDeep(pages[0], firstExpensePage) === pages[0];
        if (state?.fetchStatus !== 'fetching' && !keepPages) {
          client.setQueryData<InfiniteData<StatsExpensePage>>(key, {
            pages: [firstExpensePage],
            pageParams: [undefined],
          });
        }
      }
      return overview;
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
