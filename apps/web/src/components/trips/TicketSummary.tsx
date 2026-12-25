'use client';

import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import {
  BedDouble,
  Car,
  Clock3,
  Copy,
  MapPin,
  Plane,
  Sparkles,
  Ticket as TicketIcon,
  TrainFront,
  Utensils,
} from 'lucide-react';
import type { Ticket } from '@travel-budget/contracts';
import { ticketCard, type TicketPoint } from '@travel-budget/companion';
import { Button } from '@/components/ui/button';

const icons = {
  flight: Plane,
  hotel: BedDouble,
  car: Car,
  rail: TrainFront,
  attraction: MapPin,
  restaurant: Utensils,
  other: TicketIcon,
};

function Endpoint({
  point,
  right,
  showDate,
}: {
  point: TicketPoint;
  right?: boolean;
  showDate: boolean;
}) {
  const t = useTranslations('ticketDetails');
  return (
    <div className={right ? 'ticket-arrival min-w-0 text-right' : 'min-w-0'}>
      <p className="ticket-label text-base font-bold text-[var(--ticket)]">{point.label}</p>
      {point.time && (
        <p
          className={
            'ticket-time font-semibold leading-tight tracking-tight tabular-nums ' +
            (point.original ? 'text-destructive-text' : '')
          }
        >
          {point.estimated && <span className="sr-only">{t('estimated')} </span>}
          {point.time}
        </p>
      )}
      {point.original && (
        <p className="text-sm text-muted-foreground">
          <span className="sr-only">{t('scheduled')} </span>
          <del>{point.original}</del>
        </p>
      )}
      {point.estimated && (
        <span className="text-xs font-medium text-muted-foreground">{t('estimated')}</span>
      )}
      {showDate && point.date && (
        <p className="ticket-date text-sm tabular-nums text-muted-foreground">{point.date}</p>
      )}
      {point.terminal && (
        <p className="text-sm">
          <span className="sr-only">{t(right ? 'field_toTerminal' : 'field_fromTerminal')} </span>
          {point.terminal}
        </p>
      )}
    </div>
  );
}

function MuseRequest({ ticket, tripId, kind }: { ticket: Ticket; tripId: string; kind: string }) {
  const t = useTranslations('ticketDetails');
  const [status, setStatus] = useState('copyPrompt');
  const request = t('prompt', {
    tripId,
    date: ticket.date!,
    activityId: ticket.activityId,
    kind: t(kind),
    lookup: t('lookup_' + kind),
  });
  return (
    <details className="min-w-0 grow">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-end gap-1.5 text-sm font-medium text-primary">
        <Sparkles aria-hidden className="size-4" />
        {t('muse')}
      </summary>
      <div className="space-y-2 pb-2 text-sm">
        <p>{t('museHelp')}</p>
        <p className="select-all rounded-lg bg-muted p-3 leading-relaxed">{request}</p>
        <Button
          type="button"
          variant="outline"
          className="min-h-11 w-full whitespace-normal"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(request);
              setStatus('promptCopied');
            } catch {
              setStatus('copyManually');
            }
          }}
        >
          <Copy aria-hidden className="size-4" />
          <span aria-live="polite">{t(status)}</span>
        </Button>
      </div>
    </details>
  );
}

