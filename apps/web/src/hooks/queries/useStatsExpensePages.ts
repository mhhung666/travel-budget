'use client';

import { useExpectedAccount } from '@/components/providers/PrivateScope';
import { unwrapActionResult } from '@/lib/actionQuery';

import { useInfiniteQuery } from '@tanstack/react-query';
import { getStatsExpensePage } from '@/actions';
import type { StatsExpenseFilters, StatsExpensePage, StatsExpenseSort } from '@/types';

interface StatsExpensePageFilters {
  baseCurrency?: string;
  displayCurrency?: string;
  ratesAsOf?: number;
  offsetMinutes?: number;
  startDate?: string;
  endDate?: string;
  filters?: StatsExpenseFilters;
  sort: StatsExpenseSort;
}

export function statsExpensePagesKey(options: StatsExpensePageFilters) {
  const { startDate, endDate, filters = {}, sort } = options;
  const { tripId, category, tag, expenseId, itemId, periodStart, periodEnd } = filters;

  return [
    'stats',
    options.displayCurrency ?? null,
    options.baseCurrency ?? null,
    'expense-pages',
    options.ratesAsOf ?? null,
    options.offsetMinutes ?? 0,
    startDate ?? null,
    endDate ?? null,
    sort,
    tripId ?? null,
    category ?? null,
    tag ?? null,
    expenseId ?? null,
    itemId ?? null,
    periodStart ?? null,
    periodEnd ?? null,
  ] as const;
}

export function useStatsExpensePages(options: StatsExpensePageFilters, enabled = true) {
  const expectedAccount = useExpectedAccount();
  const { startDate, endDate, filters = {}, sort } = options;
  const { tripId, category, tag, expenseId, itemId, periodStart, periodEnd } = filters;

  return useInfiniteQuery({
    queryKey: statsExpensePagesKey(options),
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }): Promise<StatsExpensePage> => {
      const result = await getStatsExpensePage(
        {
          baseCurrency: options.baseCurrency,
          displayCurrency: options.displayCurrency,
          ratesAsOf: options.ratesAsOf,
          offsetMinutes: options.offsetMinutes,
          startDate: startDate || undefined,
          endDate: endDate || undefined,
          sort,
          cursor: pageParam,
          filters: { tripId, category, tag, expenseId, itemId, periodStart, periodEnd },
        },
        expectedAccount
      );
      return unwrapActionResult(result);
    },
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled,
  });
}
