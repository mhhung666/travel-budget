'use client';
import { SpendingOverview } from './SpendingOverview';
import { CategoryIcon } from '@/components/TravelIcon';

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Layers3,
  Loader2,
  Plane,
  RefreshCcw,
  ReceiptText,
  Tag,
  X,
} from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { formatCurrency as formatMoney } from '@/constants/currencies';
import DateRangeFilter from './DateRangeFilter';
import type { StatsPreset } from '@/lib/statsPeriod';
import ExpenseHistogram from './ExpenseHistogram';
import { ReportCurrency, ReportExpenseAmount } from './ReportCurrency';
import RuleBasedInsights from './RuleBasedInsights';
import type { ExpenseDetail, StatsData, StatsExpenseSort } from '@/types';
import { StatsDashboardSkeleton } from '@/components/skeletons';
import { EmptyState, ErrorState } from '@/components/common';
import { QueryFeedback } from '@/components/common/QueryFeedback';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Link } from '@/i18n/navigation';
import { ROUTES } from '@/constants/routes';
import { cn } from '@/lib/utils';
import type {
  StatsDashboardViewState,
  StatsDetailFilters,
  StatsDimension,
} from '@/lib/statsViewState';
import type { StatsInsight } from '@/lib/statsInsights';
import { trackProductEvent } from '@/lib/productEvents';

type Dimension = StatsDimension;
type Sort = 'amount' | 'count' | 'name';
export type { StatsDashboardViewState, StatsDetailFilters } from '@/lib/statsViewState';
type DimensionItem = {
  id: string;
  name: string;
  total: number;
  count: number;
  href?: string;
  category?: string;
};
type InsightItem = {
  key: string;
  label: string;
  dimension: Exclude<Dimension, 'item'>;
  item: DimensionItem;
  icon: typeof Plane;
};

interface StatsDashboardProps {
  baseCurrency?: string;
  onLedgerChange?: (currency?: string) => void;
  stats: StatsData | null;
  loading: boolean;
  refreshingCached?: boolean;
  paused?: boolean;
  error: string;
  onRetry: () => void;
  startDate: string;
  endDate: string;
  onStartDateChange: (date: string) => void;
  onEndDateChange: (date: string) => void;
  onYearSelect: (year: number) => void;
  preset: StatsPreset | null;
  onPresetChange: (preset: StatsPreset) => void;
  viewState: StatsDashboardViewState;
  onViewStateChange: (state: StatsDashboardViewState) => void;
  expenseDetails?: ExpenseDetail[];
  expenseSort?: StatsExpenseSort;
  onExpenseSortChange?: (sort: StatsExpenseSort) => void;
  expenseDetailsLoading?: boolean;
  expenseDetailsPaused?: boolean;
  expenseDetailsFetchingNextPage?: boolean;
  expenseDetailsHasNextPage?: boolean;
  expenseDetailsError?: boolean;
  onLoadMoreExpenseDetails?: () => void;
  onRetryExpenseDetails?: () => void;
}

function dimensionItems(
  dimension: Dimension,
  stats: Pick<StatsData, 'categoryStats' | 'tripStats' | 'tagStats' | 'itemStats'>,
  categoryName: (key: string) => string
): DimensionItem[] {
  if (dimension === 'item')
    return (stats.itemStats ?? []).map((item) => ({
      id: item.itemId,
      name: item.description,
      category: item.category,
      total: item.total,
      count: item.count,
    }));
  if (dimension === 'trip') {
    return stats.tripStats.map((item) => ({
      id: item.tripId,
      name: item.tripName,
      total: item.total,
      count: item.count,
      href: ROUTES.TRIP_EXPENSES(item.tripId),
    }));
  }
  if (dimension === 'tag') {
    return stats.tagStats.map((item) => ({
      id: item.tag,
      name: item.tag,
      total: item.total,
      count: item.count,
    }));
  }
  return stats.categoryStats.map((item) => ({
    id: item.category,
    name: categoryName(item.category),
    total: item.total,
    count: item.count,
  }));
}

