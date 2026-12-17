import { useState, useEffect } from 'react';
import { AppState, View } from 'react-native';
import { router } from 'expo-router';
import {
  remainingTripBudget,
  todayItinerary,
  type Itinerary,
  type TodayEntry,
} from '@travel-budget/contracts';
import type { Trip } from '@/api/contracts';
import { baseCurrency } from '@/api/ledger';
import { Disclosure } from '@/components/Disclosure';
import { Action, Card, Copy, DetailRow, Section } from '@/components/ui';
import { localDate } from '@/i18n/format';
import { formatIcuMessage } from '@/i18n/icu';
import { todayMessages } from '@/i18n/todayMessages';
import { useDisplayFormat } from '@/i18n/useDisplayFormat';
import { spacing } from '@/theme/tokens';

interface Props {
  trip: Trip & { todayGroupSpent: number; budgetTotal: number | null };
  itinerary: Itinerary;
}

export function TripToday(props: Props) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const update = () => {
      clearTimeout(timer);
      const date = new Date();
      setNow(date);
      timer = setTimeout(update, 60000 - (date.getTime() % 60000));
    };
    timer = setTimeout(update, 60000 - (Date.now() % 60000));
    const subscription = AppState.addEventListener('change', update);
    return () => {
      clearTimeout(timer);
      subscription.remove();
    };
  }, []);
  return <TripTodayCard {...props} now={now} />;
}

export function TripTodayCard({ trip, itinerary, now }: Props & { now: Date }) {
  const { locale, money } = useDisplayFormat(baseCurrency(trip));
  const t = todayMessages[locale];
  const view = todayItinerary(itinerary, localDate(now), now.toTimeString().slice(0, 5));
  if (!view || itinerary.tripId !== trip.id) return null;
  const remaining = remainingTripBudget(trip.budgetTotal, trip.mySpent);
  const featured = view.next ?? view.active ?? view.untimed;
  const entryLabel = (entry: TodayEntry, showDay = false) => {
    const time = entry.continuation
      ? formatIcuMessage(locale, t.continuing, { day: entry.dayNumber })
      : [
          showDay ? formatIcuMessage(locale, t.day, { day: entry.dayNumber }) : null,
          entry.activity.time ?? t.untimed,
        ]
          .filter(Boolean)
          .join(' · ');
    return time + ' · ' + entry.activity.title;
  };
  const open = (entry: TodayEntry) =>
    router.push({
      pathname: '/trips/[id]/itinerary',
      params: { id: trip.id, activityId: entry.activity.id },
    });
  return (
    <Card testID="trip-today">
      <Section title={formatIcuMessage(locale, t.heading, { day: view.dayNumber })}>
        {featured ? (
          <Action
            testID="today-next"
            variant="secondary"
            onPress={() => open(featured)}
            label={[
              featured.state === 'active' ? t.active : featured.state === 'next' ? t.next : null,
              entryLabel(featured),
            ]
              .filter(Boolean)
              .join(' · ')}
          />
        ) : (
          <Copy>{view.schedule.length ? t.done : t.empty}</Copy>
        )}
        <DetailRow testID="trip-group-spent" label={t.spent} value={money(trip.todayGroupSpent)} />
        <DetailRow
          testID="today-remaining"
          label={remaining !== null && remaining < 0 ? t.over : t.remaining}
          value={remaining === null ? t.noBudget : money(Math.abs(remaining))}
        />
        {view.tickets.length > 0 && (
          <Disclosure
            title={
              t.bookings + ' · ' + view.tickets.length + '\n' + entryLabel(view.tickets[0], true)
            }
            testID="today-tickets"
          >
            {view.tickets.map((entry) => (
              <View key={entry.activity.id} style={{ gap: spacing.tiny }}>
                <Action
                  variant="ghost"
                  label={entryLabel(entry, true)}
                  onPress={() => open(entry)}
                />
                {!!entry.activity.confirmationCode && (
                  <DetailRow label={t.code} value={entry.activity.confirmationCode} />
                )}
                {entry.activity.hasTicket && <Copy>{t.webOnly}</Copy>}
              </View>
            ))}
          </Disclosure>
        )}
        {view.schedule.length > 0 && (
          <Disclosure title={t.plan + ' · ' + view.schedule.length} testID="today-schedule">
            {view.schedule.map((entry) => (
              <Action
                key={entry.activity.id}
                variant="ghost"
                label={entryLabel(entry)}
                onPress={() => open(entry)}
              />
            ))}
          </Disclosure>
        )}
      </Section>
    </Card>
  );
}
