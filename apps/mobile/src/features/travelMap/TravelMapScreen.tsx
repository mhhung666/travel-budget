import { useEffect, useMemo, useState, useSyncExternalStore, useRef } from 'react';
import { ActivityIndicator, FlatList, Pressable, View, useWindowDimensions } from 'react-native';
import { router, useIsFocused } from 'expo-router';
import { focusManager, useQuery } from '@tanstack/react-query';
import type { MapTrip } from '@travel-budget/contracts';
import { ScreenFrame } from '@/components/frame';
import { Text } from '@/components/Text';
import { Action, Icon, Notice, usePalette } from '@/components/ui';
import { NavigationMenu } from '@/components/NavigationMenu';
import { goBack } from '@/components/navigation';
import { useAuth } from '@/features/auth/AuthProvider';
import { useDraftCatalog } from '@/features/localDrafts/provider';
import { useLocalClock } from '@/providers/useLocalClock';
import { useOnline } from '@/providers/useOnline';
import { useAppLocale, useMessages } from '@/i18n/useMessages';
import { mapMessages } from '@/i18n/mapMessages';
import { localDate } from '@/i18n/format';
import { sizing, radius, spacing, typography } from '@/theme/tokens';
import { travelMapOptions } from './queries';
import { mapModel, tripYears, type Layer } from './model';
import { mapRows, type MapRow } from './rows';
import { MapCanvas } from './MapCanvas';
import { PostcardViewer } from './PostcardViewer';

export function TravelMapScreen() {
  const { manager, user, status } = useAuth();
  if (status !== 'signedIn' || !user) return null;
  return (
    <MapSession
      key={[manager.api.environment, user.id, manager.getSignInVersion()].join(':')}
      actor={user.id}
    />
  );
}

type Filters = { year: number | null; request: Layer | null; selection: string[] };
type MapControls = { filters: Filters; update: (next: Filters) => void };

function MapSession({ actor }: { actor: string }) {
  const focused = useIsFocused();
  const active = useSyncExternalStore(focusManager.subscribe, () => focusManager.isFocused());
  const [filters, update] = useState<Filters>({ year: null, request: null, selection: [] });
  // Keep the controls within this sign-in, drop the private query on blur and refetch on return.
  if (!focused || !active) return null;
  return <PrivateMap actor={actor} filters={filters} update={update} />;
}

function PrivateMap({ actor, filters, update }: { actor: string } & MapControls) {
  const { manager } = useAuth(),
    { catalog } = useDraftCatalog();
  const online = useOnline(),
    today = useLocalClock(localDate);
  const t = mapMessages[useAppLocale()],
    common = useMessages(),
    p = usePalette();
  const scope = { environment: manager.api.environment, accountId: actor };
  const query = useQuery({
    ...travelMapOptions(manager, actor, today, catalog),
    enabled: online,
    // Recheck synchronous denials on every catalog update, keeping unchanged arrays stable.
    select: (trips) => trips.filter((trip) => catalog.isVisible(scope, trip.id)),
  });
  const trips = online && !query.isError && query.isFetchedAfterMount ? query.data : undefined;
  const [postcard, setPostcard] = useState<{ year: number | null } | null>(null);
  const { year } = filters;
  return (
    <ScreenFrame>
      <View style={{ backgroundColor: p.surface, borderBottomWidth: 1, borderColor: p.border }}>
        <View
          style={{
            minHeight: 56,
            flexDirection: 'row',
            alignItems: 'center',
            width: '100%',
            maxWidth: 700,
            alignSelf: 'center',
            paddingHorizontal: spacing.small,
          }}
        >
          <Pressable
            testID="map-back"
            onPress={() => goBack('/trips')}
            accessibilityRole="button"
            accessibilityLabel={t.back}
            style={iconButton}
          >
            <Icon name="chevron-left" color={p.text} />
          </Pressable>
          <Text
            accessibilityRole="header"
            style={{ flex: 1, fontWeight: '700', fontSize: 18, color: p.text }}
          >
            {t.title}
          </Text>
          {trips && (
            <Pressable
              testID="map-postcard"
              onPress={() => setPostcard({ year })}
              accessibilityRole="button"
              accessibilityLabel={t.postcard}
              style={iconButton}
            >
              <Icon name="postcard" color={p.primary} />
            </Pressable>
          )}
        </View>
      </View>
      {!trips ? (
        <View style={{ padding: spacing.medium, gap: spacing.medium }}>
          {!online ? (
            <Notice tone="warning">{t.online}</Notice>
          ) : query.isError ? (
            <>
              <Notice tone="danger">{t.mapError}</Notice>
              <Action
                onPress={() => void query.refetch()}
                label={common.retry}
                busy={query.isFetching}
              />
            </>
          ) : (
            <ActivityIndicator color={p.primary} accessibilityLabel={common.loading} />
          )}
        </View>
      ) : (
        <>
          <MapContent
            trips={trips}
            filters={filters}
            update={update}
            refresh={() => void query.refetch()}
            refreshing={query.isRefetching}
          />
          {postcard && (
            <PostcardViewer
              trips={trips}
              year={postcard.year}
              today={today}
              close={() => setPostcard(null)}
            />
          )}
        </>
      )}
    </ScreenFrame>
  );
}

