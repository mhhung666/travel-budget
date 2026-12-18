import { DayLink } from '@/features/reminders/DayLink';
import { ticketWalletMessages } from '@/i18n/ticketWalletMessages';
import { localDate } from '@/i18n/format';
import { activityExpenseMessages } from '@/i18n/activityExpenseMessages';
import { formatIcuMessage } from '@/i18n/icu';
import { useRef, useState, type Ref } from 'react';
import { router } from 'expo-router';
import { batchDeletionMessages } from '@/i18n/batchDeletionMessages';
import {
  ActivityIndicator,
  FlatList,
  useWindowDimensions,
  View,
  type ViewStyle,
} from 'react-native';
import { Text, type TextHandle } from '@/components/Text';
import { TravelLeg } from './TravelLeg';
import {
  journeyConnections,
  itineraryContinuations,
  type Connection,
  type ItineraryActivity,
} from '@travel-budget/contracts';
import { ScreenFrame } from '@/components/frame';
import { ScrollChrome } from '@/components/scrollChrome';
import { ActivityDetails, LocationDetails, ReadableText } from './ActivityDetails';
import { ActivityContinuations } from './ActivityContinuations';
import { DaySelector } from './DaySelector';
import { itineraryPresentationMessages } from '@/i18n/itineraryPresentationMessages';
import { Disclosure } from '@/components/Disclosure';
import { Action, Icon, Copy, Notice, Page, Section, Title, usePalette } from '@/components/ui';
import { useAuth } from '@/features/auth/AuthProvider';
import { errorMessage, isAccessDenied } from '@/features/auth/errorMessage';
import { useDraftCatalog } from '@/features/localDrafts/provider';
import { useMessages, useAppLocale } from '@/i18n/useMessages';
import { useDisplayFormat } from '@/i18n/useDisplayFormat';
import { useOnline } from '@/providers/useOnline';
import { radius, sizing, spacing, typography } from '@/theme/tokens';
import { useTrip, useTripClock } from '@/features/trips/queries';
import { journeyMessages } from '@/i18n/journeyMessages';
import { ActivityActions } from './ActivityActions';
import { DayActions } from './DayActions';
import { useActivityTarget } from './useActivityTarget';
import { useItinerary } from './queries';
import { activityIcon, activityTiming, activityType, dayLabel, locationName } from './presentation';

