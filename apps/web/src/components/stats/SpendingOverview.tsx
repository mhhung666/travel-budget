'use client';

import { useLocale, useTranslations } from 'next-intl';
import { TravelIcon } from '@/components/TravelIcon';
import { formatCurrency } from '@/constants/currencies';
import type { StatsData } from '@/types';

// Size long amounts against their own column. Allow 0.62em per tabular
// digit, retaining a readable floor and the full precision of the ledger.
function amountSize(value: string, maxRem: number) {
  const width = Math.max(1, value.length * 0.62);
  return { fontSize: `clamp(0.8125rem, ${100 / width}cqi, ${maxRem}rem)` };
}

/** The prominent amount and the comparison always describe the complete date range. */
export function SpendingOverview({
  stats,
  currency,
  formatDate,
}: {
  stats: StatsData;
  currency: string;
  formatDate: (date: string) => string;
}) {
  const t = useTranslations('stats');
  const tr = useTranslations('reportCurrency');
  const locale = useLocale();
  const { report, totalAmount, comparison, averagePerDay, averagePerTrip } = stats;
  const incomplete = report && report.status !== 'complete';
  const money = (amount: number, estimated = report?.estimated) =>
    (estimated ? '≈ ' : '') + formatCurrency(amount, currency, locale);
  const total = totalAmount === null ? tr('waiting') : money(totalAmount);
  const prior =
    !incomplete && totalAmount !== null && comparison && comparison.totalAmount > 0
      ? comparison
      : null;
  const delta = prior && totalAmount !== null ? totalAmount / prior.totalAmount - 1 : 0;
  const percent = new Intl.NumberFormat(locale === 'jp' ? 'ja' : locale, {
    style: 'percent',
    maximumFractionDigits: 1,
  }).format(Math.abs(delta));
  const metrics = [
    ...(incomplete
      ? [{ label: tr('included'), value: report.includedCount + ' / ' + report.totalCount }]
      : [
          {
            label: t('averagePerTrip'),
            value: averagePerTrip === null ? '—' : money(averagePerTrip),
          },
          ...(averagePerDay != null
            ? [
                {
                  label: t('dayAverage'),
                  value: money(averagePerDay),
                  hint: t('spendingDays', { count: stats.spendingDays ?? 0 }),
                },
              ]
            : []),
        ]),
    {
      label: t('tripCount'),
      value: t('tripCountValue', { count: stats.tripCount }),
      hint: t('tripCountHint'),
    },
    { label: t('expenseTotal'), value: t('expenseCount', { count: stats.totalExpenses }) },
  ];
  return (
    <section
      aria-label={t('statsSummary')}
      className="mb-3 grid overflow-hidden rounded-2xl border bg-card lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]"
    >
      <div className="relative isolate flex min-w-0 flex-col justify-center overflow-hidden bg-[linear-gradient(108deg,var(--pass-ink)_20%,var(--pass-wash))] px-[min(1.25rem,5vw)] py-5 text-[var(--pass-text)] [container-type:inline-size] sm:p-7">
        <svg
          className="pointer-events-none absolute top-0 right-0 -z-10 h-full max-w-full text-[var(--pass-muted)] opacity-20"
          viewBox="0 0 280 184"
          fill="none"
          aria-hidden="true"
          focusable="false"
        >
          <circle cx="223" cy="64" r="99" stroke="currentColor" />
          <circle cx="223" cy="64" r="121" stroke="currentColor" strokeDasharray="2 6" />
          <path
            d="M10 192C70 108 102 168 157 82S256 74 287 -5"
            stroke="currentColor"
            strokeDasharray="5 6"
            strokeWidth="2"
          />
          <circle cx="157" cy="82" r="5" fill="currentColor" />
        </svg>
        <div className="flex items-center gap-2 text-sm font-medium text-[var(--pass-muted)]">
          <TravelIcon name="stats" size={23} accent="active" />
          {incomplete ? tr('subtotal') : report ? tr('myShare') : t('totalSpent')}
          <span className="ml-auto rounded border border-white/25 px-2 py-0.5 text-xs tracking-widest">
            {currency}
          </span>
        </div>
        <p
          className="mt-3 text-3xl font-semibold tracking-tight tabular-nums [overflow-wrap:anywhere] sm:text-4xl"
          style={totalAmount === null ? undefined : amountSize(total, 2.25)}
        >
          {total}
        </p>
        {prior ? (
          <div className="mt-3 space-y-1 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-md bg-white/15 px-2 py-1 font-medium">
                {delta === 0
                  ? t('unchanged')
                  : t(delta > 0 ? 'changeUp' : 'changeDown', {
                      value: Math.abs(delta) < 0.0005 ? '<0.1%' : percent,
                    })}
              </span>
              <span className="min-w-0 [overflow-wrap:anywhere]">
                {t('lastYearShare', { amount: money(prior.totalAmount, prior.estimated) })}
              </span>
            </div>
            <p className="text-xs text-[var(--pass-muted)]">
              {t('periodDates', {
                start: formatDate(prior.startDate),
                end: formatDate(prior.endDate),
              })}
            </p>
          </div>
        ) : (
          stats.endDate && (
            <p className="mt-3 text-xs text-[var(--pass-muted)]">
              {t('toDate', { date: formatDate(stats.endDate) })}
            </p>
          )
        )}
      </div>
      <dl className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,9rem),1fr))] content-center gap-x-5 gap-y-5 px-[min(1.25rem,5vw)] py-5 sm:grid-cols-2 sm:p-7">
        {metrics.map((metric) => (
          <div key={metric.label} className="min-w-0 [container-type:inline-size]">
            <dt className="text-sm text-muted-foreground">{metric.label}</dt>
            <dd
              className="mt-1 text-xl font-semibold tracking-tight tabular-nums [overflow-wrap:anywhere]"
              style={amountSize(metric.value, 1.25)}
            >
              {metric.value}
            </dd>
            {'hint' in metric && <dd className="text-xs text-muted-foreground">{metric.hint}</dd>}
          </div>
        ))}
      </dl>
    </section>
  );
}
