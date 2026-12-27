'use client';
import { useLedgerCurrency } from '@/components/trips/space/LedgerCurrency';

import { useTranslations, useLocale } from 'next-intl';
import { Users, CalendarDays, TrendingUp } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { TripStatsData } from '@/types';
import { formatCurrency as formatMoney } from '@/constants/currencies';
import { dateFromLocalDateKey } from '@/lib/tripStatus';
import { dayHeading } from '@/lib/itineraryDayTitle';
import { intlLocale } from '@/lib/relativeTime';
import StatsSummaryCard from './StatsSummaryCard';
import CategoryStats from './CategoryStats';
import TagStats from './TagStats';
import ExpenseHistogram from './ExpenseHistogram';
import MemberSpendRanking from './MemberSpendRanking';
import DailySpendCard from './DailySpendCard';
import { Card, CardContent } from '@/components/ui/card';

interface TripStatsViewProps {
  stats: TripStatsData;
}

function MetricTile({
  icon: Icon,
  label,
  value,
  note,
}: {
  icon: LucideIcon;
  label: string;
  value: string;
  note?: string;
}) {
  return (
    <Card className="min-w-0 flex-[1_1_6.5rem] last:flex-[1.4_1_10rem]">
      <CardContent className="flex h-full flex-col justify-center gap-1 px-3 py-4">
        <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <Icon className="shrink-0" size={14} aria-hidden />
          {label}
        </div>
        <div className="text-2xl font-bold tracking-tight tabular-nums">{value}</div>
        {note && <div className="text-xs text-muted-foreground">{note}</div>}
      </CardContent>
    </Card>
  );
}

/**
 * 群組統計呈現層（全團）：總額 + 成員/天數/平均每人每日，付款排行，及重用既有的
 * 趨勢圖（ExpenseHistogram）與分類統計（CategoryStats）。資料來自 computeTripStats。
 */
export default function TripStatsView({ stats }: TripStatsViewProps) {
  const contextBase = useLedgerCurrency();
  const baseCurrency = stats.ledger?.baseCurrency ?? contextBase;
  const t = useTranslations('stats');
  const tCategory = useTranslations('category');
  const locale = useLocale();

  const solo = stats.memberCount === 1;
  const repeatAverage = solo && stats.avgPerPersonPerDay === stats.totalAmount;
  const showRanking =
    !solo ||
    stats.memberSpends.some(
      (row) => row.paid !== stats.totalAmount || row.share !== stats.totalAmount
    );
  const daysNote = stats.dayCountSource === 'expenseDates' ? t('daysFromExpenseDates') : undefined;
  // An itinerary day and a payment date can differ. Fold each independently,
  // and never discard an unlinked bucket or a day with no recorded spend.
  const day = stats.dailySpend.length === 1 ? stats.dailySpend[0] : undefined;
  const dayLabel =
    solo &&
    day?.dayId &&
    day.dayNumber != null &&
    day.count > 0 &&
    day.total === stats.totalAmount &&
    day.count === stats.totalExpenses
      ? dayHeading(t('dayLabel', { dayNumber: day.dayNumber }), day.title)
      : undefined;
  const showDays = stats.dailySpend.length > 0 && !dayLabel;
  const firstDate = stats.categoryStats[0]?.details[0]?.date;
  const onePaymentDate =
    solo &&
    firstDate &&
    stats.categoryStats.every(({ details }) => details.every(({ date }) => date === firstDate));
  const formatCurrency = (amount: number) => formatMoney(amount, baseCurrency, locale);

  const formatDate = (date: string) =>
    dateFromLocalDateKey(date)?.toLocaleDateString(intlLocale(locale)) ?? date;

  const histogram = (
    <ExpenseHistogram
      categoryStats={stats.categoryStats}
      startDate=""
      endDate=""
      formatCurrency={formatCurrency}
      t={t}
      locale={locale}
      cardGradient=""
      hint={t('trendByPaymentDate')}
    />
  );

  return (
    <div className="[overflow-wrap:anywhere]">
      {/* 總額 + 成員/天數/平均每人每日 */}
      <div className={repeatAverage ? 'mb-4' : 'mb-6 grid grid-cols-1 gap-4 md:grid-cols-12'}>
        <div className="md:col-span-5">
          <StatsSummaryCard
            totalAmount={stats.totalAmount}
            totalExpenses={stats.totalExpenses}
            formatCurrency={formatCurrency}
            t={t}
          >
            {repeatAverage && stats.dayCount > 0 && (
              <div className="mt-2 flex flex-wrap items-center gap-x-2 text-sm">
                <CalendarDays size={14} aria-hidden />
                <span>
                  {t('days')} {stats.dayCount}
                </span>
                {daysNote && <span>{daysNote}</span>}
              </div>
            )}
            {dayLabel && <div className="mt-1 text-sm">{dayLabel}</div>}
          </StatsSummaryCard>
        </div>
        {!repeatAverage && (
          <div className="flex flex-wrap gap-3 md:col-span-7">
            {!solo && (
              <MetricTile icon={Users} label={t('members')} value={String(stats.memberCount)} />
            )}
            <MetricTile
              icon={CalendarDays}
              label={t('days')}
              value={String(stats.dayCount)}
              note={daysNote}
            />
            {stats.dayCount > 0 && (
              <MetricTile
                icon={TrendingUp}
                label={t(solo ? 'soloDailyAverage' : 'avgPerPersonPerDay')}
                value={formatCurrency(stats.avgPerPersonPerDay)}
              />
            )}
          </div>
        )}
      </div>

      {/* 付款排行 + 每日花費（按行程日聚合，與按付款日的趨勢圖分別標示；無行程日時 DailySpendCard 不渲染） */}
      {(showRanking || showDays) && (
        <div
          className={`mb-6 grid grid-cols-1 gap-6 ${showRanking && showDays ? 'lg:grid-cols-2' : ''}`}
        >
          {showRanking && (
            <MemberSpendRanking memberSpends={stats.memberSpends} formatCurrency={formatCurrency} />
          )}
          {showDays && (
            <DailySpendCard dailySpend={stats.dailySpend} formatCurrency={formatCurrency} />
          )}
        </div>
      )}

      {/* Keep any actual itinerary days above, including days with no entries. */}
      {stats.totalExpenses === 0 ? (
        <div className="space-y-1 rounded-xl border border-dashed bg-muted/30 px-4 py-6 text-center">
          <h2 className="font-semibold">{t('emptyTripTitle')}</h2>
          <p className="text-sm text-muted-foreground">{t('emptyTripDescription')}</p>
        </div>
      ) : (
        <div className={onePaymentDate ? 'space-y-4' : 'grid grid-cols-1 gap-6 lg:grid-cols-2'}>
          {onePaymentDate ? (
            <details className="rounded-xl border">
              <summary className="min-h-11 cursor-pointer rounded-xl px-4 py-3 text-sm font-medium">
                {t('expenseHistogram')} · <time dateTime={firstDate}>{formatDate(firstDate)}</time>
              </summary>
              {histogram}
            </details>
          ) : (
            <div>{histogram}</div>
          )}
          <div>
            <CategoryStats
              categoryStats={stats.categoryStats}
              formatCurrency={formatCurrency}
              formatDate={formatDate}
              t={t}
              tCategory={tCategory}
              cardGradient=""
            />
          </div>
        </div>
      )}

      {stats.tagStats.length > 0 && (
        <TagStats
          tagStats={stats.tagStats}
          formatCurrency={formatCurrency}
          formatDate={formatDate}
          t={t}
        />
      )}
    </div>
  );
}
