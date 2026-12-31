'use client';

import { useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { BarChart3, MoveHorizontal, X } from 'lucide-react';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Cell } from 'recharts';
import {
  aggregateExpensesByInterval,
  availableTimelineIntervals,
  localizeTimeline,
  MAX_TIMELINE_BUCKETS,
  resolveTimelineInterval,
} from '@/lib/histogram';
import type { CategoryStat, TimeInterval, HistogramDataPoint, StatsTimelineData } from '@/types';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

type Metric = 'amount' | 'count';

interface ExpenseHistogramProps {
  categoryStats?: CategoryStat[];
  timeline?: StatsTimelineData;
  startDate: string;
  endDate: string;
  formatCurrency: (amount: number) => string;
  t: (key: string, values?: Record<string, string | number>) => string;
  locale: string;
  metric?: Metric;
  countOnly?: boolean;
  onMetricChange?: (metric: Metric) => void;
  interval?: TimeInterval;
  onIntervalChange?: (interval: TimeInterval) => void;
  cardGradient?: string;
  /** 標題下的說明；預設為選取時段的操作提示 */
  hint?: string;
  selectedPeriod?: { startDate: string; endDate: string } | null;
  onPeriodSelect?: (period: { startDate: string; endDate: string } | null) => void;
}

type ChartPoint = HistogramDataPoint;
const CHART_HEIGHT = 320;

function periodKey(period: Pick<ChartPoint, 'startDate' | 'endDate'>) {
  return `${period.startDate}:${period.endDate}`;
}

function compactNumber(value: number, locale: string) {
  return new Intl.NumberFormat(locale, {
    notation: value >= 1000 ? 'compact' : 'standard',
    maximumFractionDigits: 1,
  }).format(value);
}