function activityLayout(largeText: boolean): ViewStyle {
  return largeText
    ? { flexDirection: 'column', gap: spacing.small }
    : { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', gap: spacing.small };
}

export function ItineraryScreen({ tripId, activityId }: { tripId: string; activityId?: string }) {
  const { manager, user, status } = useAuth();
  const { catalog } = useDraftCatalog();
  const query = useItinerary(tripId, { refreshOnMount: !!activityId });
  const t = useMessages();
  const online = useOnline();
  const scope = user ? { environment: manager.api.environment, accountId: user.id } : null;
  const denied =
    status !== 'signedIn' ||
    !scope ||
    !catalog.isVisible(scope, tripId) ||
    isAccessDenied(query.error);
  if (denied)
    return (
      <Page>
        <Notice tone="danger">{t.notFound}</Notice>
      </Page>
    );
  return (
    <ItineraryReader
      key={`${manager.api.environment}:${user?.id}:${manager.getSignInVersion()}:${tripId}`}
      tripId={tripId}
      activityId={activityId}
      query={query}
      online={online}
    />
  );
}

function ItineraryReader({
  query,
  online,
  tripId,
  activityId,
}: {
  activityId?: string;
  query: ReturnType<typeof useItinerary>;
  online: boolean;
  tripId: string;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const dayHeading = useRef<TextHandle>(null);
  const t = useMessages();
  const f = useDisplayFormat();
  const locale = useAppLocale();
  const p = usePalette();
  const trip = useTrip(tripId);
  const canEdit = !trip.isError && trip.data?.role === 'admin';
  const { fontScale } = useWindowDimensions();
  const largeText = fontScale >= 1.5;
  const costs = query.data?.activityExpenses;
  const groups = new Map(costs?.groups.map((group) => [group.activityId, group]));
  const costCopy = activityExpenseMessages[locale];
  const days = query.data?.days ?? [];
  const target =
    selectedId === null && activityId
      ? days.find((d) => d.activities.some((a) => a.id === activityId))
      : undefined;
  const now = useTripClock();
  const today =
    !trip.isError && trip.data?.phase === 'ongoing'
      ? days.find((d) => d.date === localDate(now))
      : undefined;
  const day = target ?? days.find((d) => d.id === selectedId) ?? today ?? days[0];
  const targetIndex = target?.activities.findIndex((a) => a.id === activityId) ?? -1;
  const {
    list,
    title: targetTitle,
    measureHeader,
    onDrag,
    onTitleLayout,
    onScrollToIndexFailed,
  } = useActivityTarget(
    target && activityId ? target.id + activityId : undefined,
    targetIndex,
    query.isFetching
  );
  const next =
    day && day === today
      ? day.activities.find((a) => a.time && a.time >= now.toTimeString().slice(0, 5))
      : undefined;
  const legs = journeyConnections(
    day?.activities ?? [],
    day ? itineraryContinuations(days).get(day.id) : undefined
  );
  const daily = costs?.days?.find((d) => d.dayId === day?.id);
  return (
    <ScreenFrame style={{ backgroundColor: p.background }}>
      <FlatList
        key={day?.id ?? 'empty'}
        testID="itinerary-list"
        ref={list}
        onScrollBeginDrag={onDrag}
        onScrollToIndexFailed={onScrollToIndexFailed}
        data={day?.activities ?? []}
        keyExtractor={(activity) => activity.id}
        contentContainerStyle={{
          padding: spacing.medium,
          gap: 0,
          width: '100%',
          maxWidth: 640,
          alignSelf: 'center',
        }}
        refreshing={query.isRefetching}
        onRefresh={online ? () => void query.refresh() : undefined}
        ListHeaderComponent={
          <View
            style={{ gap: spacing.medium }}
            onLayout={(e) => measureHeader(e.nativeEvent.layout.height)}
          >
            <ScrollChrome />
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                flexWrap: 'wrap',
                justifyContent: 'space-between',
                gap: spacing.small,
              }}
            >
              <Title>{t.itinerary}</Title>
              {today && <DayLink tripId={tripId} />}
              <Action
                variant="ghost"
                icon="ticket"
                testID="itinerary-wallet"
                label={ticketWalletMessages[locale].title}
                onPress={() => router.push({ pathname: '/tickets/[id]', params: { id: tripId } })}
              />
            </View>
            {query.data && <DayActions tripId={tripId} canEdit={canEdit} mode="add" />}
            {!online && <Notice tone="warning">{t.offline}</Notice>}
            {query.isPending && online && <ActivityIndicator accessibilityLabel={t.loading} />}
            {query.isError && (
              <>
                <Notice tone={query.data ? 'warning' : 'danger'}>
                  {query.data ? t.staleData : errorMessage(query.error, t)}
                </Notice>
                <Action
                  label={t.retry}
                  disabled={!online || query.isFetching}
                  onPress={() => void query.refresh()}
                />
              </>
            )}
            {query.data && days.length === 0 && <Copy>{t.itineraryEmpty}</Copy>}
            {day && (
              <>
                {activityId &&
                  selectedId === null &&
                  !target &&
                  !query.isFetching &&
                  !query.isError && <Notice tone="warning">{costCopy.linkUnavailable}</Notice>}
                {!query.data?.startDate && <Copy>{t.itineraryNoDates}</Copy>}
                <DaySelector days={days} selectedId={day.id} select={setSelectedId} />
                <View
                  testID="itinerary-day-card-header"
                  style={{
                    borderWidth: sizing.border,
                    borderBottomWidth: 0,
                    borderColor: p.border,
                    borderTopLeftRadius: radius.card,
                    borderTopRightRadius: radius.card,
                    backgroundColor: p.surface,
                    padding: spacing.medium,
                    gap: spacing.compact,
                  }}
                >
                  <View
                    style={{
                      flexDirection: 'row',
                      flexWrap: 'wrap',
                      alignItems: 'flex-start',
                      gap: spacing.small,
                    }}
                  >
                    <View style={{ flex: 1, minWidth: 140, gap: spacing.tiny }}>
                      <Copy>
                        {dayLabel(day.dayNumber, t)}
                        {day.date ? ` · ${f.date(day.date)}` : ''}
                      </Copy>
                      <Title>{day.title}</Title>
                      {costs?.days && !query.isError && (
                        <Copy>
                          {formatIcuMessage(locale, costCopy.dayTotal, {
                            amount: f.currency(daily?.total ?? 0, costs.ledger.baseCurrency),
                          })}
                        </Copy>
                      )}
                    </View>
                    <DayActions tripId={tripId} dayId={day.id} canEdit={canEdit} mode="settings" />
                  </View>
                  {day.outsideTripRange && <Notice tone="warning">{t.itineraryOutside}</Notice>}
                  {day.location && <LocationDetails location={day.location} locale={locale} />}
                  {!!day.content && (
                    <Section title={itineraryPresentationMessages[locale].dayNotes}>
                      <ReadableText>{day.content}</ReadableText>
                    </Section>
                  )}
                  {!day.content && (
                    <DayActions tripId={tripId} dayId={day.id} canEdit={canEdit} mode="notes" />
                  )}
                  <ActivityContinuations
                    days={days}
                    targetDayId={day.id}
                    trip={query.data}
                    returnFocus={dayHeading}
                  />
                  <View
                    testID="itinerary-activity-toolbar"
                    style={{
                      borderTopWidth: sizing.border,
                      borderColor: p.border,
                      paddingTop: spacing.compact,
                      flexDirection: 'row',
                      flexWrap: 'wrap',
                      gap: spacing.small,
                      alignItems: 'center',
                    }}
                  >
                    <Text
                      ref={dayHeading}
                      accessible
                      accessibilityRole="header"
                      style={[typography.label, { color: p.text, fontWeight: '700', flexGrow: 1 }]}
                    >
                      {itineraryPresentationMessages[locale].activities} · {day.activities.length}
                    </Text>
                    {canEdit && day.activities.length > 0 && (
                      <Action
                        testID="itinerary-select-activities"
                        variant="ghost"
                        label={batchDeletionMessages[locale].select}
                        disabled={!online}
                        onPress={() => {
                          if (online)
                            router.push({
                              pathname: '/trips/[id]/itinerary/batch-delete',
                              params: { id: tripId, dayId: day.id },
                            });
                        }}
                      />
                    )}
                    <ActivityActions
                      tripId={tripId}
                      dayId={day.id}
                      canEdit={canEdit}
                      online={online}
                    />
                  </View>
                  {day.activities.length === 0 && <Copy>{t.itineraryNoActivities}</Copy>}
                </View>
              </>
            )}
          </View>
        }
        renderItem={({ item }) => {
          const group = groups.get(item.id);
          return (
            <ActivityCard
              activity={item}
              connection={legs.get(item.id)}
              upcoming={item === next}
              highlighted={!!target && item.id === activityId}
              titleRef={target && item.id === activityId ? targetTitle : undefined}
              onTitleLayout={target && item.id === activityId ? onTitleLayout : undefined}
              expenses={
                day && costs && !query.isError ? (
                  <View testID={`activity-ledger-${item.id}`} style={activityLayout(largeText)}>
                    <Action
                      variant="ghost"
                      testID={`activity-record-${item.id}`}
                      label={costCopy.record}
                      accessibilityLabel={formatIcuMessage(locale, costCopy.recordFor, {
                        title: item.title,
                      })}
                      disabled={!online}
                      onPress={() =>
                        router.push({
                          pathname: '/trips/[id]/expenses/new',
                          params: { id: tripId, dayId: day.id, activityId: item.id },
                        })
                      }
                    />
                    {group && (
                      <View
                        style={
                          largeText ? undefined : { flexGrow: 1, minWidth: 160, flexShrink: 1 }
                        }
                      >
                        <Disclosure
                          testID={`activity-expenses-${item.id}`}
                          title={formatIcuMessage(locale, costCopy.spending, {
                            count: group.items.length,
                            amount: f.currency(group.total, costs.ledger.baseCurrency),
                          })}
                        >
                          {group.items.map((row) => (
                            <Action
                              variant="secondary"
                              key={row.id}
                              label={`${f.date(row.date)} · ${row.description} · ${f.currency(row.amount, costs.ledger.baseCurrency)}`}
                              onPress={() =>
                                router.push({
                                  pathname: '/trips/[id]/expenses/[expenseId]',
                                  params: { id: tripId, expenseId: row.id },
                                })
                              }
                            />
                          ))}
                        </Disclosure>
                        {group.myShare !== undefined && (
                          <Copy>
                            {formatIcuMessage(locale, costCopy.myShare, {
                              amount: f.currency(group.myShare, costs.ledger.baseCurrency),
                            })}
                          </Copy>
                        )}
                      </View>
                    )}
                  </View>
                ) : undefined
              }
              day={day}
              trip={query.data}
              actions={
                day ? (
                  <ActivityActions
                    tripId={tripId}
                    dayId={day.id}
                    activityId={item.id}
                    label={`${activityTiming(item, day, t, itineraryPresentationMessages[locale], query.data).summary} · ${item.title}`}
                    canEdit={canEdit}
                    online={online}
                  />
                ) : undefined
              }
            />
          );
        }}
        ListFooterComponent={
          query.data ? (
            <View style={{ gap: spacing.medium }}>
              {day && (
                <View
                  style={{
                    backgroundColor: p.surface,
                    height: spacing.small,
                    borderWidth: sizing.border,
                    borderTopWidth: 0,
                    borderColor: p.border,
                    borderBottomLeftRadius: radius.card,
                    borderBottomRightRadius: radius.card,
                  }}
                />
              )}
              <Action
                testID="itinerary-refresh"
                variant="secondary"
                label={t.refresh}
                busy={query.isFetching}
                disabled={!online}
                onPress={() => void query.refresh()}
              />
            </View>
          ) : undefined
        }
      />
    </ScreenFrame>
  );
}
export function ActivityCard({
  activity,
  connection,
  upcoming,
  highlighted,
  titleRef,
  onTitleLayout,
  actions,
  expenses,
  day = { dayNumber: 1, date: null },
  trip,
}: {
  activity: ItineraryActivity;
  connection?: Connection;
  upcoming?: boolean;
  highlighted?: boolean;
  titleRef?: Ref<TextHandle>;
  onTitleLayout?: () => void;
  actions?: React.ReactNode;
  expenses?: React.ReactNode;
  day?: { dayNumber: number; date: string | null };
  trip?: { startDate: string | null; endDate: string | null };
}) {
  const t = useMessages(),
    locale = useAppLocale(),
    p = usePalette();
  const copy = itineraryPresentationMessages[locale];
  const place = locationName(activity.location, activity.locationName, locale);
  const { fontScale } = useWindowDimensions();
  const largeText = fontScale >= 1.5;
  const timing = activityTiming(activity, day, t, copy, trip);
  return (
    <View
      testID={`itinerary-activity-row-${activity.id}`}
      style={{
        padding: spacing.compact,
        backgroundColor: p.surface,
        ...(highlighted ? { borderLeftColor: p.primary, borderLeftWidth: 4 } : {}),
        borderWidth: sizing.border,
        borderTopWidth: 0,
        borderColor: p.border,
      }}
    >
      {connection && (
        <View
          style={{
            paddingLeft: spacing.small,
            borderLeftWidth: 2,
            borderLeftColor: p.primary,
            marginBottom: spacing.small,
          }}
        >
          <TravelLeg connection={connection} />
        </View>
      )}
      <View style={activityLayout(largeText)}>
        {(timing.compactStart || timing.compactEnd) && (
          <View
            testID="activity-clock"
            style={{ gap: spacing.tiny, maxWidth: '100%', paddingLeft: spacing.compact }}
          >
            <View
              style={{
                position: 'absolute',
                left: 3.5,
                top: 10,
                bottom: 0,
                borderLeftWidth: 1,
                borderLeftColor: p.border,
              }}
            />
            <View
              style={{
                position: 'absolute',
                left: 0,
                top: 6,
                width: 8,
                height: 8,
                borderRadius: 4,
                borderWidth: 1,
                borderColor: upcoming ? p.ticket : p.muted,
                backgroundColor: upcoming ? p.ticket : p.surface,
              }}
            />
            {timing.compactStart && (
              <Text
                style={[
                  typography.label,
                  {
                    color: upcoming ? p.ticket : p.muted,
                    fontWeight: upcoming ? '600' : '400',
                    fontVariant: ['tabular-nums'],
                  },
                ]}
              >
                {timing.compactStart}
              </Text>
            )}
            {timing.compactEnd && (
              <Text style={[typography.meta, { color: p.muted }]}>{timing.compactEnd}</Text>
            )}
          </View>
        )}
        <View
          style={largeText ? { gap: spacing.tiny } : { flex: 1, minWidth: 110, gap: spacing.tiny }}
        >
          {upcoming && (
            <Text style={[typography.meta, { color: p.ticket, fontWeight: '600' }]}>
              {journeyMessages[locale].next}
            </Text>
          )}
          <View style={{ flexDirection: 'row', gap: spacing.small, alignItems: 'flex-start' }}>
            <Icon name={activityIcon(activity.type)} color={p.primary} />
            <Text
              ref={titleRef}
              onLayout={onTitleLayout}
              accessible
              accessibilityRole="header"
              accessibilityLabel={
                highlighted
                  ? [timing.summary, activity.title].filter(Boolean).join(' · ')
                  : undefined
              }
              style={[typography.body, { color: p.text, fontWeight: '700', flex: 1 }]}
            >
              {activity.title}
            </Text>
          </View>
          <Copy>{activityType(activity.type, t)}</Copy>
          {!!place && <Copy>{place}</Copy>}
        </View>
        {actions}
      </View>
      {expenses}
      {timing.warning && <Copy>{copy.unconfirmed}</Copy>}
      {timing.outsideRange && <Notice tone="warning">{copy.outsideRange}</Notice>}
      <Disclosure
        testID={`itinerary-activity-${activity.id}`}
        title={t.itineraryDetails}
        accessibilityLabel={`${t.itineraryDetails} · ${timing.summary} · ${activity.title}`}
      >
        <ActivityDetails activity={activity} day={day} trip={trip} />
      </Disclosure>
    </View>
  );
}
