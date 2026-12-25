'use client';

import { budgetPace, usedBudgetPercent, type PersonalBudget } from '@travel-budget/contracts';
import { ChevronDown } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { formatCurrency } from '@/constants/currencies';
import { tripEstimate } from '../tripCardFormat';
import { useBudgetSnapshot } from './TripSpaceContext';

function Amount({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-wrap justify-between gap-x-3 gap-y-0.5">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="font-semibold tabular-nums">{value}</dd>
    </div>
  );
}

export function SavedBudgetPace() {
  const row = useBudgetSnapshot();
  if (!row || row.total === null) return null;
  return <BudgetPacePanel row={row} />;
}

/** Display the last saved ledger only. Changes in the budget form never affect this estimate. */
export function BudgetPacePanel({
  row,
  compact = false,
}: {
  row: PersonalBudget;
  compact?: boolean;
}) {
  const t = useTranslations('budget');
  const locale = useLocale();
  const { status, ratio, calendar, remaining } = budgetPace(row);
  const ledger = row.ledger.baseCurrency;
  const money = (value: number) => formatCurrency(value, ledger, locale);
  const { display } = row;
  const reference = display?.reference;
  const warning =
    status === 'near'
      ? t('paceNear')
      : status === 'over'
        ? t('paceOver')
        : status === 'used'
          ? t('paceUsed')
          : null;
  const forecast = calendar?.forecast;
  const showDetails = !!display || forecast != null || !compact;
  if (row.total === null) return null;
  const summary = (
    <>
      <span className="flex flex-wrap items-center gap-x-3 gap-y-1 font-medium">
        <span>{t('paceTitle')}</span>
        {warning && (
          <strong
            className={
              status === 'near'
                ? 'text-xs text-[var(--travel-gold)]'
                : 'text-xs text-destructive-text'
            }
          >
            {warning}
          </strong>
        )}
      </span>
      {ratio !== null && (
        <span className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-xs tabular-nums">
          <span
            className={`font-semibold ${status === 'over' ? 'text-destructive-text' : 'text-[var(--ticket)]'}`}
          >
            {t('paceUsage', { percent: usedBudgetPercent(ratio) })}
          </span>
          {calendar && (
            <span className="text-muted-foreground">
              {t('paceTime', { elapsed: calendar.elapsed, duration: calendar.duration })}
            </span>
          )}
        </span>
      )}
      {ratio !== null && (
        <span aria-hidden className="relative block h-1.5 rounded-full bg-muted">
          <span
            className={`block h-full rounded-full ${status === 'over' ? 'bg-destructive-text' : 'bg-[var(--ticket)]'}`}
            style={{ width: Math.min(1, ratio) * 100 + '%' }}
          />
          {calendar && (
            <span
              className="absolute -top-0.5 h-2.5 w-0.5 -translate-x-1/2 rounded bg-foreground ring-1 ring-card"
              style={{ left: (calendar.elapsed / calendar.duration) * 100 + '%' }}
            />
          )}
        </span>
      )}
      {!compact && calendar?.perDay != null && (
        <span className="flex flex-wrap justify-between gap-x-2 text-xs">
          <span>
            {t('paceDaily')} ·{' '}
            {t(calendar.active ? 'paceDays' : 'paceBefore', { count: calendar.daysLeft })}
          </span>
          <strong className="tabular-nums">{money(calendar.perDay)}</strong>
        </span>
      )}
    </>
  );
  const classes =
    'min-w-0 text-sm [overflow-wrap:anywhere] ' +
    (compact ? 'border-t border-dashed' : 'rounded-xl border bg-card px-3');
  if (!showDetails)
    return (
      <div className={classes}>
        <div className="space-y-2 py-3">{summary}</div>
      </div>
    );
  return (
    <details className={'group ' + classes} data-testid="budget-pace">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-3 py-3">
        <span className="flex min-w-0 grow flex-col gap-2">{summary}</span>
        <ChevronDown className="size-4 shrink-0 group-open:rotate-180" aria-hidden />
      </summary>
      <div className="space-y-3 border-t border-dashed py-3">
        {!compact && remaining !== null && row.total !== null && (
          <dl className="space-y-1">
            <Amount label={t('totalSpent')} value={money(row.spent)} />
            <Amount label={t('paceTotal')} value={money(row.total)} />
            <Amount
              label={t(remaining < 0 ? 'paceExcess' : 'paceRemaining')}
              value={money(Math.abs(remaining))}
            />
          </dl>
        )}
        {forecast != null && (
          <div className="space-y-1">
            <dl>
              <Amount label={t('paceProjection')} value={'≈ ' + money(forecast)} />
            </dl>
            <p className="text-xs text-muted-foreground">{t('paceNote')}</p>
          </div>
        )}
        {display && (
          <div className="space-y-1">
            <p className="font-semibold text-[var(--ticket)]">{display.currency}</p>
            <dl className="space-y-1">
              {display.spent !== null && (
                <Amount
                  label={t('paceHistorical')}
                  value={tripEstimate(display.spent, display.currency, locale)}
                />
              )}
              {reference && (
                <>
                  <Amount
                    label={t('paceTotal')}
                    value={tripEstimate(reference.total, display.currency, locale)}
                  />
                  <Amount
                    label={t(remaining != null && remaining < 0 ? 'paceExcess' : 'paceRemaining')}
                    value={tripEstimate(Math.abs(reference.remaining), display.currency, locale)}
                  />
                </>
              )}
            </dl>
            {reference && (
              <p className="text-xs text-muted-foreground">
                {t('paceRate', { date: reference.date, ledger })}
              </p>
            )}
            {(display.spent === null || (row.total !== null && !reference)) && (
              <p className="text-xs text-muted-foreground">{t('paceUnavailable')}</p>
            )}
          </div>
        )}
      </div>
    </details>
  );
}