// Keep short cache revalidations quiet. Filter changes and manual retries
// still get immediate feedback, with no separate banner above the results.
function StatsUpdating({
  defer,
  label = 'updating',
}: {
  defer: boolean;
  label?: 'updating' | 'loadingExpenses';
}) {
  const t = useTranslations('stats');
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!defer) return;
    const timer = window.setTimeout(() => setSlow(true), 400);
    return () => window.clearTimeout(timer);
  }, [defer]);
  if (defer && !slow) return null;
  return (
    <span role="status" className="inline-flex items-center gap-1.5">
      <Loader2 className="size-4 shrink-0 animate-spin" aria-hidden />
      {t(label)}
    </span>
  );
}

export default function StatsDashboard({
  baseCurrency,
  onLedgerChange,
  stats,
  loading,
  refreshingCached = false,
  paused = false,
  error,
  onRetry,
  startDate,
  endDate,
  onStartDateChange,
  onEndDateChange,
  onYearSelect,
  preset,
  onPresetChange,
  viewState,
  onViewStateChange,
  expenseDetails = [],
  expenseSort = 'dateDesc',
  onExpenseSortChange = () => undefined,
  expenseDetailsLoading = false,
  expenseDetailsPaused = false,
  expenseDetailsFetchingNextPage = false,
  expenseDetailsHasNextPage = false,
  expenseDetailsError = false,
  onLoadMoreExpenseDetails = () => undefined,
  onRetryExpenseDetails = () => undefined,
}: StatsDashboardProps) {
  const t = useTranslations('stats');
  const tReport = useTranslations('reportCurrency');
  const tCategory = useTranslations('category');
  const locale = useLocale();
  const numberLocale =
    locale === 'zh' ? 'zh-TW' : locale === 'jp' ? 'ja-JP' : locale === 'zh-CN' ? 'zh-CN' : 'en-US';
  const report = stats?.report;
  const partial = !!report && report.status !== 'complete';
  const currency = report?.displayCurrency ?? stats?.ledger?.baseCurrency ?? 'TWD';
  const formatCurrency = (amount: number) =>
    (report?.estimated ? '≈ ' : '') + formatMoney(amount, currency, locale);
  const formatDate = (date: string) =>
    new Intl.DateTimeFormat(numberLocale, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    }).format(new Date(`${date}T00:00:00`));

  const { metric, interval, detailFilters } = viewState;
  const dimension =
    (viewState.dimension === 'item' && !stats?.itemStats?.length) ||
    (viewState.dimension === 'tag' && !stats?.tagStats.length)
      ? 'category'
      : viewState.dimension;
  const selectedPeriod =
    detailFilters.periodStart && detailFilters.periodEnd
      ? { startDate: detailFilters.periodStart, endDate: detailFilters.periodEnd }
      : null;
  const dimensionValue =
    dimension === 'trip'
      ? detailFilters.tripId
      : dimension === 'tag'
        ? detailFilters.tag
        : dimension === 'item'
          ? detailFilters.itemId
          : detailFilters.category;
  const updateViewState = (patch: Partial<StatsDashboardViewState>) =>
    onViewStateChange({ ...viewState, ...patch });
  const updateDetailFilters = (patch: Partial<StatsDetailFilters>) =>
    updateViewState({ detailFilters: { ...detailFilters, ...patch } });
  const [requestedSort, setSort] = useState<Sort>('amount');
  const sort = partial && requestedSort === 'amount' ? 'count' : requestedSort;
  const detailsHeading = useRef<HTMLHeadingElement>(null);
  const detailsOrigin = useRef<{
    trigger: HTMLButtonElement;
    insightType?: StatsInsight['type'];
  } | null>(null);
  const focusRequest = useRef<'details' | 'origin' | null>(null);
  const jumpToDetails = (trigger: HTMLButtonElement, insightType?: StatsInsight['type']) => {
    detailsOrigin.current = { trigger, insightType };
    focusRequest.current = 'details';
  };

  // Wait for the filter chips to settle before positioning the heading. A
  // subsequent manual filter change ends the jump, and refetches never refocus.
  useLayoutEffect(() => {
    const request = focusRequest.current;
    focusRequest.current = null;
    const trigger = detailsOrigin.current?.trigger;
    if (request !== 'details') detailsOrigin.current = null;
    if (!request) return;
    const restore = request === 'origin' && trigger?.isConnected;
    const target = restore ? trigger : detailsHeading.current;
    target?.focus({ preventScroll: true });
    target?.scrollIntoView?.({ block: restore ? 'center' : 'start', behavior: 'instant' });
  }, [detailFilters]);

  const items = useMemo(() => {
    if (!stats) return [];
    const result = dimensionItems(dimension, stats, (key) => tCategory(key));
    return result.sort((a, b) =>
      sort === 'name'
        ? a.name.localeCompare(b.name, numberLocale)
        : sort === 'count'
          ? b.count - a.count
          : b.total - a.total
    );
  }, [dimension, stats, sort, numberLocale, tCategory]);
  const insights = useMemo<InsightItem[]>(() => {
    if (!stats) return [];
    const topTrip = dimensionItems('trip', stats, (key) => tCategory(key))[0];
    const topCategory = dimensionItems('category', stats, (key) => tCategory(key))[0];
    const topTag = dimensionItems('tag', stats, (key) => tCategory(key))[0];

    return [
      topTrip && {
        key: 'trip',
        label: t('topSpendingTrip'),
        dimension: 'trip' as const,
        item: topTrip,
        icon: Plane,
      },
      topCategory && {
        key: 'category',
        label: t('topSpendingCategory'),
        dimension: 'category' as const,
        item: topCategory,
        icon: Layers3,
      },
      topTag && {
        key: 'tag',
        label: t('topSpendingTag'),
        dimension: 'tag' as const,
        item: topTag,
        icon: Tag,
      },
    ].filter((insight): insight is InsightItem => Boolean(insight));
  }, [stats, t, tCategory]);

  const hasExpenses = (stats?.totalExpenses ?? 0) > 0;
  // The summary is already usable when its first page of details starts.
  const waitingForDetails =
    expenseDetailsLoading &&
    !expenseDetails.length &&
    !expenseDetailsError &&
    !expenseDetailsPaused;
  const selectInsight = (insight: InsightItem, trigger: HTMLButtonElement) => {
    const filterKey =
      insight.dimension === 'trip' ? 'tripId' : insight.dimension === 'tag' ? 'tag' : 'category';
    jumpToDetails(trigger);
    updateViewState({
      dimension: insight.dimension,
      detailFilters: {
        [filterKey]: insight.item.id,
      },
    });
  };

  const selectAdvancedInsight = (insight: StatsInsight, trigger: HTMLButtonElement) => {
    jumpToDetails(trigger, insight.type);
    trackProductEvent('stats_insight_action', {
      ruleVersion: stats!.insightRuleVersion,
      insightType: insight.type,
      action: 'view_details',
    });
    updateViewState({
      dimension: insight.filter.category ? 'category' : insight.filter.tag ? 'tag' : 'trip',
      detailFilters: {
        tripId: insight.filter.tripId,
        category: insight.filter.category,
        tag: insight.filter.tag,
        periodStart: insight.filter.startDate,
        periodEnd: insight.filter.endDate,
        expenseId: insight.filter.expenseId,
      },
    });
  };

  const clearDetailFilters = () => {
    const origin = detailsOrigin.current;
    if (origin?.insightType) {
      trackProductEvent('stats_insight_action', {
        ruleVersion: stats!.insightRuleVersion,
        insightType: origin.insightType,
        action: 'clear_filters',
      });
    }
    if (origin) focusRequest.current = 'origin';
    updateViewState({ detailFilters: {} });
  };

  const dateFilter = (
    <DateRangeFilter
      startDate={startDate}
      endDate={endDate}
      onStartDateChange={(value) => {
        updateDetailFilters({ periodStart: undefined, periodEnd: undefined, itemId: undefined });
        onStartDateChange(value);
      }}
      onEndDateChange={(value) => {
        updateDetailFilters({ periodStart: undefined, periodEnd: undefined, itemId: undefined });
        onEndDateChange(value);
      }}
      onYearSelect={(year) => {
        updateDetailFilters({ periodStart: undefined, periodEnd: undefined, itemId: undefined });
        onYearSelect(year);
      }}
      preset={preset}
      onPresetChange={(value) => {
        updateDetailFilters({ periodStart: undefined, periodEnd: undefined, itemId: undefined });
        onPresetChange(value);
      }}
      t={t}
    />
  );

  const currencyControls = (
    <ReportCurrency
      report={report}
      baseCurrency={baseCurrency}
      loading={loading}
      onRetry={onRetry}
      onLedgerChange={onLedgerChange}
    />
  );
  const pageHeader = (
    <div className="mb-3 flex flex-col gap-1">
      <h1 className="sr-only text-2xl font-bold tracking-tight md:not-sr-only">{t('title')}</h1>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
        <p>{report ? tReport('scope') : t('dashboardSubtitle')}</p>
        {loading && stats && <StatsUpdating defer={refreshingCached} />}
      </div>
      {(!hasExpenses || partial || baseCurrency) && currencyControls}
    </div>
  );

  if ((error || paused) && !stats) {
    return (
      <div className="container mx-auto max-w-7xl px-4 py-6 pb-12">
        {pageHeader}
        <div className="mb-3">{dateFilter}</div>
        {paused ? (
          <QueryFeedback
            hasData={false}
            isError={false}
            isFetching={false}
            isPaused
            onRetry={onRetry}
          />
        ) : (
          <ErrorState
            title={t('loadErrorTitle')}
            message={t('loadErrorDescription')}
            onRetry={onRetry}
            retryText={t('retry')}
          />
        )}
      </div>
    );
  }

  return (
    <div className="container mx-auto max-w-7xl px-4 py-6 pb-12">
      {pageHeader}

      {error && (
        <Alert variant="destructive" className="mb-6">
          <AlertCircle className="h-4 w-4" aria-hidden />
          <AlertTitle>{t('updateErrorTitle')}</AlertTitle>
          <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
            <span>{t('updateErrorDescription')}</span>
            <Button variant="outline" size="sm" onClick={onRetry} disabled={loading}>
              {loading ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              ) : (
                <RefreshCcw className="h-4 w-4" aria-hidden />
              )}
              {t('retry')}
            </Button>
          </AlertDescription>
        </Alert>
      )}

      <div className="mb-3">{dateFilter}</div>

      {loading && !stats ? (
        <StatsDashboardSkeleton resultsOnly />
      ) : !hasExpenses ? (
        <EmptyState
          icon={ReceiptText}
          title={startDate || endDate ? t('emptyPeriodTitle') : t('emptyAllTimeTitle')}
          description={
            startDate || endDate ? t('emptyPeriodDescription') : t('emptyAllTimeDescription')
          }
          action={
            <div className="flex flex-wrap justify-center gap-2">
              <Button asChild>
                <Link href={ROUTES.QUICK_ADD}>{t('logExpense')}</Link>
              </Button>
              {(startDate || endDate) && (
                <Button
                  variant="outline"
                  onClick={() => {
                    updateViewState({ detailFilters: {} });
                    onPresetChange('all');
                  }}
                >
                  {t('viewAllTime')}
                </Button>
              )}
            </div>
          }
        />
      ) : (
        <>
          <SpendingOverview stats={stats!} currency={currency} formatDate={formatDate} />
          <div className="mb-6">{!partial && !baseCurrency && currencyControls}</div>

          {!partial && (
            <section className="mb-6" aria-labelledby="stats-insights-heading">
              <div className="mb-3">
                <h2 id="stats-insights-heading" className="font-semibold">
                  {t('travelInsights')}
                </h2>
                <p className="text-sm text-muted-foreground">{t('insightHint')}</p>
              </div>
              <div
                className={cn(
                  'grid gap-3 md:grid-cols-2',
                  insights.length === 3 && 'lg:grid-cols-3'
                )}
              >
                {insights.map((insight) => {
                  const Icon = insight.icon;
                  const selected = dimensionValue === insight.item.id;
                  return (
                    <button
                      key={insight.key}
                      type="button"
                      aria-pressed={selected}
                      aria-label={t('filterInsight', {
                        insight: insight.label,
                        name: insight.item.name,
                      })}
                      onClick={(event) => selectInsight(insight, event.currentTarget)}
                      className="min-w-0 text-left"
                    >
                      <Card
                        className={cn(
                          'h-full border-muted transition hover:border-primary hover:bg-primary/[0.03]',
                          selected && 'border-primary bg-primary/5'
                        )}
                      >
                        <CardContent className="p-4">
                          <div className="mb-3 flex items-center justify-between gap-3">
                            <span className="flex items-center gap-2 text-sm text-muted-foreground">
                              <Icon size={17} className="text-primary" aria-hidden />
                              {insight.label}
                            </span>
                            <ArrowRight size={17} className="text-primary" aria-hidden />
                          </div>
                          <p className="truncate font-semibold">{insight.item.name}</p>
                          <p className="mt-1 text-sm text-muted-foreground">
                            {formatCurrency(insight.item.total)} ·{' '}
                            {t('expenseCount', { count: insight.item.count })}
                          </p>
                        </CardContent>
                      </Card>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {!partial && (
            <RuleBasedInsights
              stats={stats!}
              t={t}
              categoryName={(key) => tCategory(key)}
              formatCurrency={formatCurrency}
              formatDate={formatDate}
              activeFilters={detailFilters}
              onSelect={selectAdvancedInsight}
            />
          )}

          <section className="mb-6">
            <ExpenseHistogram
              timeline={stats!.timeline}
              startDate={stats?.startDate ?? startDate}
              endDate={stats?.endDate ?? endDate}
              formatCurrency={formatCurrency}
              t={t}
              locale={numberLocale}
              metric={partial ? 'count' : metric}
              countOnly={partial}
              onMetricChange={(value) => updateViewState({ metric: value })}
              interval={interval}
              onIntervalChange={(value) => updateViewState({ interval: value })}
              selectedPeriod={selectedPeriod}
              onPeriodSelect={(value) =>
                updateDetailFilters({
                  periodStart: value?.startDate,
                  periodEnd: value?.endDate,
                  expenseId: undefined,
                })
              }
            />
          </section>

          <section className="grid gap-6 lg:grid-cols-[minmax(0,1.2fr)_minmax(320px,0.8fr)]">
            <Card className="min-w-0 border-muted">
              <CardContent className="p-5">
                <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex max-w-full flex-wrap gap-1 rounded-lg bg-muted p-1">
                    {(
                      [
                        ['category', Layers3],
                        ['item', ReceiptText],
                        ['trip', Plane],
                        ['tag', Tag],
                      ] as const
                    )
                      .filter(([value]) => value !== 'item' || !!stats?.itemStats?.length)
                      .filter(([value]) => value !== 'tag' || (stats?.tagStats.length ?? 0) > 0)
                      .map(([value, Icon]) => (
                        <button
                          type="button"
                          key={value}
                          aria-pressed={dimension === value}
                          onClick={() => {
                            updateViewState({ dimension: value });
                          }}
                          className={cn(
                            'flex min-h-11 min-w-0 items-center justify-center gap-1 rounded-md px-2 text-sm sm:gap-2 sm:px-3',
                            dimension === value && 'bg-background font-medium shadow-sm'
                          )}
                        >
                          <Icon size={16} aria-hidden />
                          {t(`dimension${value[0].toUpperCase()}${value.slice(1)}`)}
                        </button>
                      ))}
                  </div>
                  <select
                    aria-label={t('sortBy')}
                    value={sort}
                    onChange={(event) => setSort(event.target.value as Sort)}
                    className="min-h-11 rounded-md border bg-background px-3 text-sm"
                  >
                    {!partial && <option value="amount">{t('sortAmount')}</option>}
                    <option value="count">{t('sortCount')}</option>
                    <option value="name">{t('sortName')}</option>
                  </select>
                </div>

                {dimension === 'item' && (
                  <p className="mb-4 text-sm text-muted-foreground">{t('itemHint')}</p>
                )}
                {Object.keys(detailFilters).some(
                  (key) => detailFilters[key as keyof StatsDetailFilters]
                ) && (
                  <div className="mb-4 flex flex-wrap gap-2">
                    {detailFilters.itemId && (
                      <Button
                        variant="secondary"
                        size="sm"
                        className="h-auto min-h-11 max-w-full whitespace-normal [overflow-wrap:anywhere]"
                        onClick={() => updateDetailFilters({ itemId: undefined })}
                      >
                        {stats?.itemStats?.find((item) => item.itemId === detailFilters.itemId)
                          ?.description ?? t('dimensionItem')}
                        <X size={14} aria-hidden />
                      </Button>
                    )}
                    {detailFilters.tripId && (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => updateDetailFilters({ tripId: undefined })}
                      >
                        {stats?.tripStats.find((trip) => trip.tripId === detailFilters.tripId)
                          ?.tripName ?? detailFilters.tripId}
                        <X size={14} aria-hidden />
                      </Button>
                    )}
                    {detailFilters.category && (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => updateDetailFilters({ category: undefined })}
                      >
                        {tCategory(detailFilters.category)}
                        <X size={14} aria-hidden />
                      </Button>
                    )}
                    {detailFilters.tag && (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => updateDetailFilters({ tag: undefined })}
                      >
                        {detailFilters.tag}
                        <X size={14} aria-hidden />
                      </Button>
                    )}
                    {selectedPeriod && (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() =>
                          updateDetailFilters({ periodStart: undefined, periodEnd: undefined })
                        }
                      >
                        {formatDate(selectedPeriod.startDate)}–{formatDate(selectedPeriod.endDate)}
                        <X size={14} aria-hidden />
                      </Button>
                    )}
                    <Button variant="ghost" size="sm" onClick={clearDetailFilters}>
                      {t('clearFilters')}
                    </Button>
                  </div>
                )}

                <div className="space-y-2">
                  {items.map((item) => {
                    const sharePercent = stats?.totalAmount
                      ? (item.total / stats.totalAmount) * 100
                      : 0;
                    const percentage = Math.round(sharePercent);
                    return (
                      <div
                        key={item.id}
                        className={cn(
                          'rounded-xl border p-3 transition',
                          dimensionValue === item.id
                            ? 'border-primary bg-primary/5'
                            : 'border-muted'
                        )}
                      >
                        <button
                          type="button"
                          className="min-h-11 w-full text-left"
                          aria-pressed={dimensionValue === item.id}
                          onClick={(event) => {
                            const filterKey = {
                              trip: 'tripId',
                              tag: 'tag',
                              category: 'category',
                              item: 'itemId',
                            }[dimension];
                            if (
                              dimensionValue !== item.id &&
                              window.matchMedia?.('(max-width: 1023px)').matches
                            ) {
                              jumpToDetails(event.currentTarget);
                            }
                            updateDetailFilters({
                              ...(dimension === 'item'
                                ? { category: undefined }
                                : dimension === 'category'
                                  ? { itemId: undefined }
                                  : {}),
                              [filterKey]: dimensionValue === item.id ? undefined : item.id,
                              expenseId: undefined,
                            });
                          }}
                        >
                          <div className="mb-2 flex flex-wrap items-start justify-between gap-3">
                            <div className="min-w-0">
                              <p className="flex items-center gap-2 break-words font-medium">
                                {(dimension === 'category' || item.category) && (
                                  <CategoryIcon code={item.category ?? item.id} size={22} />
                                )}
                                <span className="min-w-0 [overflow-wrap:anywhere]">
                                  {item.name}
                                </span>
                              </p>
                              <p className="text-xs text-muted-foreground">
                                {item.category && tCategory(item.category) + ' · '}
                                {partial
                                  ? t('expenseCount', { count: item.count })
                                  : t('dimensionMeta', { count: item.count, percentage })}
                              </p>
                            </div>
                            {!partial && (
                              <span className="min-w-0 break-words text-right font-semibold">
                                {formatCurrency(item.total)}
                              </span>
                            )}
                          </div>
                          {!partial && (
                            <div className="h-2 overflow-hidden rounded-full bg-muted">
                              <div
                                className="h-full rounded-full bg-primary"
                                style={{
                                  width: `${Math.min(100, sharePercent)}%`,
                                }}
                              />
                            </div>
                          )}
                        </button>
                        {item.href && (
                          <Link
                            href={item.href}
                            className="mt-2 inline-flex min-h-11 items-center text-sm text-primary hover:underline"
                          >
                            {t('viewTripExpenses')}
                          </Link>
                        )}
                      </div>
                    );
                  })}
                  {!items.length && (
                    <p className="py-10 text-center text-muted-foreground">{t('noData')}</p>
                  )}
                </div>
              </CardContent>
            </Card>

            <Card id="stats-expense-details" className="min-w-0 scroll-mt-20 border-muted">
              <CardContent className="p-5">
                <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <ReceiptText size={18} className="text-primary" aria-hidden />
                    <h2
                      id="stats-expense-heading"
                      ref={detailsHeading}
                      tabIndex={-1}
                      className="scroll-mt-24 rounded-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
                    >
                      {t('filteredExpenses')}
                    </h2>
                  </div>
                  <div className="flex items-center gap-1">
                    <select
                      aria-label={t('expenseSort')}
                      value={expenseSort}
                      onChange={(event) =>
                        onExpenseSortChange(event.target.value as StatsExpenseSort)
                      }
                      className="min-h-11 rounded-md border bg-background px-2 text-xs"
                    >
                      <option value="dateDesc">{t('expenseSortNewest')}</option>
                      <option value="dateAsc">{t('expenseSortOldest')}</option>
                      {!partial && <option value="amountDesc">{t('expenseSortHighest')}</option>}
                      {!partial && <option value="amountAsc">{t('expenseSortLowest')}</option>}
                    </select>
                  </div>
                </div>
                {waitingForDetails && !loading && (
                  <div className="text-sm text-muted-foreground">
                    <StatsUpdating defer label="loadingExpenses" />
                  </div>
                )}
                <div
                  role="region"
                  aria-labelledby="stats-expense-heading"
                  aria-busy={waitingForDetails || undefined}
                  className="divide-y"
                >
                  {expenseDetails.map((detail) => (
                    <Link
                      href={
                        detail.tripId
                          ? `${ROUTES.TRIP_EXPENSES(detail.tripId)}?expense=${detail.id}`
                          : ROUTES.TRIPS
                      }
                      key={detail.id}
                      className="flex min-h-16 flex-wrap items-center justify-between gap-2 py-3"
                    >
                      <div className="min-w-0 flex-1 basis-32">
                        <p className="truncate text-sm font-medium">
                          {detail.description || t('noDescription')}
                        </p>
                        <p className="truncate text-xs text-muted-foreground">
                          {formatDate(detail.date)} · {detail.tripName}
                          {detail.category ? ` · ${tCategory(detail.category)}` : ''}
                        </p>
                      </div>
                      <ReportExpenseAmount detail={detail} currency={currency} />
                    </Link>
                  ))}
                  {waitingForDetails && (
                    <div aria-hidden className="flex min-h-16 items-center gap-2 py-3">
                      <div className="min-w-0 flex-1 space-y-1">
                        <Skeleton className="h-4 w-2/3" />
                        <Skeleton className="h-3 w-1/2" />
                      </div>
                      <Skeleton className="h-5 w-20 max-w-[40%]" />
                    </div>
                  )}
                  {expenseDetailsError && !expenseDetails.length && (
                    <div className="py-10 text-center">
                      <p className="mb-3 text-sm text-muted-foreground">{t('expenseLoadError')}</p>
                      <Button variant="outline" onClick={onRetryExpenseDetails}>
                        <RefreshCcw className="h-4 w-4" aria-hidden />
                        {t('retry')}
                      </Button>
                    </div>
                  )}
                  {expenseDetailsPaused && (
                    <QueryFeedback
                      hasData={!!expenseDetails.length}
                      isError={false}
                      isFetching={false}
                      isPaused
                      onRetry={onRetryExpenseDetails}
                    />
                  )}
                  {!expenseDetails.length &&
                    !expenseDetailsLoading &&
                    !expenseDetailsError &&
                    !expenseDetailsPaused && (
                      <div className="py-10 text-center">
                        <p className="mb-3 text-sm text-muted-foreground">
                          {t('noFilteredExpenses')}
                        </p>
                        <Button variant="outline" onClick={clearDetailFilters}>
                          {t('clearFilters')}
                        </Button>
                      </div>
                    )}
                </div>
                {expenseDetails.length > 0 && expenseDetailsHasNextPage && (
                  <div className="mt-4 flex justify-center">
                    <Button
                      variant="outline"
                      onClick={onLoadMoreExpenseDetails}
                      disabled={expenseDetailsFetchingNextPage || expenseDetailsPaused}
                    >
                      {expenseDetailsFetchingNextPage && (
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                      )}
                      {t('loadMoreExpenses')}
                    </Button>
                  </div>
                )}
                {expenseDetailsError && expenseDetails.length > 0 && (
                  <div className="mt-4 flex items-center justify-center gap-3 text-sm text-muted-foreground">
                    <span>{t('expenseLoadError')}</span>
                    <Button variant="ghost" size="sm" onClick={onRetryExpenseDetails}>
                      {t('retry')}
                    </Button>
                  </div>
                )}
              </CardContent>
            </Card>
          </section>
        </>
      )}
    </div>
  );
}
