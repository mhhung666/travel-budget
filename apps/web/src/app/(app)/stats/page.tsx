'use client';

import { queryAccessChanged } from '@/lib/actionQuery';
import { ClientQueryBoundary } from '@/components/common/ClientQueryBoundary';
import { QueryStatus } from '@/components/common/QueryStatus';
import { useStatsReady } from '@/components/stats/StatsStartup';
import { StatsDashboardSkeleton } from '@/components/skeletons';
import { useEffect, useRef, useState } from 'react';
import { StatsDashboard, type StatsDashboardViewState } from '@/components/stats';
import { useCurrentUser, useStats, useStatsExpensePages } from '@/hooks/queries';
import type { StatsExpenseSort } from '@/types';
import { usePageLoading } from '@/hooks/usePageLoading';
import { useLocalDay } from '@/hooks/useLocalDay';
import { readStatsPeriod, statsDateRange, type StatsPeriod } from '@/lib/statsPeriod';
import { parseStatsViewState, writeStatsViewState } from '@/lib/statsViewState';

// 登入守衛與 user 注入由 (app)/layout.tsx 的 App Shell 處理。
export default function StatsPage() {
  return (
    <ClientQueryBoundary fallback={<StatsDashboardSkeleton />}>
      <StatsContent />
    </ClientQueryBoundary>
  );
}

