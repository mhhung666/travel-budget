import { JourneyDemo } from './JourneyDemo';
import { TripsHeader, TripListClock } from './TripsHeader';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  FlatList,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  type TextInstance,
  View,
  findNodeHandle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ScrollChrome } from '@/components/scrollChrome';
import { ScreenFrame } from '@/components/frame';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { errorMessage, isAccessDenied } from '@/features/auth/errorMessage';
import { Action, Icon, Notice, Title, styles, usePalette } from '@/components/ui';
import { useMessages } from '@/i18n/useMessages';
import { radius, sizing, spacing, typography } from '@/theme/tokens';
import { useAuth } from '@/features/auth/AuthProvider';
import { useDraftCatalog } from '@/features/localDrafts/provider';
import type { Trip } from '@/api/contracts';
import { JourneySpotlight } from './JourneySpotlight';
import { TripCard } from './TripCard';
import { TripCardsLoading } from './TripCardLayout';
import { CopyInvitationAction } from './CopyInvitationAction';
import { PersonalArchive } from './PersonalArchive';
import { LocalWorkLink } from './LocalWorkLink';
import { useOnline } from '@/providers/useOnline';
import { useTripList } from './queries';
import { useTripShareEstimates } from './useTripShareEstimates';
import { groupHeading, visibleTripRows, usableTripCounts } from './tripListRows';

