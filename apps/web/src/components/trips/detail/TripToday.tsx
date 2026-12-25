'use client';

import { useMemo } from 'react';
import { ChevronDown, ChevronRight, ReceiptText, Ticket } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { budgetPace, todayItinerary, type TodayEntry } from '@travel-budget/contracts';
import { TravelLeg } from '../TravelLeg';
import { useBudgetSnapshot, useOpenBudget } from '../space/TripSpaceContext';
import { BudgetPacePanel } from '../space/BudgetPacePanel';
import { formatCurrency } from '@/constants/currencies';
import { activityAnchorId } from '@/lib/itineraryContinuations';
import { journeyDays } from '@/lib/journeyDays';
import { localDateKey } from '@/lib/tripStatus';
import type { ItineraryDay, Trip } from '@/types';
import { Button } from '@/components/ui/button';
import { useLedgerCurrency } from '@/components/trips/space/LedgerCurrency';
import { TicketThumb } from './ReceiptAttachments';

interface Props {
  now: Date;
  trip: Trip;
  days: ItineraryDay[];
  todaySpent?: number;
  budgetTotal: number | null;
  mySpent: number;
  onAddExpense: () => void;
}

export function TripToday({
  now,
  trip,
  days,
  todaySpent,
  budgetTotal,
  mySpent,
  onAddExpense,
}: Props) {
  const t = useTranslations('trip.context.todayMode');
  const travel = useTranslations('travelTime');
  const context = useTranslations('trip.context');
  const locale = useLocale();
  const unit = useLedgerCurrency();
  const money = (value: number) => formatCurrency(value, unit, locale);
  const date = localDateKey(now);
  const budget = useTranslations('budget');
  const snapshot = useBudgetSnapshot();
  const openBudget = useOpenBudget();
  const time = now.toTimeString().slice(0, 5);
  const view = useMemo(
    () =>
      todayItinerary(
        {
          startDate: trip.start_date?.slice(0, 10) ?? null,
          endDate: trip.end_date?.slice(0, 10) ?? null,
          days: journeyDays(days),
        },
        date,
        time
      ),
    [date, time, days, trip.start_date, trip.end_date]
  );
  if (!view) return null;
  const personal =
    snapshot?.tripId === trip.id &&
    snapshot.day === date &&
    snapshot.spent === mySpent &&
    snapshot.total === budgetTotal
      ? snapshot
      : null;
  const { remaining, calendar } = budgetPace({
    total: budgetTotal,
    spent: mySpent,
    day: date,
    startDate: trip.start_date?.slice(0, 10) ?? null,
    endDate: trip.end_date?.slice(0, 10) ?? null,
  });
  const featured = view.next ?? view.active ?? view.untimed;
  const heading = t('heading', { day: view.dayNumber });
  const entryLink = (entry: TodayEntry, showDay = false) => {
    const prefix = entry.continuation
      ? t('continuing', { day: entry.dayNumber })
      : [showDay ? t('day', { day: entry.dayNumber }) : null, entry.activity.time ?? t('untimed')]
          .filter(Boolean)
          .join(' · ');
    const anchor = activityAnchorId(entry.dayId, entry.activity.id);
    return (
      <a
        href={'#' + anchor}
        className="inline-flex min-h-11 min-w-0 flex-wrap items-center gap-x-2 text-left text-sm hover:underline [overflow-wrap:anywhere]"
        onClick={(event) => {
          const row = document.getElementById(anchor);
          if (!row || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          row.scrollIntoView({ block: 'center' });
          row.focus({ preventScroll: true });
        }}
      >
        <span className="font-medium tabular-nums text-primary">{prefix}</span>
        <span>{entry.activity.title}</span>
      </a>
    );
  };
  return (
    <section aria-label={heading} className="mt-2 space-y-2 border-t pt-3" data-testid="trip-today">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold">{heading}</h2>
        <Button
          size="sm"
          className="h-auto min-h-11 max-w-full whitespace-normal [overflow-wrap:anywhere]"
          onClick={onAddExpense}
        >
          <ReceiptText aria-hidden className="h-4 w-4" />
          {context('quickExpense')}
        </Button>
      </div>
      {featured ? (
        <div className="flex min-w-0 flex-wrap items-center gap-x-3">
          <span className="text-sm font-medium text-muted-foreground">
            {t(
              featured.state === 'active'
                ? 'active'
                : featured.state === 'untimed'
                  ? 'plan'
                  : 'next'
            )}
          </span>
          {entryLink(featured)}
          <TravelLeg connection={view.connections.get(featured.activity.id)} />
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          {t(view.schedule.length ? 'done' : 'empty')}
        </p>
      )}
      <div className="rounded-xl border bg-[var(--travel-surface)] px-3">
        <div className="relative flex items-center gap-2">
          <dl className="grid min-w-0 grow grid-cols-[repeat(auto-fit,minmax(min(100%,7rem),1fr))] gap-x-3 gap-y-2 py-3 text-sm tabular-nums [overflow-wrap:anywhere]">
            {todaySpent !== undefined && (
              <div>
                <dt className="text-xs text-muted-foreground">{t('spent')}</dt>
                <dd className="font-semibold">{money(todaySpent)}</dd>
              </div>
            )}
            {personal && (
              <div>
                <dt className="text-xs text-muted-foreground">{budget('paceToday')}</dt>
                <dd className="font-semibold">{money(personal.todaySpent)}</dd>
              </div>
            )}
            <div>
              <dt className="text-xs text-muted-foreground">
                {t(remaining !== null && remaining < 0 ? 'over' : 'remaining')}
              </dt>
              <dd
                className={
                  'font-semibold ' +
                  (remaining !== null && remaining < 0 ? 'text-destructive-text' : '')
                }
              >
                {remaining === null ? t('noBudget') : money(Math.abs(remaining))}
              </dd>
            </div>
            {calendar?.perDay != null && (
              <div>
                <dt className="text-xs text-muted-foreground">{budget('paceDaily')}</dt>
                <dd className="text-base font-bold text-[var(--ticket)]">
                  {money(calendar.perDay)}
                </dd>
                <dd className="text-xs text-muted-foreground">
                  {budget('paceDays', { count: calendar.daysLeft })}
                </dd>
              </div>
            )}
          </dl>
          {openBudget && (
            <button
              type="button"
              className="text-[var(--ticket)] after:absolute after:inset-0 after:rounded-lg focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring"
              aria-label={budget('title')}
              aria-haspopup="dialog"
              onClick={() => openBudget()}
            >
              <ChevronRight aria-hidden className="size-5" />
            </button>
          )}
        </div>
        {personal && <BudgetPacePanel row={personal} compact />}
      </div>
      {view.tickets.length > 0 && (
        <details className="group rounded-lg border px-3">
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 py-2 text-sm">
            <Ticket aria-hidden className="h-4 w-4 shrink-0 text-primary" />
            <span className="min-w-0 grow [overflow-wrap:anywhere]">
              <span className="block font-medium">
                {t('bookings')} · {view.tickets.length}
              </span>
              <span className="block text-xs text-muted-foreground group-open:hidden">
                {[
                  t('day', { day: view.tickets[0].dayNumber }),
                  view.tickets[0].activity.time,
                  view.tickets[0].activity.title,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </span>
            <ChevronDown aria-hidden className="h-4 w-4 shrink-0 group-open:rotate-180" />
          </summary>
          <ul className="divide-y border-t">
            {view.tickets.map((entry) => (
              <li key={entry.activity.id} className="pb-2">
                {entryLink(entry, true)}
                {entry.activity.confirmationCode && (
                  <p className="select-text text-sm [overflow-wrap:anywhere]">
                    {t('code')} ·{' '}
                    <span className="font-mono">{entry.activity.confirmationCode}</span>
                  </p>
                )}
                {entry.activity.attachments.length > 0 && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    {entry.activity.attachments.map((attachment) => (
                      <TicketThumb key={attachment.key} tripId={trip.id} attachment={attachment} />
                    ))}
                  </div>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
      {view.dayId && (
        <div className="flex flex-wrap items-start justify-between gap-x-3">
          {view.schedule.length > 0 && (
            <details className="min-w-0 grow">
              <summary className="min-h-11 cursor-pointer py-3 text-sm font-medium [overflow-wrap:anywhere]">
                {travel('timeline')} · {view.schedule.length}
              </summary>
              <ol className="ml-2 border-l-2 border-primary/25">
                {view.schedule.map((entry) => (
                  <li key={entry.activity.id} className="relative mb-1 pl-4">
                    <TravelLeg connection={view.connections.get(entry.activity.id)} />
                    <div
                      className={
                        'relative rounded-xl px-2 ' +
                        (entry === featured
                          ? 'bg-[var(--travel-surface)] ring-1 ring-primary/30'
                          : '')
                      }
                    >
                      <span
                        aria-hidden
                        className={
                          'absolute -left-[1.43rem] top-4 size-3 rounded-full border-2 border-primary ring-4 ring-background ' +
                          (entry === featured ? 'bg-primary' : 'bg-background')
                        }
                      />
                      {entryLink(entry)}
                    </div>
                  </li>
                ))}
              </ol>
            </details>
          )}
          <Button
            variant="outline"
            className="h-auto min-h-11 max-w-full whitespace-normal [overflow-wrap:anywhere]"
            asChild
          >
            <a href={'#itinerary-day-' + view.dayNumber}>{context('viewToday')}</a>
          </Button>
        </div>
      )}
    </section>
  );
}
