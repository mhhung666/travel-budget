import { DayLink } from '@/features/reminders/DayLink';
import { Pressable, Text, View, useWindowDimensions } from 'react-native';
import { router, useIsFocused } from 'expo-router';
import { budgetPace, featuredJourney, journeyStop, type Journey } from '@travel-budget/contracts';
import type { Trip } from '@/api/contracts';
import { baseCurrency } from '@/api/ledger';
import { Action, Icon, usePalette } from '@/components/ui';
import { useItinerary } from '@/features/itinerary/queries';
import { localDate } from '@/i18n/format';
import { formatIcuMessage } from '@/i18n/icu';
import { todayMessages } from '@/i18n/todayMessages';
import { ticketWalletMessages } from '@/i18n/ticketWalletMessages';
import { journeyMessages } from '@/i18n/journeyMessages';
import { useMessages } from '@/i18n/useMessages';
import { useDisplayFormat } from '@/i18n/useDisplayFormat';
import { radius, spacing, typography } from '@/theme/tokens';
import { usePersonalBudget } from './usePersonalBudget';
import { useTripClock } from './queries';
import { TravelLeg } from '@/features/itinerary/TravelLeg';
import { TravelPass } from './TravelPass';

type Props = { trips: Trip[]; version: number; online: boolean };

export function JourneySpotlight({ trips, ...props }: Props) {
  const now = useTripClock();
  const journey = featuredJourney(trips, (row) => row, localDate(now));
  if (!journey) return null;
  return <Pass key={journey.trip.id} {...props} journey={journey} now={now} />;
}

