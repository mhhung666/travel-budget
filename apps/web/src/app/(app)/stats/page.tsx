'use client';

import { reportAccessChanged } from '@/lib/actionQuery';
import { QueryStatus } from '@/components/common/QueryStatus';
import { StatsDashboardSkeleton } from '@/components/skeletons';
import { useEffect, useRef, useState } from 'react';
import { StatsDashboard, type StatsDashboardViewState } from '@/components/stats';
import { useCurrentUser, useStats, useStatsExpensePages } from '@/hooks/queries';
import type { StatsExpenseSort } from '@/types';
import { usePageLoading } from '@/hooks/usePageLoading';
import { useLocalDay } from '@/hooks/useLocalDay';
import { readStatsPeriod, statsDateRange, type StatsPeriod } from '@/lib/statsPeriod';
import {
  DEFAULT_STATS_VIEW_STATE,
  parseStatsViewState,
  writeStatsViewState,
} from '@/lib/statsViewState';

// 登入守衛與 user 注入由 (app)/layout.tsx 的 App Shell 處理。
export default function StatsPage() {
  const userQuery = useCurrentUser(true, { refreshPreference: true });
  // An explicit legacy URL is a ledger filter, not a saved display preference.
  const [baseCurrency, setBaseCurrency] = useState<string>();
  const displayCurrency = baseCurrency ? undefined : userQuery.data?.preferred_currency;

  const { day, offsetMinutes } = useLocalDay();
  const [period, setPeriod] = useState<StatsPeriod>('month');
  const [viewState, setViewState] = useState<StatsDashboardViewState>(DEFAULT_STATS_VIEW_STATE);
  const [expenseSort, setExpenseSort] = useState<StatsExpenseSort>('dateDesc');
  const [hydrated, setHydrated] = useState(false);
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
    const params = new URLSearchParams(window.location.search);
    const unit = params.get('currency');
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Restore the external URL filter once.
    if (unit && /^[A-Z]{3}$/.test(unit)) setBaseCurrency(unit);
    // URL 是首次載入的外部狀態來源，hydration 完成前不回寫網址。
    setViewState(parseStatsViewState(params));
    setPeriod(readStatsPeriod(params));
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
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
  }, [period, startDate, endDate, viewState, hydrated, baseCurrency]);

  const {
    data: stats = null,
    isFetching: loading,
    isPaused,
    isError,
    error: statsError,
    refetch,
  } = useStats(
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
    hydrated && Boolean(userQuery.data && (baseCurrency || displayCurrency))
  );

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
    Boolean(stats?.totalExpenses)
  );
  const expenseDetails = expensePages.data?.pages.flatMap((page) => page.items) ?? [];

  const handleYearSelect = (year: number) => {
    setPeriod({ startDate: `${year}-01-01`, endDate: `${year}-12-31` });
  };

  const loadingUser = usePageLoading(userQuery);
  if (!hydrated || loadingUser) return <StatsDashboardSkeleton />;
  if (!userQuery.data || reportAccessChanged(userQuery.error))
    return <QueryStatus query={userQuery} />;
  if (reportAccessChanged(statsError) || reportAccessChanged(expensePages.error)) {
    return (
      <QueryStatus
        query={{
          data: undefined,
          isError: true,
          isFetching: loading || expensePages.isFetching,
          refetch: () => {
            void refetch();
            if (reportAccessChanged(expensePages.error)) void expensePages.refetch();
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
      expenseDetailsLoading={expensePages.isLoading}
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