const iconButton = {
  minWidth: sizing.touch,
  minHeight: sizing.touch,
  alignItems: 'center',
  justifyContent: 'center',
} as const;
type Props = MapControls & {
  trips: MapTrip[];
  refresh: () => void;
  refreshing: boolean;
};

function MapContent({ trips, filters, update, refresh, refreshing }: Props) {
  const p = usePalette(),
    locale = useAppLocale(),
    t = mapMessages[locale],
    common = useMessages();
  const { request, year, selection } = filters;
  const list = useRef<FlatList<MapRow>>(null);
  const years = useMemo(() => tripYears(trips), [trips]);
  const data = useMemo(
    () => mapModel(trips, locale, year, request),
    [trips, locale, year, request]
  );
  const { pins, layer } = data;
  const focus = useMemo(
    () => pins.filter((place) => selection.includes(place.key)),
    [selection, pins]
  );
  const group = layer === 'countries' && focus.length > 1;
  const { title, detail, rows, missingHeading } = useMemo(
    () => mapRows(data, focus, locale),
    [data, focus, locale]
  );
  const [container, setContainer] = useState(0);
  const height = Math.round(Math.max(290, Math.min(490, useWindowDimensions().height * 0.46)));
  const width = container - 2 * spacing.compact;
  useEffect(() => {
    list.current?.scrollToOffset({ offset: 0, animated: false });
  }, [layer, year, selection]);
  const show = (layer: Layer | null, nextYear = year) =>
    update({ request: layer, selection: [], year: nextYear });
  const open = (keys: string[]) => {
    const place =
      keys.length === 1 && (layer === 'countries' || layer === 'density')
        ? pins.find((p) => p.key === keys[0])
        : undefined;
    update({
      year,
      request: place ? (place.planned ? 'planned' : 'footprints') : request,
      selection: keys,
    });
  };
  return (
    <View
      style={{ flex: 1, alignSelf: 'center', width: '100%', maxWidth: 700 }}
      onLayout={(e) => setContainer(Math.floor(e.nativeEvent.layout.width))}
    >
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          paddingHorizontal: spacing.compact,
          paddingVertical: spacing.small,
          gap: spacing.small,
        }}
      >
        <View
          style={{
            flexDirection: 'row',
            borderRadius: radius.control,
            backgroundColor: p.border,
            padding: 2,
          }}
        >
          {(['footprints', 'planned'] as const).map((id) => (
            <Pressable
              key={id}
              accessibilityRole="tab"
              accessibilityState={{ selected: layer === id }}
              testID={'map-' + id}
              onPress={() => show(id)}
              style={{
                ...iconButton,
                paddingHorizontal: spacing.small,
                borderRadius: radius.control - 2,
                backgroundColor: layer === id ? p.primary : undefined,
              }}
            >
              <Text
                style={[
                  typography.label,
                  { color: layer === id ? p.onPrimary : p.text, fontWeight: '600' },
                ]}
              >
                {t[id]}
              </Text>
            </Pressable>
          ))}
        </View>
        <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center' }}>
          {!!years.length && (
            <NavigationMenu
              title={t.year}
              label={String(year ?? t.allYears)}
              closeLabel={common.close}
              icon="calendar"
              testID="map-year"
              choices={[null, ...years].map((y) => ({
                label: String(y ?? t.allYears),
                selected: year === y,
                testID: 'map-year-' + (y ?? 'all'),
                onPress: () => {
                  show(layer === 'countries' || layer === 'density' ? layer : null, y);
                },
              }))}
            />
          )}
        </View>
        <NavigationMenu
          title={t.layers}
          label={layer === 'countries' ? t.country : layer === 'density' ? t.modeHeat : t.layers}
          iconOnly
          closeLabel={common.close}
          icon="layers"
          testID="map-layers"
          choices={[
            {
              label: t.country,
              selected: layer === 'countries',
              icon: 'map',
              testID: 'map-countries',
              onPress: () => show('countries'),
            },
            {
              label: t.modeHeat,
              selected: layer === 'density',
              icon: 'map-pin',
              testID: 'map-density',
              onPress: () => show('density'),
            },
          ]}
        />
      </View>
      <FlatList
        ref={list}
        data={rows}
        testID="map-list"
        keyExtractor={(item) => item.key}
        refreshing={refreshing}
        onRefresh={refresh}
        contentContainerStyle={{ paddingHorizontal: spacing.compact, paddingBottom: spacing.large }}
        ListHeaderComponent={
          <>
            {width > 0 && (
              <MapCanvas
                key={[width, height, year, layer, group ? selection.join(';') : ''].join(':')}
                width={width}
                height={height}
                data={data}
                pins={group ? focus : pins}
                selected={focus.length === 1 ? focus[0].key : undefined}
                onSelect={open}
              />
            )}
            <View
              style={{
                minHeight: 70,
                flexDirection: 'row',
                alignItems: 'center',
                gap: spacing.small,
                paddingVertical: spacing.compact,
                paddingHorizontal: spacing.tiny,
              }}
            >
              <View style={{ flex: 1, gap: spacing.tiny }}>
                <Text
                  accessibilityRole="header"
                  accessibilityLiveRegion="polite"
                  style={[typography.section, { color: p.text, fontWeight: '700' }]}
                >
                  {title}
                </Text>
                {!!detail && <Text style={[typography.label, { color: p.muted }]}>{detail}</Text>}
              </View>
              {!!focus.length && (
                <Action
                  testID="map-clear"
                  compact
                  variant="ghost"
                  onPress={() => open([])}
                  label={t.clearPlace}
                />
              )}
            </View>
          </>
        }
        renderItem={({ item, index }) => (
          <>
            {missingHeading && index === pins.length && (
              <Text style={[typography.label, { color: p.muted, marginVertical: spacing.small }]}>
                {missingHeading}
              </Text>
            )}
            <Pressable
              accessibilityRole="button"
              testID={'map-row-' + index}
              onPress={() => {
                const target = item.target;
                if ('id' in target)
                  router.push({
                    pathname: '/trips/[id]/itinerary',
                    params: { id: target.id, fromMap: '1' },
                  });
                else open(target.places);
              }}
              style={({ pressed }) => ({
                minHeight: 61,
                flexDirection: 'row',
                alignItems: 'center',
                gap: spacing.small,
                paddingVertical: spacing.small,
                paddingHorizontal: spacing.compact,
                borderRadius: radius.control,
                marginBottom: spacing.tiny,
                backgroundColor: pressed ? p.selected : p.surface,
              })}
            >
              <Icon name={'id' in item.target ? 'trips' : 'map-pin'} color={p.primary} />
              <View style={{ flex: 1 }}>
                <Text style={[typography.body, { fontWeight: '600', color: p.text }]}>
                  {item.title}
                </Text>
                {item.detail && (
                  <Text style={[typography.meta, { color: p.muted }]}>{item.detail}</Text>
                )}
              </View>
              {item.badge && (
                <Text
                  style={[
                    typography.meta,
                    { maxWidth: '36%', fontWeight: '600', color: p.primary },
                  ]}
                >
                  {item.badge}
                </Text>
              )}
              <Icon name="chevron-right" color={p.muted} />
            </Pressable>
          </>
        )}
      />
    </View>
  );
}
