'use client';

import { useLocale, useTranslations } from 'next-intl';
import { ArrowRight, Coins, RefreshCcw, X } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { ROUTES } from '@/constants/routes';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import { Button } from '@/components/ui/button';
import { formatCurrency, getCurrencySymbol } from '@/constants/currencies';
import type { ExpenseDetail, PersonalReport } from '@/types';

type ReportProps = {
  report?: PersonalReport;
  baseCurrency?: string;
  onLedgerChange?: (currency?: string) => void;
  onRetry: () => void;
  loading: boolean;
};

function ledgerAmount(amount: number, code: string, locale: string) {
  const formatted = formatCurrency(amount, code, locale);
  return getCurrencySymbol(code) === code ? formatted : `${code} · ${formatted}`;
}

/** Exact ledger totals stay available for reconciliation without a second default currency picker. */
export function ReportCurrency({
  report,
  baseCurrency,
  onLedgerChange,
  onRetry,
  loading,
}: ReportProps) {
  const t = useTranslations('reportCurrency');
  const locale = useLocale();
  const online = useOnlineStatus();
  if (baseCurrency)
    return (
      <Button
        type="button"
        variant="outline"
        className="max-w-full self-start whitespace-normal"
        onClick={() => onLedgerChange?.()}
      >
        {t('onlyLedger', { currency: baseCurrency })} · {t('allTrips')}{' '}
        <X className="size-4" aria-hidden />
      </Button>
    );
  if (!report) return null;
  const { displayCurrency, status, byCurrency } = report;
  const showGroups = byCurrency.some((group) => group.currency !== displayCurrency);
  const waiting = byCurrency
    .filter((group) => group.pendingCount > 0)
    .map((group) => ledgerAmount(group.pendingAmount, group.currency, locale))
    .join(' · ');
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <Link
          href={ROUTES.SETTINGS_CURRENCY}
          className="inline-flex min-h-11 items-center gap-2 text-sm font-medium text-primary hover:underline"
        >
          <Coins className="size-4" aria-hidden />
          {t('inCurrency', { currency: displayCurrency })}
        </Link>
        {report.estimated && (
          <span className="text-xs text-muted-foreground">{t('estimated')}</span>
        )}
      </div>
      {!online && (
        <p className="text-xs text-muted-foreground">
          {t('cached', {
            date: new Date(report.ratesAsOf).toLocaleString(locale === 'jp' ? 'ja' : locale),
          })}
        </p>
      )}
      {status !== 'complete' && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-muted/40 p-3 text-sm"
        >
          <div className="min-w-0 flex-1 basis-56 break-words">
            <p className="font-medium">{t('pending', { amounts: waiting })}</p>
            <p className="mt-1 text-muted-foreground">{t('limited')}</p>
          </div>
          <Button size="sm" variant="outline" disabled={!online || loading} onClick={onRetry}>
            <RefreshCcw className="size-4" aria-hidden />
            {t('refresh')}
          </Button>
        </div>
      )}
      {showGroups && (
        <details className="rounded-xl border px-4 text-sm">
          <summary className="min-h-11 cursor-pointer py-3 font-medium">{t('byLedger')}</summary>
          <ul className="divide-y">
            {byCurrency.map((group) => (
              <li
                key={group.currency}
                className="flex flex-wrap items-center justify-between gap-2 py-2"
              >
                <span className="break-words tabular-nums">
                  {ledgerAmount(group.amount, group.currency, locale)}
                </span>
                {onLedgerChange && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="text-primary"
                    onClick={() => onLedgerChange(group.currency)}
                  >
                    {t('onlyLedger', { currency: group.currency })}
                    <ArrowRight className="size-4" aria-hidden />
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

export function ReportExpenseAmount({
  detail,
  currency,
}: {
  detail: ExpenseDetail;
  currency: string;
}) {
  const t = useTranslations('reportCurrency');
  const locale = useLocale();
  const source = detail.ledger?.baseCurrency ?? currency;
  const price = detail.conversion;
  if (!price || source === currency)
    return (
      <span className="break-words text-sm font-semibold tabular-nums">
        {formatCurrency(detail.amount, source, locale)}
      </span>
    );
  return (
    <span className="min-w-0 break-words text-right tabular-nums">
      <span className="block text-sm font-semibold">
        {price.displayAmount === null
          ? t(price.unavailableReason === 'future' ? 'future' : 'waiting')
          : (detail.amount ? '≈ ' : '') + formatCurrency(price.displayAmount, currency, locale)}
      </span>
      <span className="block text-xs text-muted-foreground">
        {ledgerAmount(detail.amount, source, locale)}
      </span>
      {price.quoteDate && price.rate !== null && (
        <span className="block text-xs text-muted-foreground">
          {t('quote', {
            date: price.quoteDate,
            from: source,
            to: currency,
            rate: new Intl.NumberFormat(locale === 'jp' ? 'ja' : locale, {
              maximumSignificantDigits: 7,
            }).format(price.rate),
          })}
        </span>
      )}
    </span>
  );
}
