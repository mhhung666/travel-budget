import { View, useWindowDimensions } from 'react-native';
import { router } from 'expo-router';
import {
  budgetPace,
  type PersonalBudget,
  todayItinerary,
  type Itinerary,
  type TodayEntry,
} from '@travel-budget/contracts';
import type { Trip } from '@/api/contracts';
import { baseCurrency } from '@/api/ledger';
import { TravelLeg } from '@/features/itinerary/TravelLeg';
import { travelTimeMessages } from '@/i18n/travelTimeMessages';
import { Disclosure } from '@/components/Disclosure';
import { Action, Card, Copy, DetailRow, Section, usePalette } from '@/components/ui';
import { localDate } from '@/i18n/format';
import { formatIcuMessage } from '@/i18n/icu';
import { todayMessages } from '@/i18n/todayMessages';
import { ticketWalletMessages } from '@/i18n/ticketWalletMessages';
import { useDisplayFormat } from '@/i18n/useDisplayFormat';
import { spacing } from '@/theme/tokens';
import { budgetPaceMessages } from '@/i18n/budgetPaceMessages';
import { BudgetPacePanel } from './BudgetPacePanel';

interface Props {
  trip: Trip & { todayGroupSpent: number; budgetTotal: number | null };
  itinerary: Itinerary;
  personal?: PersonalBudget | null;
}

export function TripTodayCard({ trip, itinerary, now, personal }: Props & { now: Date }) {
  const { locale, money } = useDisplayFormat(baseCurrency(trip));
  const { fontScale } = useWindowDimensions();
  const cell = { flexGrow: 1, flexBasis: 125 * Math.max(1, fontScale), maxWidth: '100%' as const };
  const p = usePalette();
  const budget = budgetPaceMessages[locale];
  const t = todayMessages[locale];
  const view = todayItinerary(itinerary, localDate(now), now.toTimeString().slice(0, 5));
  if (!view || itinerary.tripId !== trip.id) return null;
  const { remaining, calendar } = budgetPace({
    startDate: trip.startDate,
    endDate: trip.endDate,
    day: localDate(now),
    total: trip.budgetTotal,
    spent: trip.mySpent,
  });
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
        {featured && <TravelLeg connection={view.connections.get(featured.activity.id)} />}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.small }}>
          <View style={cell}>
            <DetailRow
              testID="trip-group-spent"
              label={t.spent}
              value={money(trip.todayGroupSpent)}
            />
          </View>
          {personal && (
            <View style={cell}>
              <DetailRow
                testID="today-personal-spent"
                label={budget.paceToday}
                value={money(personal.todaySpent)}
              />
            </View>
          )}
          <View style={cell}>
            <DetailRow
              testID="today-remaining"
              label={remaining !== null && remaining < 0 ? t.over : t.remaining}
              value={remaining === null ? t.noBudget : money(Math.abs(remaining))}
            />
          </View>
          {calendar?.perDay != null && (
            <View style={cell}>
              <DetailRow
                testID="today-available"
                label={budget.paceDaily}
                value={money(calendar.perDay)}
              />
              <Copy>{formatIcuMessage(locale, budget.paceDays, { count: calendar.daysLeft })}</Copy>
            </View>
          )}
        </View>
        {personal && <BudgetPacePanel row={personal} compact />}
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
                {entry.activity.hasTicket && (
                  <Action
                    variant="secondary"
                    testID={'today-show-' + entry.activity.id}
                    label={ticketWalletMessages[locale].full}
                    icon="ticket"
                    onPress={() =>
                      router.push({
                        pathname: '/tickets/[id]',
                        params: { id: trip.id, activityId: entry.activity.id },
                      })
                    }
                  />
                )}
              </View>
            ))}
          </Disclosure>
        )}
        {view.schedule.length > 0 && (
          <Disclosure
            title={travelTimeMessages[locale].timeline + ' · ' + view.schedule.length}
            testID="today-schedule"
          >
            {view.schedule.map((entry) => (
              <View
                key={entry.activity.id}
                style={{
                  marginLeft: spacing.small,
                  borderLeftColor: p.border,
                  borderLeftWidth: 2,
                  paddingLeft: spacing.medium,
                }}
              >
                <TravelLeg connection={view.connections.get(entry.activity.id)} />
                <View style={{ justifyContent: 'center' }}>
                  <View
                    style={{
                      position: 'absolute',
                      left: -23,
                      width: 12,
                      height: 12,
                      borderRadius: 6,
                      borderWidth: 2,
                      borderColor: p.primary,
                      backgroundColor: entry === featured ? p.primary : p.surface,
                    }}
                  />
                  <Action
                    variant={entry === featured ? 'secondary' : 'ghost'}
                    label={entryLabel(entry)}
                    onPress={() => open(entry)}
                  />
                </View>
              </View>
            ))}
          </Disclosure>
        )}
      </Section>
    </Card>
  );
}