function StatsContent() {
  const userQuery = useCurrentUser(true, { refreshPreference: true });
  const userDenied = queryAccessChanged(userQuery);
  // Read the incoming URL before subscribing to a report. Never request a
  // provisional currency or date range while restoring a bookmark.
  const [initialParams] = useState(() => new URLSearchParams(window.location.search));
  const [baseCurrency, setBaseCurrency] = useState(() => {
    const unit = initialParams.get('currency');
    return unit && /^[A-Z]{3}$/.test(unit) ? unit : undefined;
  });
  const displayCurrency = baseCurrency ? undefined : userQuery.data?.preferred_currency;

  const { day, offsetMinutes } = useLocalDay();
  const [period, setPeriod] = useState<StatsPeriod>(() => readStatsPeriod(initialParams));
  const [viewState, setViewState] = useState<StatsDashboardViewState>(() =>
    parseStatsViewState(initialParams)
  );
  const [expenseSort, setExpenseSort] = useState<StatsExpenseSort>('dateDesc');
  const initialUrl = useRef<{ query: string; search: string } | null>(null);
  const { startDate, endDate } = statsDateRange(period, day);
  const setStartDate = (value: string) =>
    setPeriod({
      startDate: value,
      endDate: endDate && value > endDate ? value : endDate,
    });
  const setEndDate = (value: string) =>
    setPeriod({
      startDate: value && startDate > value ? value : startDate,
      endDate: value,
    });

  useEffect(() => {
    const params = new URLSearchParams();
    if (baseCurrency) params.set('currency', baseCurrency);
    if (typeof period === 'string') {
      params.set('preset', period);
    } else if (!startDate && !endDate) {
      params.set('preset', 'all');
    } else {
      params.set('start', startDate);
      params.set('end', endDate);
    }
    writeStatsViewState(params, viewState);
    const query = params.toString();
    // The service worker cached the incoming document URL. Inserting default filters on
    // hydration (e.g. interval=day) makes an offline reload miss that exact document.
    initialUrl.current ??= { query, search: window.location.search };
    const search = query === initialUrl.current.query ? initialUrl.current.search : `?${query}`;
    if (search !== window.location.search)
      window.history.replaceState(
        null,
        '',
        window.location.pathname + search + window.location.hash
      );
  }, [period, startDate, endDate, viewState, baseCurrency]);

  const canRead = !userDenied && Boolean(userQuery.data && (baseCurrency || displayCurrency));
  const statsQuery = useStats(
    {
      offsetMinutes,
      baseCurrency,
      displayCurrency,
      startDate,
      endDate,
      timelineInterval: viewState.interval,
      timelineFilters: {
        tripId: viewState.detailFilters.tripId,
        category: viewState.detailFilters.category,
        tag: viewState.detailFilters.tag,
        expenseId: viewState.detailFilters.expenseId,
        itemId: viewState.detailFilters.itemId,
      },
    },
    canRead
  );
  const statsDenied = queryAccessChanged(statsQuery);
  const {
    data: stats = null,
    isFetching: loading,
    isPaused,
    isError,
    error: statsError,
    refetch,
  } = statsQuery;

  const error = isError
    ? statsError instanceof Error
      ? statsError.message
      : String(statsError)
    : '';
  const partial = stats?.report && stats.report.status !== 'complete';
  const activeSort =
    partial && (expenseSort === 'amountAsc' || expenseSort === 'amountDesc')
      ? 'dateDesc'
      : expenseSort;
  const expensePages = useStatsExpensePages(
    {
      baseCurrency,
      displayCurrency,
      ratesAsOf: stats?.report?.ratesAsOf,
      offsetMinutes: stats?.report?.offsetMinutes,
      startDate,
      endDate,
      sort: activeSort,
      filters: viewState.detailFilters,
    },
    // A refresh can change ratesAsOf. Keep cached details visible but
    // don't queue another page at the previous report's cutoff.
    canRead && !statsDenied && !loading && Boolean(stats?.totalExpenses)
  );
  const expenseDetails = expensePages.data?.pages.flatMap((page) => page.items) ?? [];

  const handleYearSelect = (year: number) => {
    setPeriod({ startDate: `${year}-01-01`, endDate: `${year}-12-31` });
  };

  const loadingUser = usePageLoading(userQuery);
  useStatsReady(!loadingUser && !(loading && !stats) && !expensePages.isLoading);
  if (loadingUser || (userDenied && userQuery.isFetching)) return <StatsDashboardSkeleton />;
  if (!userQuery.data || userDenied)
    return <QueryStatus query={userDenied ? { ...userQuery, data: undefined } : userQuery} />;
  const detailsDenied = queryAccessChanged(expensePages);
  if (statsDenied || detailsDenied) {
    if (loading || expensePages.isFetching) return <StatsDashboardSkeleton />;
    return (
      <QueryStatus
        query={{
          data: undefined,
          isError: true,
          isPaused: isPaused || expensePages.isPaused,
          refetch: () => {
            void refetch();
            if (!statsDenied && detailsDenied) void expensePages.refetch();
          },
        }}
      />
    );
  }
  return (
    <StatsDashboard
      stats={stats}
      baseCurrency={baseCurrency}
      onLedgerChange={(value) => {
        setBaseCurrency(value);
        setViewState((state) => ({ ...state, detailFilters: {} }));
      }}
      loading={loading}
      refreshingCached={
        statsQuery.isRefetching && !statsQuery.isPlaceholderData && !partial && !isError
      }
      paused={isPaused}
      error={error}
      onRetry={() => {
        void refetch();
      }}
      startDate={startDate}
      endDate={endDate}
      onStartDateChange={setStartDate}
      onEndDateChange={setEndDate}
      onYearSelect={handleYearSelect}
      preset={typeof period === 'string' ? period : !startDate && !endDate ? 'all' : null}
      onPresetChange={setPeriod}
      viewState={viewState}
      onViewStateChange={setViewState}
      expenseDetails={expenseDetails}
      expenseSort={activeSort}
      onExpenseSortChange={setExpenseSort}
      expenseDetailsLoading={
        expensePages.isLoading || (loading && !expensePages.data && Boolean(stats?.totalExpenses))
      }
      expenseDetailsPaused={expensePages.isPaused}
      expenseDetailsFetchingNextPage={expensePages.isFetchingNextPage}
      expenseDetailsHasNextPage={expensePages.hasNextPage}
      expenseDetailsError={expensePages.isError}
      onLoadMoreExpenseDetails={() => {
        void expensePages.fetchNextPage();
      }}
      onRetryExpenseDetails={() => {
        void expensePages.refetch();
      }}
    />
  );
}
