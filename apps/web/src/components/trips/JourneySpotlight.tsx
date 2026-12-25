'use client';

import { useQuery } from '@tanstack/react-query';
import { ChevronRight, ListChecks, ReceiptText } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import {
  activityExpenseDefaults,
  budgetPace,
  featuredJourney,
  itineraryActivityTiming,
  journeyStop,
  type ActivityExpenseDefaults,
  type Journey,
} from '@travel-budget/contracts';
import { TicketWalletButton } from './TicketWallet';
import { getItinerary } from '@/actions';
import { Link } from '@/i18n/navigation';
import { ROUTES } from '@/constants/routes';
import { formatCurrency } from '@/constants/currencies';
import { useLocalMinute } from '@/hooks/useLocalMinute';
import { useCurrentUser } from '@/hooks/queries/useTripQueries';
import { unwrapActionResult } from '@/lib/actionQuery';
import { localDateKey } from '@/lib/tripStatus';
import { journeyDays } from '@/lib/journeyDays';
import type { TripWithMembers } from '@/types';
import { Button } from '@/components/ui/button';
import { usePersonalBudget } from './space/usePersonalBudget';
import { TravelLeg } from './TravelLeg';
import { TravelPass } from './TravelPass';

type Props = {
  trips: TripWithMembers[];
  version: number;
  online: boolean;
  onOpenTrip?: (code: string) => void;
  onRecord: (trip: TripWithMembers, activity?: ActivityExpenseDefaults) => void;
};

export function JourneySpotlight({ trips, ...props }: Props) {
  const now = useLocalMinute();
  const journey = featuredJourney(
    trips,
    (trip) => ({
      startDate: trip.start_date,
      endDate: trip.end_date,
      archived: trip.archived_at != null,
    }),
    localDateKey(now)
  );
  if (!journey || !journey.trip.ledger) return null;
  return <Pass key={journey.trip.id} {...props} now={now} journey={journey} />;
}