export function TripsScreen() {
  const params = useLocalSearchParams<{ archive?: string }>();
  const t = useMessages();
  const p = usePalette();
  const { manager, user } = useAuth();
  const owner = `${manager.api.environment}:${user?.id}:${manager.getSignInVersion()}`;
  const [archiveSelection, setArchiveSelection] = useState<{
    owner: string;
    value: 'unarchived' | 'archived';
  }>({ owner, value: params.archive === 'archived' ? 'archived' : 'unarchived' });
  const archive = archiveSelection.owner === owner ? archiveSelection.value : 'unarchived';
  useFocusEffect(
    useCallback(() => {
      if (params.archive !== 'archived') return;
      setArchiveSelection({ owner, value: 'archived' });
      // Consume the navigation request, so a later global entry can select this tab again.
      router.setParams({ archive: undefined });
    }, [params.archive, owner])
  );
  const setArchive = (value: 'unarchived' | 'archived') => setArchiveSelection({ owner, value });
  const [selected, setSelected] = useState<{ trip: Trip; owner: string } | null>(null);
  const [archiveBusy, setArchiveBusy] = useState(false);
  const [focusedTab, setFocusedTab] = useState<'unarchived' | 'archived' | null>(null);
  const [resultOwner, setResultOwner] = useState('');
  const resultKey = `${owner}:${archive}`;
  useEffect(() => {
    if (!resultOwner) return;
    const timer = setTimeout(() => setResultOwner(''), 3500);
    return () => clearTimeout(timer);
  }, [resultOwner]);
  const archiveSettled = useCallback(() => {
    setResultOwner(resultKey);
    setSelected(null);
  }, [resultKey]);
  const query = useTripList({ archive, sort: 'list' });
  const online = useOnline();
  const { catalog } = useDraftCatalog();
  const scope = user ? { environment: manager.api.environment, accountId: user.id } : null;
  const denied = isAccessDenied(query.error);
  const serviceUnavailable =
    query.isError && errorMessage(query.error, t) === t.tripListUnavailable;
  const items = query.data?.pages.flatMap((page) => page.items) ?? [];
  const trips =
    !scope || denied || serviceUnavailable
      ? []
      : visibleTripRows(items, (id) => catalog.isVisible(scope, id));
  const hidden = !!scope && catalog.hasDenied(scope);
  const estimates = useTripShareEstimates(trips, query.dataUpdatedAt);
  const counts = usableTripCounts(
    query.data?.pages[0]?.metadata,
    !!scope && !hidden && !query.isError && !query.isFetching
  );
  // A refresh can rename a trip, move it to another tab or remove access. Only an
  // in-flight archive may outlive its list row while we reconcile the result.
  const shown =
    selected &&
    selected.owner === owner &&
    scope &&
    !denied &&
    catalog.isVisible(scope, selected.trip.id)
      ? (trips.find((trip) => trip.id === selected.trip.id) ?? (archiveBusy ? selected.trip : null))
      : null;
  // Forget the selection before committing this render so it cannot reopen on a later page.
  if (selected && !shown) setSelected(null);
  const focusTarget = useRef<TextInstance>(null);
  const restoreFocus = () => {
    const handle = focusTarget.current && findNodeHandle(focusTarget.current);
    if (handle) AccessibilityInfo.setAccessibilityFocus(handle);
  };
  const closeMore = () => {
    if (!archiveBusy) setSelected(null);
  };

  const noTrips =
    archive === 'unarchived' &&
    !items.length &&
    !hidden &&
    !query.isError &&
    !!scope &&
    query.data?.pages[0]?.metadata?.counts.unarchived === 0 &&
    query.data.pages[0].metadata.counts.archived === 0 &&
    !query.isPending;
  // Web has both tabs in memory. On mobile the other tab may hold the only trips.
  const showClock = trips.length > 0 || !!counts?.archived || !!counts?.unarchived;
  const showTabs =
    archive === 'archived' || (query.data?.pages[0]?.metadata?.counts.archived ?? 0) > 0 || hidden;
  const { refresh } = query;
  useEffect(() => {
    if (hidden && online) void refresh();
  }, [hidden, online, refresh]);
  return (
    <ScreenFrame style={{ backgroundColor: p.surface }}>
      <TripsHeader heading={focusTarget} />
      <FlatList
        style={{ backgroundColor: p.background }}
        key={`${owner}:${archive}`}
        testID="trips-list"
        data={trips}
        keyExtractor={(trip) => trip.id}
        contentContainerStyle={[styles.page, { gap: 0, paddingTop: spacing.compact }]}
        refreshControl={
          <RefreshControl
            refreshing={query.isRefetching && !query.isFetchingNextPage}
            onRefresh={() => void query.refresh()}
            tintColor={p.primary}
          />
        }
        ListHeaderComponent={
          <View style={{ gap: spacing.compact, marginBottom: noTrips ? 0 : spacing.medium }}>
            <ScrollChrome />
            {!noTrips && (
              <View
                style={{
                  flexDirection: 'row',
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  gap: spacing.small,
                }}
              >
                {showClock && <TripListClock />}
                <View
                  style={{
                    marginLeft: 'auto',
                    flexDirection: 'row',
                    flexWrap: 'wrap',
                    gap: spacing.small,
                    maxWidth: '100%',
                  }}
                >
                  <Action
                    testID="create-trip"
                    variant="secondary"
                    compact
                    density="list"
                    icon="plus"
                    label={t.createTrip}
                    disabled={!online}
                    onPress={() => router.push('/trips/create')}
                  />
                  <Action
                    testID="join-trip"
                    variant="ghost"
                    compact
                    density="list"
                    icon="user-plus"
                    label={t.joinTrip}
                    disabled={!online}
                    onPress={() => router.push('/trips/join')}
                  />
                </View>
              </View>
            )}
            {archive === 'unarchived' && !!trips.length && (
              <JourneySpotlight
                trips={trips}
                online={online && !query.isError}
                version={query.dataUpdatedAt}
              />
            )}
            {showTabs && (
              <View
                accessibilityRole="tablist"
                style={{
                  flexWrap: 'wrap',
                  flexDirection: 'row',
                  gap: spacing.small,
                  borderBottomWidth: sizing.border,
                  borderColor: p.border,
                }}
              >
                {(['unarchived', 'archived'] as const).map((value) => {
                  const label = value === 'archived' ? t.archived : t.tripListGeneral;
                  const chosen = archive === value;
                  return (
                    <Pressable
                      key={value}
                      testID={`trips-${value}`}
                      accessibilityRole="tab"
                      accessibilityLabel={`${label}${counts ? ` (${counts[value]})` : ''}`}
                      accessibilityState={{ selected: chosen, disabled: archiveBusy }}
                      disabled={archiveBusy}
                      onFocus={() => setFocusedTab(value)}
                      onBlur={() => setFocusedTab(null)}
                      onPress={() => setArchive(value)}
                      style={({ pressed }) => ({
                        maxWidth: '100%',
                        minWidth: sizing.touch,
                        minHeight: sizing.touch,
                        paddingHorizontal: spacing.medium,
                        paddingVertical: spacing.small,
                        justifyContent: 'center',
                        alignItems: 'center',
                        borderTopWidth: 2,
                        borderLeftWidth: 2,
                        borderRightWidth: 2,
                        borderColor: focusedTab === value ? p.focus : 'transparent',
                        borderBottomWidth: 2,
                        borderBottomColor: chosen ? p.primary : 'transparent',
                        backgroundColor: pressed ? p.selected : 'transparent',
                      })}
                    >
                      <Text
                        style={[
                          typography.label,
                          {
                            color: chosen ? p.primary : p.muted,
                            fontWeight: chosen ? '700' : '400',
                          },
                        ]}
                      >
                        {label}
                        {counts ? ` (${counts[value]})` : ''}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            )}
            <LocalWorkLink alertsOnly />
            {!online && <Notice tone="warning">{t.offline}</Notice>}
            {query.isError && (
              <>
                <Notice tone={query.data && !denied ? 'warning' : 'danger'}>
                  {serviceUnavailable || !query.data || denied
                    ? errorMessage(query.error, t)
                    : t.staleData}
                </Notice>
                <Action
                  label={t.retry}
                  disabled={!online || query.isFetching}
                  onPress={() => void query.refresh()}
                />
              </>
            )}
          </View>
        }
        ListEmptyComponent={
          query.isPending ? (
            online ? (
              <TripCardsLoading archived={archive === 'archived'} />
            ) : undefined
          ) : !query.isError ? (
            <View
              testID="trips-empty"
              style={{
                marginTop: spacing.medium,
                alignItems: 'center',
                gap: spacing.small,
                paddingVertical: spacing.section,
                paddingHorizontal: spacing.medium,
                ...(noTrips && {
                  backgroundColor: p.surface,
                  borderRadius: radius.card,
                  borderWidth: 2,
                  borderColor: p.border,
                  borderStyle: 'dashed' as const,
                }),
              }}
            >
              <View
                style={{
                  borderRadius: radius.badge,
                  backgroundColor: p.selected,
                  width: 48,
                  height: 48,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Icon name="luggage" color={p.ticket} />
              </View>
              <Text
                accessibilityRole="header"
                style={[
                  typography.section,
                  { textAlign: 'center', color: p.text, fontWeight: '600' },
                ]}
              >
                {noTrips
                  ? t.noTrips
                  : archive === 'archived'
                    ? t.noArchivedTrips
                    : t.noGeneralTrips}
              </Text>
              <Text style={[typography.label, { color: p.muted, textAlign: 'center' }]}>
                {noTrips
                  ? t.noTripsHint
                  : archive === 'archived'
                    ? t.noArchivedTripsHint
                    : t.noGeneralTripsHint}
              </Text>
              {noTrips && (
                <View
                  style={{
                    gap: spacing.small,
                    width: '100%',
                    maxWidth: 320,
                    marginTop: spacing.small,
                  }}
                >
                  <Action
                    icon="plus"
                    density="list"
                    testID="create-trip"
                    label={t.createFirstTrip}
                    disabled={!online}
                    onPress={() => router.push('/trips/create')}
                  />
                  <Action
                    testID="join-trip"
                    icon="user-plus"
                    density="list"
                    variant="ghost"
                    label={t.joinTrip}
                    disabled={!online}
                    onPress={() => router.push('/trips/join')}
                  />
                  <JourneyDemo
                    member
                    disabled={!online}
                    onFinish={() => router.push('/trips/create')}
                  />
                </View>
              )}
              {!noTrips && archive === 'unarchived' && (counts?.archived ?? 0) > 0 && (
                <Action variant="ghost" label={t.archived} onPress={() => setArchive('archived')} />
              )}
              {archive === 'archived' && (
                <Action label={t.tripListGeneral} onPress={() => setArchive('unarchived')} />
              )}
            </View>
          ) : undefined
        }
        renderItem={({ item, index }) => {
          const group = groupHeading(trips, index);
          return (
            <View>
              {group && (
                <View
                  style={{
                    marginTop: index ? spacing.medium : spacing.small,
                    marginBottom: spacing.medium,
                  }}
                >
                  <Text
                    accessibilityRole="header"
                    style={{ fontSize: 18, lineHeight: 26, fontWeight: '600', color: p.text }}
                  >
                    {group === 'current'
                      ? t.currentTripsGroup
                      : group === 'no-date'
                        ? t.unscheduled
                        : group}
                  </Text>
                </View>
              )}
              <TripCard
                trip={item}
                estimate={estimates.get(item.id)}
                actions
                onMore={() => {
                  setResultOwner('');
                  setSelected({ trip: item, owner });
                }}
              />
            </View>
          );
        }}
        ListFooterComponent={
          query.hasNextPage && !denied && !serviceUnavailable ? (
            query.isFetchingNextPage ? (
              <TripCardsLoading archived={archive === 'archived'} count={1} />
            ) : (
              <Action
                testID="trips-load-more"
                variant="secondary"
                label={t.loadMore}
                disabled={!online}
                onPress={() => void query.fetchNextPage()}
              />
            )
          ) : undefined
        }
      />
      {resultOwner === resultKey && (
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            bottom: spacing.medium,
            alignSelf: 'center',
            maxWidth: '90%',
          }}
        >
          <Notice testID="trip-archive-result" tone="success" announce="polite" role="status">
            {archive === 'unarchived' ? t.archiveSuccess : t.restoreSuccess}
          </Notice>
        </View>
      )}
      <Modal
        visible={!!shown}
        transparent
        animationType="slide"
        onRequestClose={closeMore}
        onDismiss={restoreFocus}
      >
        <View style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: `${p.scrim}99` }}>
          <Pressable
            accessible={false}
            disabled={archiveBusy}
            onPress={closeMore}
            style={{ flex: 1, minHeight: sizing.touch }}
          />
          <SafeAreaView
            edges={['bottom', 'left', 'right']}
            accessibilityViewIsModal
            style={{
              maxHeight: '85%',
              backgroundColor: p.background,
              borderTopLeftRadius: radius.card,
              borderTopRightRadius: radius.card,
            }}
          >
            <ScrollView contentContainerStyle={styles.page}>
              {shown && (
                <View accessibilityViewIsModal style={{ gap: spacing.medium }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.small }}>
                    <View style={{ flex: 1 }}>
                      <Title>{shown.name}</Title>
                    </View>
                    <Action
                      testID="trip-more-close"
                      variant="ghost"
                      compact
                      density="list"
                      label={t.close}
                      disabled={archiveBusy}
                      onPress={closeMore}
                    />
                  </View>
                  <Action
                    testID="trip-more-overview"
                    variant="secondary"
                    icon="trips"
                    label={t.overview}
                    disabled={archiveBusy}
                    onPress={() => {
                      if (archiveBusy) return;
                      setSelected(null);
                      router.push({ pathname: '/trips/[id]', params: { id: shown.id } });
                    }}
                  />
                  <CopyInvitationAction key={shown.id} tripId={shown.id} disabled={archiveBusy} />
                  <PersonalArchive
                    tripId={shown.id}
                    archived={shown.archived}
                    onCloseBlocked={setArchiveBusy}
                    onSettled={archiveSettled}
                  />
                </View>
              )}
            </ScrollView>
          </SafeAreaView>
        </View>
      </Modal>
    </ScreenFrame>
  );
}
