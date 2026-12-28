'use client';

import { useQuery } from '@tanstack/react-query';
import { ChevronRight, ReceiptText } from 'lucide-react';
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
import TripCard, { type TripCardProps } from './TripCard';
import { useCurrentUser } from '@/hooks/queries/useTripQueries';
import { unwrapActionResult } from '@/lib/actionQuery';
import { localDateKey } from '@/lib/tripStatus';
import { journeyDays } from '@/lib/journeyDays';
import type { TripWithMembers } from '@/types';
import { Button } from '@/components/ui/button';
import { usePersonalBudget } from './space/usePersonalBudget';
import { TravelLeg } from './TravelLeg';
import { TravelPass } from './TravelPass';

type Props = Pick<
  TripCardProps,
  'onCopyCode' | 'disabled' | 'onToggleArchive' | 'onOpenTrip' | 'onQuickExpenseIntent' | 'estimate'
> & {
  journey: Journey<TripWithMembers>;
  now: Date;
  version: number;
  online: boolean;
  onRecord: (trip: TripWithMembers, activity?: ActivityExpenseDefaults) => void;
};

// The Web spotlight needs something actionable. Use the shared ranking and
// seven-day return window without fetching itineraries for future trips.
export function selectSpotlight(trips: TripWithMembers[], now: Date) {
  const today = localDateKey(now);
  return featuredJourney(
    trips.filter(
      (trip) =>
        trip.ledger &&
        trip.start_date &&
        trip.start_date <= today &&
        ((trip.end_date && trip.end_date >= today) || Math.abs(trip.my_balance) >= 0.01)
    ),
    (trip) => ({
      startDate: trip.start_date,
      endDate: trip.end_date,
      archived: trip.archived_at != null,
    }),
    today
  );
}

export function JourneySpotlight({ journey, now, version, online, onRecord, ...card }: Props) {
  const t = useTranslations('journey');
  return (
    <section data-testid="journey-pass" aria-label={t('heading')} className="mb-5">
      <TripCard {...card} trip={journey.trip} now={now}>
        {journey.phase === 'ongoing' && (
          <Today
            key={journey.trip.id}
            journey={journey}
            now={now}
            version={version}
            online={online}
            onRecord={onRecord}
            onQuickExpenseIntent={card.onQuickExpenseIntent}
            onOpenTrip={card.onOpenTrip}
          />
        )}
      </TripCard>
    </section>
  );
}

function Today({
  journey,
  now,
  version,
  online,
  onOpenTrip,
  onRecord,
  onQuickExpenseIntent,
}: Pick<
  Props,
  'journey' | 'now' | 'version' | 'online' | 'onOpenTrip' | 'onRecord' | 'onQuickExpenseIntent'
>) {
  const t = useTranslations('journey');
  const today = useTranslations('trip.context.todayMode');
  const list = useTranslations('trips.card');
  const locale = useLocale();
  const { trip, day, days } = journey;
  const unit = trip.ledger!.baseCurrency;
  const money = (amount: number) => formatCurrency(Math.abs(amount), unit, locale);
  const profile = useCurrentUser(online);
  const enabled = online && !!profile.data && !profile.isError;
  // No public fallback and no persistent copy of the member itinerary on the list.
  const query = useQuery({
    queryKey: ['journey-pass', profile.data?.id, trip.id, version],
    queryFn: async () => journeyDays(unwrapActionResult(await getItinerary(trip.id))),
    enabled,
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: 'always',
  });
  const personal = usePersonalBudget(enabled && !query.isError ? trip : undefined, version);
  const stop =
    enabled && query.data && !query.isError && !query.isFetching
      ? journeyStop(journey, query.data, localDateKey(now), now.toTimeString().slice(0, 5))
      : null;
  const entry = stop?.entry;
  const ticket = stop?.ticket;
  const label =
    stop?.wait != null
      ? t('next') + ' · ' + (stop.wait ? t('soon', { minutes: stop.wait }) : t('now'))
      : entry?.state === 'active'
        ? today('active')
        : t('today');
  const value = entry?.continuation ? null : entry?.activity.time;
  const title =
    entry?.activity.title || (!stop ? t('unknown') : today(stop.finished ? 'done' : 'empty'));
  const open = () => onOpenTrip?.(trip.hash_code);
  const url = ROUTES.TRIP_DETAIL(trip.hash_code);
  const target = entry ? url + '?activity=' + encodeURIComponent(entry.activity.id) : url;
  const calendar = personal && budgetPace(personal).calendar;

  return (
    <>
      <TravelPass
        compact
        label={[t('day', { day, days }), label].join(' · ')}
        value={value}
        title={title}
        leg={<TravelLeg connection={stop?.connection} pass />}
      >
        {stop?.hasTickets || !online ? (
          <TicketWalletButton
            trip={trip}
            initial={ticket?.activity.id}
            label={ticket ? t('ticket') : undefined}
          />
        ) : entry ? (
          <Button asChild variant="outline">
            <Link href={target} onNavigate={open}>
              {t('open')}
            </Link>
          </Button>
        ) : null}
        <Button
          onPointerDown={() => onQuickExpenseIntent?.(trip)}
          onFocus={() => onQuickExpenseIntent?.(trip)}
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
      </TravelPass>
      {personal && calendar && calendar.perDay !== null && (
        <div className="mt-2 min-w-0">
          <Link
            href={ROUTES.TRIP_EXPENSES(trip.hash_code)}
            className="flex min-w-0 flex-wrap items-center gap-2 rounded-xl border bg-card px-3 py-2 text-sm text-muted-foreground hover:border-primary [overflow-wrap:anywhere]"
          >
            <span className="min-w-0 grow basis-24">
              {t('spent')}
              <strong className="ml-1 text-base font-semibold tabular-nums text-foreground">
                {money(personal.todaySpent)}
              </strong>
            </span>

            <span className="min-w-0 grow basis-24 border-l pl-4">
              {t('budget')}
              <strong className="ml-1 text-base font-semibold tabular-nums text-[var(--ticket)]">
                {money(calendar.perDay)}
              </strong>
            </span>
            <ChevronRight aria-hidden className="size-4" />
          </Link>
          <p className="mt-2 text-xs text-muted-foreground">
            {unit} · {t('left', { days: calendar.daysLeft })}
          </p>
        </div>
      )}
    </>
  );
}