function Pass({
  journey,
  now,
  version,
  online,
  onOpenTrip,
  onRecord,
}: Omit<Props, 'trips'> & {
  journey: Journey<TripWithMembers>;
  now: Date;
}) {
  const t = useTranslations('journey');
  const today = useTranslations('trip.context.todayMode');
  const list = useTranslations('trips.card');
  const locale = useLocale();
  const { trip, phase, day, days } = journey;
  const unit = trip.ledger!.baseCurrency;
  const money = (amount: number) => formatCurrency(Math.abs(amount), unit, locale);
  const ongoing = phase === 'ongoing';
  const past = phase === 'past';
  const profile = useCurrentUser(online && !past);
  const enabled = online && !past && !!profile.data && !profile.isError;
  // No public fallback and no persistent copy of the member itinerary on the list.
  const query = useQuery({
    queryKey: ['journey-pass', profile.data?.id, trip.id, version],
    queryFn: async () => journeyDays(unwrapActionResult(await getItinerary(trip.id))),
    enabled,
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: 'always',
  });
  const personal = usePersonalBudget(
    enabled && ongoing && !query.isError ? trip : undefined,
    version
  );
  const stop =
    enabled && query.data && !query.isError && !query.isFetching
      ? journeyStop(journey, query.data, localDateKey(now), now.toTimeString().slice(0, 5))
      : null;
  const entry = stop?.entry;
  const ticket = stop?.ticket;
  const balance = !trip.my_balance
    ? list('noBalance')
    : list(trip.my_balance > 0 ? 'receive' : 'pay');
  const label = past
    ? t('past')
    : !ongoing
      ? t('upcoming')
      : stop?.wait != null
        ? t('next') + ' · ' + (stop.wait ? t('soon', { minutes: stop.wait }) : t('now'))
        : entry?.state === 'active'
          ? today('active')
          : t('today');
  const value = past
    ? trip.my_balance
      ? money(trip.my_balance)
      : null
    : !ongoing
      ? t('countdown', { days: 1 - day })
      : entry?.continuation
        ? null
        : entry?.activity.time;
  const title = past
    ? balance
    : entry?.activity.title ||
      (!stop ? t('unknown') : !ongoing ? t('first') : today(stop.finished ? 'done' : 'empty'));
  const open = () => onOpenTrip?.(trip.hash_code);
  const url = ROUTES.TRIP_DETAIL(trip.hash_code);
  const target = entry ? url + '?activity=' + encodeURIComponent(entry.activity.id) : url;
  const calendar = personal && budgetPace(personal).calendar;

  return (
    <section
      data-testid="journey-pass"
      aria-label={t('heading')}
      className="mb-7 min-w-0 md:grid md:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)] md:items-center md:gap-x-8 md:gap-y-2"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 md:mb-0">
        <div className="min-w-0 [overflow-wrap:anywhere]">
          <h2 className="text-xl font-semibold md:text-2xl">
            <Link href={url} onNavigate={open} className="hover:underline">
              {trip.name}
            </Link>
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {ongoing ? t('day', { day, days }) : journey.startDate + ' – ' + journey.endDate}
          </p>
        </div>
        <Link
          href={url}
          onNavigate={open}
          className="inline-flex min-h-12 items-center gap-1 text-sm font-semibold text-[var(--ticket)] hover:underline"
        >
          {t(ongoing ? 'today' : 'open')}
          <ChevronRight aria-hidden className="size-4" />
        </Link>
      </div>
      <div className="min-w-0 md:col-start-2 md:row-start-1 md:row-span-2">
        <TravelPass
          label={label}
          value={value}
          title={title}
          leg={<TravelLeg connection={stop?.connection} pass />}
        >
          {past ? (
            <>
              <Button asChild variant="outline">
                <Link href={url} onNavigate={open}>
                  {t('review')}
                </Link>
              </Button>
              <Button asChild>
                <Link href={ROUTES.TRIP_SETTLEMENT(trip.hash_code)}>{list('viewSettlement')}</Link>
              </Button>
            </>
          ) : (
            <>
              {stop?.hasTickets || !online ? (
                <TicketWalletButton
                  trip={trip}
                  initial={ticket?.activity.id}
                  label={ticket ? t('ticket') : undefined}
                />
              ) : (
                <Button asChild variant="outline">
                  {ongoing ? (
                    <Link href={target} onNavigate={open}>
                      {t('open')}
                    </Link>
                  ) : (
                    <Link href={ROUTES.TRIP_CHECKLISTS(trip.hash_code)}>
                      <ListChecks aria-hidden className="size-4" />
                      {t('checklist')}
                    </Link>
                  )}
                </Button>
              )}
              {!ongoing ? (
                <Button asChild>
                  <Link href={target} onNavigate={open}>
                    {t('first')}
                  </Link>
                </Button>
              ) : (
                <Button
                  onClick={() =>
                    onRecord(
                      trip,
                      entry
                        ? activityExpenseDefaults(
                            {
                              id: entry.dayId,
                              date: itineraryActivityTiming({
                                startDate: journey.startDate,
                                dayNumber: entry.dayNumber,
                                ...entry.activity,
                              }).startDate,
                            },
                            entry.activity
                          )
                        : undefined
                    )
                  }
                >
                  <ReceiptText aria-hidden className="size-4" />
                  {entry ? t('record') : list('quickExpense')}
                </Button>
              )}
            </>
          )}
        </TravelPass>
      </div>
      {personal && calendar && (
        <div className="mt-3 min-w-0 md:mt-0">
          <Link
            href={ROUTES.TRIP_EXPENSES(trip.hash_code)}
            className="flex min-w-0 flex-wrap items-center gap-3 rounded-2xl border bg-card p-4 text-sm text-muted-foreground hover:border-primary [overflow-wrap:anywhere]"
          >
            <span className="min-w-0 grow basis-24">
              {t('spent')}
              <strong className="mt-1 block text-xl font-semibold tabular-nums text-foreground">
                {money(personal.todaySpent)}
              </strong>
            </span>
            {calendar.perDay !== null && (
              <span className="min-w-0 grow basis-24 border-l pl-4">
                {t('budget')}
                <strong className="mt-1 block text-xl font-semibold tabular-nums text-[var(--ticket)]">
                  {money(calendar.perDay)}
                </strong>
              </span>
            )}
            <ChevronRight aria-hidden className="size-4" />
          </Link>
          <p className="mt-2 text-xs text-muted-foreground">
            {unit} · {t('left', { days: calendar.daysLeft })}
          </p>
        </div>
      )}
    </section>
  );
}