function Pass({
  journey,
  now,
  version,
  online,
}: Omit<Props, 'trips'> & { journey: Journey<Trip>; now: Date }) {
  const { trip, phase, days, day } = journey;
  const { id } = trip;
  const p = usePalette();
  const { fontScale } = useWindowDimensions();
  const language = useMessages();
  const unit = baseCurrency(trip);
  const { money, currency, locale } = useDisplayFormat(unit);
  const t = journeyMessages[locale];
  const today = todayMessages[locale];
  const ongoing = phase === 'ongoing';
  const past = phase === 'past';
  const focused = useIsFocused();
  const enabled = online && !past && focused;
  const query = useItinerary(id, { enabled, refreshOnMount: true });
  const personal = usePersonalBudget(
    enabled && ongoing && !query.isError
      ? {
          tripId: id,
          currency: unit,
          spent: trip.mySpent,
          startDate: trip.startDate,
          endDate: trip.endDate,
          version,
        }
      : null,
    now
  );
  const data =
    enabled &&
    !query.isError &&
    !query.isFetching &&
    query.data?.tripId === id &&
    query.data.startDate === trip.startDate &&
    query.data.endDate === trip.endDate
      ? query.data
      : null;
  const stop = data
    ? journeyStop(journey, data.days, localDate(now), now.toTimeString().slice(0, 5))
    : null;
  const entry = stop?.entry;
  const ticket = stop?.ticket;
  const showWallet = stop?.hasTickets || !online;
  const balance = !trip.myBalance
    ? language.balanced
    : trip.myBalance > 0
      ? language.receivable
      : language.payable;
  const label = past
    ? t.past
    : !ongoing
      ? t.upcoming
      : stop?.wait != null
        ? t.next +
          ' · ' +
          (stop.wait ? formatIcuMessage(locale, t.soon, { minutes: stop.wait }) : t.now)
        : entry?.state === 'active'
          ? today.active
          : t.today;
  const value = past
    ? trip.myBalance
      ? money(Math.abs(trip.myBalance))
      : null
    : !ongoing
      ? formatIcuMessage(locale, t.countdown, { days: 1 - day })
      : entry?.continuation
        ? null
        : entry?.activity.time;
  const title = past
    ? balance
    : entry?.activity.title ||
      (!stop ? t.unknown : !ongoing ? t.first : stop.finished ? today.done : today.empty);
  const calendar = personal && budgetPace(personal).calendar;
  const cell = { flexBasis: 110 * Math.max(fontScale, 1), flexGrow: 1, maxWidth: '100%' as const };
  const itinerary = (activityId?: string) =>
    router.push({ pathname: '/trips/[id]/itinerary', params: { id, activityId } });
  const overview = () => router.push({ pathname: '/trips/[id]', params: { id } });
  return (
    <View testID="journey-pass" style={{ gap: spacing.compact, marginBottom: spacing.small }}>
      <View
        style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.small }}
      >
        <View style={{ ...cell, flexBasis: 148 }}>
          <Text
            accessibilityRole="header"
            style={[typography.section, { color: p.text, fontWeight: '600' }]}
          >
            {trip.name}
          </Text>
          <Text style={[typography.label, { color: p.muted }]}>
            {ongoing
              ? formatIcuMessage(locale, t.day, { day, days })
              : journey.startDate + ' – ' + journey.endDate}
          </Text>
        </View>
        <Action
          variant="ghost"
          label={ongoing ? t.today : t.open}
          onPress={() => itinerary(entry?.activity.id)}
        />
      </View>
      <TravelPass
        label={label}
        value={value}
        title={title}
        leg={<TravelLeg connection={stop?.connection} pass />}
      >
        {past ? (
          <>
            <View style={cell}>
              <Action variant="secondary" label={t.review} onPress={overview} />
            </View>
            <View style={cell}>
              <Action
                label={language.viewSettlement}
                onPress={() => router.push({ pathname: '/trips/[id]/settlement', params: { id } })}
              />
            </View>
          </>
        ) : (
          <>
            <View style={cell}>
              <Action
                variant="secondary"
                label={
                  showWallet
                    ? ticket
                      ? t.ticket
                      : ticketWalletMessages[locale].title
                    : ongoing
                      ? t.open
                      : t.first
                }
                icon={showWallet ? 'ticket' : undefined}
                onPress={() =>
                  showWallet
                    ? router.push({
                        pathname: '/tickets/[id]',
                        params: ticket ? { id, activityId: ticket.activity.id } : { id },
                      })
                    : itinerary(entry?.activity.id)
                }
              />
            </View>
            <View style={cell}>
              {ongoing ? (
                <Action
                  testID="record-stop"
                  icon="receipt"
                  label={entry ? t.record : language.recordExpense}
                  onPress={() =>
                    router.push({
                      pathname: '/trips/[id]/expenses/new',
                      params: {
                        id,
                        ...(entry ? { dayId: entry.dayId, activityId: entry.activity.id } : {}),
                      },
                    })
                  }
                />
              ) : (
                <Action
                  label={language.budgetTotal}
                  onPress={() => router.push({ pathname: '/trips/[id]/budget', params: { id } })}
                />
              )}
            </View>
          </>
        )}
      </TravelPass>
      {ongoing && <DayLink tripId={trip.id} />}
      {personal && calendar && (
        <>
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push({ pathname: '/trips/[id]/budget', params: { id } })}
            style={({ pressed }) => ({
              flexDirection: 'row',
              flexWrap: 'wrap',
              alignItems: 'center',
              gap: spacing.compact,
              borderRadius: radius.card,
              borderWidth: 1,
              borderColor: p.border,
              backgroundColor: pressed ? p.selected : p.surface,
              padding: spacing.medium,
            })}
          >
            <View style={cell}>
              <Text style={[typography.label, { color: p.muted }]}>{t.spent}</Text>
              <Text
                style={[
                  typography.section,
                  { fontWeight: '600', color: p.text, fontVariant: ['tabular-nums'] },
                ]}
              >
                {currency(personal.todaySpent, unit)}
              </Text>
            </View>
            {calendar.perDay !== null && (
              <View style={cell}>
                <Text style={[typography.label, { color: p.muted }]}>{t.budget}</Text>
                <Text
                  style={[
                    typography.section,
                    { fontWeight: '600', color: p.ticket, fontVariant: ['tabular-nums'] },
                  ]}
                >
                  {currency(calendar.perDay, unit)}
                </Text>
              </View>
            )}
            <Icon name="chevron-right" color={p.muted} />
          </Pressable>
          <Text style={[typography.meta, { color: p.muted }]}>
            {unit} · {formatIcuMessage(locale, t.left, { days: calendar.daysLeft })}
          </Text>
        </>
      )}
    </View>
  );
}
