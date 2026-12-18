import { journeyRecap } from '@travel-budget/companion';
import { TripRecap } from './TripRecap';
import { useSettlement } from '@/features/settlement/queries';
import { journeyRecapMessages } from '@/i18n/journeyRecapMessages';
import { localDate } from '@/i18n/format';
import { TripTodayCard } from './TripToday';
import { usePersonalBudget } from './usePersonalBudget';
import { useItinerary } from '@/features/itinerary/queries';
import { baseCurrency } from '@/api/ledger';
import { useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { EntryGroup } from '@/components/EntryGroup';
import { router } from 'expo-router';
import {
  Action,
  Badge,
  Card,
  Copy,
  DetailRow,
  Notice,
  Page,
  Section,
  Title,
  usePalette,
} from '@/components/ui';
import { errorMessage, isAccessDenied } from '@/features/auth/errorMessage';
import { useDisplayFormat } from '@/i18n/useDisplayFormat';
import { ticketWalletMessages } from '@/i18n/ticketWalletMessages';
import { useMessages } from '@/i18n/useMessages';
import { useOnline } from '@/providers/useOnline';
import { useTripOverview } from './queries';
import { useAuth } from '@/features/auth/AuthProvider';
import { useDraftCatalog } from '@/features/localDrafts/provider';
import { sizing, spacing, typography } from '@/theme/tokens';
import { TripFinancialSummary } from './TripSummary';

export function TripScreen({ id }: { id: string }) {
  const { now, query } = useTripOverview(id);
  const trip = query.data;
  const t = useMessages(baseCurrency(trip));
  const { money, date, locale } = useDisplayFormat(baseCurrency(trip));
  const online = useOnline();
  // Never leave a previously cached member payload visible after access is denied.
  const { manager, user } = useAuth();
  const { catalog } = useDraftCatalog();
  const scope = user ? { environment: manager.api.environment, accountId: user.id } : null;
  const ongoing = trip?.phase === 'ongoing';
  const itinerary = useItinerary(id, { enabled: ongoing && !isAccessDenied(query.error) });
  const past = trip?.phase === 'past' && trip.id === id;
  const settlement = useSettlement(
    id,
    past && !query.isError && online && !!scope && catalog.isVisible(scope, id)
  );
  const denied =
    isAccessDenied(query.error) ||
    (past && isAccessDenied(settlement.error)) ||
    (ongoing && isAccessDenied(itinerary.error)) ||
    !scope ||
    !catalog.isVisible(scope, id);
  const canReview =
    past &&
    !denied &&
    online &&
    !query.isError &&
    !settlement.isError &&
    !settlement.isFetching &&
    !query.isFetching;
  const recap =
    canReview && settlement.data && user
      ? journeyRecap({
          userId: user.id,
          today: localDate(now),
          startDate: trip.startDate,
          endDate: trip.endDate,
          currency: baseCurrency(trip),
          personalBudget: trip.budgetTotal,
          mySpent: trip.mySpent,
          myBalance: trip.myBalance,
          expenseCount: trip.expenseCount,
          settlement: settlement.data,
          transfers: settlement.data.suggestedTransfers,
        })
      : null;
  const personal = usePersonalBudget(
    trip && !denied && !query.isError && trip.id === id
      ? {
          tripId: id,
          currency: baseCurrency(trip),
          total: trip.budgetTotal,
          spent: trip.mySpent,
          version: query.dataUpdatedAt,
          startDate: trip.startDate,
          endDate: trip.endDate,
        }
      : null,
    now
  );
  return (
    <Page>
      {!online && <Notice tone="warning">{t.offline}</Notice>}
      {query.isPending && online && <ActivityIndicator accessibilityLabel={t.loading} />}
      {((ongoing && isAccessDenied(itinerary.error)) ||
        (past && isAccessDenied(settlement.error))) &&
        !query.isError && <Notice tone="danger">{t.notFound}</Notice>}
      {query.isError && (
        <>
          <Notice tone={trip && !denied ? 'warning' : 'danger'}>
            {trip && !denied ? t.staleData : errorMessage(query.error, t)}
          </Notice>
          <Action
            label={t.retry}
            disabled={!online || query.isFetching}
            onPress={() => {
              void query.refetch();
              if (ongoing) void itinerary.refresh();
            }}
          />
        </>
      )}
      {trip && !denied && (
        <>
          <View style={{ gap: spacing.small }}>
            <Title>{trip.name}</Title>
            <Badge label={trip.archived ? t.archived : t[trip.phase]} />
          </View>
          {recap ? (
            <TripRecap
              id={id}
              recap={recap}
              currency={baseCurrency(trip)}
              display={personal?.display}
            />
          ) : (
            <TripFinancialSummary trip={trip} display={personal?.display} />
          )}
          {past &&
            online &&
            !query.isError &&
            !query.isFetching &&
            !settlement.isFetching &&
            !settlement.isPending &&
            !recap && (
              <>
                <Notice tone="warning">{journeyRecapMessages[locale].stale}</Notice>
                <Action
                  secondary
                  label={t.retry}
                  onPress={() => {
                    void query.refetch();
                    void settlement.refetch();
                  }}
                />
              </>
            )}
          {ongoing &&
            (itinerary.isError ? (
              <>
                <Notice tone="warning">{errorMessage(itinerary.error, t)}</Notice>
                <Action
                  variant="secondary"
                  label={t.retry}
                  disabled={!online || itinerary.isFetching}
                  onPress={() => void itinerary.refresh()}
                />
              </>
            ) : itinerary.data ? (
              <TripTodayCard trip={trip} itinerary={itinerary.data} now={now} personal={personal} />
            ) : online ? (
              <ActivityIndicator accessibilityLabel={t.loading} />
            ) : (
              <Copy>{t.staleData}</Copy>
            ))}
          {!recap && (
            <Action
              testID="trip-add-expense"
              label={t.addExpense}
              onPress={() => router.push({ pathname: '/trips/[id]/expenses/new', params: { id } })}
            />
          )}
          <EntryGroup
            entries={[
              {
                testID: 'trip-wallet',
                label: ticketWalletMessages[locale].title,
                onPress: () => router.push({ pathname: '/tickets/[id]', params: { id } }),
              },
              {
                testID: 'trip-budget-open',
                label: t.personalBudget,
                onPress: () => router.push({ pathname: '/trips/[id]/budget', params: { id } }),
              },
            ]}
          />
          <Section title={t.tripManagement}>
            <EntryGroup
              entries={[
                {
                  testID: 'trip-settings',
                  label: t.tripSettings,
                  onPress: () => router.push({ pathname: '/trips/[id]/settings', params: { id } }),
                },
                {
                  testID: 'trip-members',
                  label: t.tripMembers,
                  onPress: () => router.push({ pathname: '/trips/[id]/members', params: { id } }),
                },
              ]}
            />
          </Section>
          <Section title={t.tripDetails}>
            <Card>
              {!past && (!ongoing || !itinerary.data || itinerary.isError) && (
                <DetailRow
                  testID="trip-group-spent"
                  label={t.todayGroupSpent}
                  value={money(trip.todayGroupSpent)}
                />
              )}
              <DetailRow
                label={t.startDate}
                value={trip.startDate ? date(trip.startDate) : t.notSet}
              />
              <DetailRow label={t.endDate} value={trip.endDate ? date(trip.endDate) : t.notSet} />
              <DetailRow label={t.memberCount} value={String(trip.memberCount)} />
              <DetailRow
                testID="trip-budget"
                label={t.budgetTotal}
                value={trip.budgetTotal === null ? t.notSet : money(trip.budgetTotal)}
              />
              <DetailRow label={t.expenseCount} value={String(trip.expenseCount)} />
              <Copy>{t[trip.role]}</Copy>
              <Copy>{t.baseCurrency}</Copy>
              {(!!trip.destination || !!trip.description) && (
                <TripSupplement
                  key={id}
                  destination={trip.destination}
                  description={trip.description}
                />
              )}
            </Card>
          </Section>
          <Action
            testID="trip-refresh"
            secondary
            label={query.isFetching ? t.loading : t.refresh}
            busy={query.isFetching}
            disabled={!online}
            onPress={() => {
              void query.refetch();
              if (past) void settlement.refetch();
            }}
          />
        </>
      )}
    </Page>
  );
}

export function TripSupplement({
  destination,
  description,
}: {
  destination: string | null;
  description: string | null;
}) {
  const [expanded, setExpanded] = useState(false);
  const t = useMessages();
  const p = usePalette();
  return (
    <>
      <Pressable
        testID="trip-supplement"
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        accessibilityLabel={t.moreAboutTrip}
        onPress={() => setExpanded((value) => !value)}
        style={{
          minHeight: sizing.touch,
          paddingVertical: spacing.compact,
          justifyContent: 'center',
        }}
      >
        <Text style={[typography.body, { color: p.primary, fontWeight: '600' }]}>
          {t.moreAboutTrip}
        </Text>
      </Pressable>
      {expanded && (
        <>
          {!!destination && <Copy>{destination}</Copy>}
          {!!description && <Copy>{description}</Copy>}
        </>
      )}
    </>
  );
}