function navigatePeriods(event: KeyboardEvent<HTMLDivElement>) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const button = event.target;
  if (!(button instanceof HTMLButtonElement)) return;
  const row = event.currentTarget;
  const next = {
    ArrowLeft: button.previousElementSibling,
    ArrowRight: button.nextElementSibling,
    Home: row.firstElementChild,
    End: row.lastElementChild,
  }[event.key];
  if (next === undefined) return;
  event.preventDefault();
  if (next instanceof HTMLButtonElement) {
    next.focus({ preventScroll: true });
    next.scrollIntoView?.({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
  }
}

// Keep keyboard movement local to the row without redrawing the chart or
// reformatting a year of amounts on every arrow press.
function TimelinePoints({
  points,
  metric,
  formatCurrency,
  selectedKey,
  onPeriodSelect,
}: Pick<ExpenseHistogramProps, 'formatCurrency' | 'onPeriodSelect'> & {
  points: ChartPoint[];
  metric: Metric;
  selectedKey?: string;
}) {
  const [lastFocused, setLastFocused] = useState<string>();
  const entry = lastFocused ?? selectedKey;
  const tabStop = entry
    ? Math.max(
        0,
        points.findIndex((point) => periodKey(point) === entry)
      )
    : 0;
  const labels = useMemo(
    () => points.map((point) => (metric === 'amount' ? formatCurrency(point.amount) : point.count)),
    [points, metric, formatCurrency]
  );
  return points.map((point, index) => {
    const key = periodKey(point);
    const detail = (
      <>
        <span className="block font-medium">{point.period}</span>
        <span className="text-muted-foreground">{labels[index]}</span>
      </>
    );
    if (!onPeriodSelect)
      return (
        <div key={key} className="shrink-0 rounded-lg bg-muted/50 px-3 py-2 text-sm">
          {detail}
        </div>
      );
    const selected = selectedKey === key;
    return (
      <button
        type="button"
        key={key}
        aria-pressed={selected}
        tabIndex={index === tabStop ? 0 : -1}
        onFocus={() => setLastFocused(key)}
        onClick={() => {
          setLastFocused(key);
          onPeriodSelect(selected ? null : { startDate: point.startDate, endDate: point.endDate });
        }}
        className={cn(
          'min-h-11 shrink-0 scroll-mt-20 scroll-mb-24 rounded-lg border px-3 text-left text-xs focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring',
          selected && 'border-primary bg-primary/10'
        )}
      >
        {detail}
      </button>
    );
  });
}

export default function ExpenseHistogram({
  categoryStats = [],
  timeline,
  startDate,
  endDate,
  formatCurrency,
  t,
  locale,
  metric: requestedMetric,
  countOnly = false,
  onMetricChange,
  interval: requestedInterval,
  onIntervalChange,
  hint,
  selectedPeriod,
  onPeriodSelect,
}: ExpenseHistogramProps) {
  // Personal reports are controlled by the dashboard. Trip reports aggregate
  // the loaded expenses here, with no dashboard to own these controls.
  const [localMetric, setMetric] = useState<Metric>('amount');
  const [localInterval, setLocalInterval] = useState<TimeInterval>();
  const metric = requestedMetric ?? localMetric;
  const hintId = useId();
  const [effectiveStart, effectiveEnd] = useMemo<[string, string]>(() => {
    if (startDate && endDate) return [startDate, endDate];
    const dates = categoryStats.flatMap((category) =>
      category.details.map((detail) => detail.date)
    );
    return [
      startDate ||
        dates.reduce((minimum, date) => (date < minimum ? date : minimum), dates[0] || ''),
      endDate || dates.reduce((maximum, date) => (date > maximum ? date : maximum), dates[0] || ''),
    ];
  }, [categoryStats, startDate, endDate]);

  const availableIntervals: TimeInterval[] =
    effectiveStart && effectiveEnd
      ? availableTimelineIntervals(effectiveStart, effectiveEnd)
      : ['day'];
  const interval =
    timeline?.interval ??
    (effectiveStart && effectiveEnd
      ? resolveTimelineInterval(effectiveStart, effectiveEnd, requestedInterval ?? localInterval)
      : 'day');

  const intervalHint =
    !effectiveStart || !effectiveEnd || availableIntervals.length === 3
      ? null
      : !availableIntervals.includes('day')
        ? t('intervalLong', { limit: MAX_TIMELINE_BUCKETS })
        : t(availableIntervals.includes('week') ? 'intervalMonthly' : 'intervalShort');

  const points = useMemo<ChartPoint[]>(() => {
    if (!effectiveStart || !effectiveEnd) return [];
    if (timeline) return localizeTimeline(timeline, locale).dataPoints;
    return aggregateExpensesByInterval(
      categoryStats,
      interval,
      effectiveStart,
      effectiveEnd,
      locale
    ).dataPoints;
  }, [categoryStats, timeline, interval, effectiveStart, effectiveEnd, locale]);

  const selectedKey = selectedPeriod ? periodKey(selectedPeriod) : undefined;
  // Recharts can retain a stale auto-width for the value axis on a cached
  // range change. Reset the plot and tab stop together, keeping both viewports.
  const timeAxisKey = `${effectiveStart}:${effectiveEnd}:${interval}`;
  const valueKey = metric === 'amount' ? 'amount' : 'count';
  const chartPointWidth = 24;
  const minimumChartWidth = points.length * chartPointWidth;
  const hasPoints = points.length > 0;
  const scrollHintId = useId();
  const keyboardHintId = useId();
  const showKeyboardHint = onPeriodSelect && points.length > 1;
  const viewport = useRef<HTMLDivElement>(null);
  const dataViewport = useRef<HTMLDivElement>(null);
  const [viewportWidth, setViewportWidth] = useState(0);
  const chartWidth = Math.max(minimumChartWidth, viewportWidth);
  const needsScroll = viewportWidth > 0 && minimumChartWidth > viewportWidth;

  // Cached ranges reuse both scroll containers. Keep the position for a new
  // metric or filtered result, but start each new time axis at its first date.
  useLayoutEffect(() => {
    if (viewport.current) viewport.current.scrollLeft = 0;
    if (dataViewport.current) dataViewport.current.scrollLeft = 0;
  }, [effectiveStart, effectiveEnd, interval]);

  useLayoutEffect(() => {
    const region = viewport.current;
    if (!hasPoints || !region) return;
    const measure = () => setViewportWidth(region.clientWidth);
    measure();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(region);
    return () => observer.disconnect();
  }, [hasPoints]);

  return (
    <Card className="expense-histogram border-muted bg-card/60 [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center justify-between gap-4 p-4 sm:p-5">
        <div className="flex min-w-0 flex-[1_1_13rem] items-center gap-3">
          <div className="histogram-icon rounded-lg bg-primary p-2 text-primary-foreground">
            <BarChart3 size={20} aria-hidden />
          </div>
          <div>
            <h2 className="font-semibold">{t('expenseHistogram')}</h2>
            <p className="text-xs text-muted-foreground">{hint ?? t('chartHint')}</p>
          </div>
        </div>
        <div className="flex min-w-0 flex-[1_1_24rem] flex-wrap gap-2">
          {!countOnly && (
            <div
              role="group"
              className="histogram-controls grid min-w-0 flex-[1_1_10rem] grid-cols-2 rounded-lg bg-muted p-1"
              aria-label={t('metric')}
            >
              {(['amount', 'count'] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={metric === value}
                  onClick={() => (onMetricChange ?? setMetric)(value)}
                  className={cn(
                    'min-h-11 min-w-0 rounded-md px-2 text-sm sm:px-3',
                    metric === value && 'bg-background font-medium shadow-sm'
                  )}
                >
                  {t(value === 'amount' ? 'amountMetric' : 'countMetric')}
                </button>
              ))}
            </div>
          )}
          <div
            role="group"
            className="histogram-controls grid min-w-0 flex-[1.5_1_15rem] grid-cols-3 rounded-lg bg-muted p-1"
            aria-label={t('interval')}
          >
            {(['day', 'week', 'month'] as const).map((value) => (
              <button
                key={value}
                type="button"
                disabled={!availableIntervals.includes(value)}
                aria-pressed={interval === value}
                aria-describedby={
                  !availableIntervals.includes(value) && intervalHint ? hintId : undefined
                }
                onClick={() => (onIntervalChange ?? setLocalInterval)(value)}
                className={cn(
                  'min-h-11 min-w-0 rounded-md px-2 text-sm disabled:cursor-not-allowed disabled:text-muted-foreground disabled:bg-muted sm:px-3',
                  interval === value && 'bg-background font-medium shadow-sm'
                )}
              >
                {t(`interval${value[0].toUpperCase()}${value.slice(1)}`)}
              </button>
            ))}
          </div>
        </div>
      </div>

      {intervalHint && (
        <p id={hintId} className="-mt-2 mb-3 px-5 text-sm text-muted-foreground">
          {intervalHint}
        </p>
      )}
      <CardContent className="px-2 pb-5 sm:px-5">
        {hasPoints ? (
          <>
            {needsScroll && (
              <p
                id={scrollHintId}
                className="mb-2 flex items-center gap-1.5 px-3 text-sm text-muted-foreground sm:px-0"
              >
                <MoveHorizontal aria-hidden className="size-4 shrink-0" />
                {t('chartScrollHint')}
              </p>
            )}
            <div
              ref={viewport}
              className="w-full touch-pan-x overflow-x-auto overscroll-x-contain pb-2"
              role="region"
              aria-label={t('expenseHistogram')}
              aria-describedby={needsScroll ? scrollHintId : undefined}
              tabIndex={0}
            >
              {/* Reserve the height while hidden. Only mount a chart with a measured width. */}
              <div style={{ height: CHART_HEIGHT }}>
                {viewportWidth > 0 && (
                  <BarChart
                    key={timeAxisKey}
                    width={chartWidth}
                    height={CHART_HEIGHT}
                    data={points}
                    barCategoryGap="20%"
                    barGap={2}
                    margin={{ top: 24, right: 8, left: 4, bottom: 24 }}
                    onClick={(state) => {
                      const point = (
                        state as unknown as {
                          activePayload?: { payload?: ChartPoint }[];
                        }
                      )?.activePayload?.[0]?.payload;
                      if (point)
                        onPeriodSelect?.({ startDate: point.startDate, endDate: point.endDate });
                    }}
                  >
                    <CartesianGrid strokeDasharray="3 3" vertical={false} />
                    <XAxis
                      dataKey="period"
                      tick={{ fontSize: 12, fill: 'hsl(var(--muted-foreground))' }}
                      angle={-35}
                      textAnchor="end"
                      height={54}
                      tickLine={false}
                      axisLine={false}
                    />
                    <YAxis
                      tick={{ fontSize: 12, fill: 'hsl(var(--muted-foreground))' }}
                      width="auto"
                      allowDecimals={metric === 'amount'}
                      tickFormatter={(value) => compactNumber(Number(value), locale)}
                      tickLine={false}
                      axisLine={false}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: 'hsl(var(--popover))',
                        border: '1px solid hsl(var(--border))',
                        borderRadius: 'var(--radius)',
                        color: 'hsl(var(--popover-foreground))',
                      }}
                      labelStyle={{ color: 'hsl(var(--popover-foreground))', fontWeight: 600 }}
                      itemStyle={{ color: 'hsl(var(--popover-foreground))' }}
                      cursor={{ fill: 'hsl(var(--muted) / 0.35)' }}
                      formatter={(value) => [
                        metric === 'amount' ? formatCurrency(Number(value)) : Number(value),
                        t(metric === 'amount' ? 'amountMetric' : 'countMetric'),
                      ]}
                      labelFormatter={(_, payload) => {
                        const point = payload?.[0]?.payload as ChartPoint | undefined;
                        return point
                          ? `${point.startDate}${point.startDate === point.endDate ? '' : ` – ${point.endDate}`}`
                          : '';
                      }}
                    />
                    <Bar dataKey={valueKey} radius={[5, 5, 0, 0]} maxBarSize={20}>
                      {points.map((point) => (
                        <Cell
                          key={periodKey(point)}
                          fill={
                            selectedKey === periodKey(point)
                              ? 'hsl(var(--foreground))'
                              : 'hsl(var(--primary))'
                          }
                        />
                      ))}
                    </Bar>
                  </BarChart>
                )}
              </div>
            </div>
            <div
              ref={dataViewport}
              className="peer mt-2 flex touch-pan-x gap-2 overflow-x-auto overscroll-x-contain pb-1"
              role={onPeriodSelect ? 'toolbar' : 'region'}
              aria-label={t('chartData')}
              aria-describedby={showKeyboardHint ? keyboardHintId : undefined}
              tabIndex={onPeriodSelect ? -1 : 0}
              onKeyDown={onPeriodSelect ? navigatePeriods : undefined}
            >
              <TimelinePoints
                key={timeAxisKey}
                points={points}
                metric={metric}
                formatCurrency={formatCurrency}
                selectedKey={selectedKey}
                onPeriodSelect={onPeriodSelect}
              />
            </div>
            {showKeyboardHint && (
              <p
                id={keyboardHintId}
                className="hidden text-sm text-muted-foreground peer-has-[:focus-visible]:block"
              >
                {t('chartKeyboardHint')}
              </p>
            )}
            {selectedPeriod && (
              <Button
                variant="ghost"
                size="sm"
                className="mt-2"
                onClick={() => onPeriodSelect?.(null)}
              >
                <X size={16} aria-hidden />
                {t('clearChartFilter')}
              </Button>
            )}
          </>
        ) : (
          <div className="py-16 text-center text-muted-foreground">{t('noData')}</div>
        )}
      </CardContent>
    </Card>
  );
}