export function TicketSummary({
  ticket,
  dayLabel,
  tripId,
  canSuggest,
}: {
  ticket: Ticket;
  dayLabel: string;
  tripId: string;
  canSuggest?: boolean;
}) {
  const t = useTranslations('ticketDetails');
  const locale = useLocale();
  const view = ticketCard(ticket, t);
  const Icon = icons[view.kind];
  const transport = view.kind === 'flight' || view.kind === 'rail';
  const checkedAt = view.checkedAt;
  const asOf = (value: string) =>
    t('asOf', {
      time: new Date(value).toLocaleString(locale === 'jp' ? 'ja' : locale, {
        dateStyle: 'short',
        timeStyle: 'short',
      }),
    });
  const showPrompt = canSuggest && !!ticket.date;
  return (
    <div className="ticket-summary bg-gradient-to-b from-primary/[0.08] to-transparent to-40% px-4 pt-4 [overflow-wrap:anywhere] sm:px-5">
      <header className="pb-2">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-sm">
          <span className="tabular-nums text-muted-foreground">
            {[dayLabel, view.headerTime].filter(Boolean).join(' · ')}
          </span>
          <span className="inline-flex min-w-0 items-center gap-1.5 font-semibold text-[var(--ticket)]">
            <Icon className="size-4 shrink-0" aria-hidden />
            {view.owner || t(view.kind)}
          </span>
        </div>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <h3 className="min-w-0 text-xl font-semibold leading-snug">{view.heading}</h3>
          {view.badge && (
            <span
              className={
                'rounded-md px-2 py-1 text-xs font-semibold ' +
                (view.warning
                  ? 'bg-destructive/10 text-destructive-text'
                  : 'bg-primary/10 text-[var(--ticket)]')
              }
            >
              {view.badge}
            </span>
          )}
        </div>
      </header>
      {view.reservation && (
        <div className="my-3 border-l-2 border-primary pl-3">
          <p className="text-sm font-medium text-[var(--ticket)]">{view.reservation.label}</p>
          <p className="select-text text-2xl font-semibold leading-tight tabular-nums">
            {view.reservation.value}
          </p>
        </div>
      )}
      {(view.left || view.right) && (
        <div className="ticket-route mb-5 mt-3">
          {view.left ? (
            <Endpoint point={view.left} showDate={!transport || view.left.date !== ticket.date} />
          ) : (
            <span />
          )}
          {view.left && view.right && (
            <div className="flex min-w-0 flex-col items-center gap-1 pt-1.5">
              <span className="min-h-4 text-center text-xs text-muted-foreground">
                {view.middle}
              </span>
              <div className="flex w-full items-center gap-1 text-primary" aria-hidden>
                <span className="grow border-t border-dashed border-current/50" />
                <Icon className={'size-5 ' + (view.kind === 'flight' ? 'rotate-45' : '')} />
                <span className="grow border-t border-dashed border-current/50" />
              </div>
            </div>
          )}
          {view.right && (
            <div className="col-start-3">
              <Endpoint
                point={view.right}
                right
                showDate={!transport || view.right.date !== ticket.date}
              />
            </div>
          )}
        </div>
      )}
      {view.kind === 'flight' && (view.left?.time || view.right?.time) && (
        <p className="-mt-2 mb-3 text-center text-xs text-muted-foreground">{t('localTimes')}</p>
      )}
      {view.facts.length > 0 && (
        <dl className="mt-3 grid gap-2 border-t py-3 text-sm">
          {view.facts.map(({ label, value }) => (
            <div key={label} className="flex items-baseline justify-between gap-3">
              <dt className="max-w-[44%] shrink-0 text-muted-foreground">{label}</dt>
              <dd className="min-w-0 select-text text-right font-medium">{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {(checkedAt || showPrompt) && (
        <div className="flex flex-wrap items-center gap-x-2 border-t py-1">
          {checkedAt && (
            <details className="min-w-0 grow">
              <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1.5 text-xs text-muted-foreground underline-offset-4 hover:underline">
                <Clock3 className="size-3.5 shrink-0" aria-hidden />
                {asOf(checkedAt)}
              </summary>
              <p className="text-sm font-medium">{t('source')}</p>
              {view.sources.map((item, index) => (
                <div key={index} className="mb-2 grid gap-1 text-xs text-muted-foreground">
                  <a
                    href={item.url}
                    target="_blank"
                    rel="noopener noreferrer nofollow"
                    className="flex min-h-11 items-center text-primary underline"
                  >
                    {item.url}
                  </a>
                  <span>
                    {asOf(item.checkedAt)} ·{' '}
                    {item.fields.map((key) => t('field_' + key)).join(' · ')}
                  </span>
                </div>
              ))}
            </details>
          )}
          {showPrompt && <MuseRequest ticket={ticket} tripId={tripId} kind={view.kind} />}
        </div>
      )}
      {!checkedAt && !showPrompt && !view.facts.length && <div className="h-3" />}
    </div>
  );
}
