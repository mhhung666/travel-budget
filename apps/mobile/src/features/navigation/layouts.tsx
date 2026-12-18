import { Tabs, router, useLocalSearchParams, usePathname } from 'expo-router';
import { useEffect, useRef, type ComponentProps } from 'react';
import { Pressable, View } from 'react-native';
import { Text } from '@/components/Text';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { NavigationMenu, type NavigationChoice } from '@/components/NavigationMenu';
import { ScrollChromeProvider } from '@/components/scrollChrome';
import { useNavigationFit, type NavigationFit } from '@/components/navigationFit';
import { ContentInsets, useContentEdges } from '@/components/frame';
import { Action, Icon, Notice, Page, usePalette } from '@/components/ui';
import { useMessages, useAppLocale } from '@/i18n/useMessages';
import { mapMessages } from '@/i18n/mapMessages';
import { radius, sizing, spacing, typography } from '@/theme/tokens';
import { useTrip } from '@/features/trips/queries';
import { useAuth } from '@/features/auth/AuthProvider';
import { isAccessDenied } from '@/features/auth/errorMessage';
import { useDraftCatalog } from '@/features/localDrafts/provider';
import { useExpenseOptions } from '@/features/expenses/entryQueries';
import { useOnline } from '@/providers/useOnline';

import { selectTab, type TabBarProps } from '@/components/tabNavigation';
type LayoutProps = Parameters<NonNullable<ComponentProps<typeof Tabs>['layout']>>[0];
function NavigationItem({
  label,
  selected = false,
  onPress,
  testID,
  onTextLayout,
}: {
  label: string;
  selected?: boolean;
  onPress: () => void;
  testID: string;
  onTextLayout?: NavigationFit['onTextLayout'];
}) {
  const p = usePalette();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="tab"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: sizing.touch,
        flex: 1,
        padding: spacing.small,
        alignItems: 'center',
        justifyContent: 'center',
        gap: spacing.tiny,
        backgroundColor: pressed ? p.selected : p.surface,
      })}
    >
      {selected && (
        <View
          style={{
            position: 'absolute',
            top: 0,
            width: 36,
            height: 3,
            borderRadius: 2,
            backgroundColor: p.primary,
          }}
        />
      )}
      <Text
        onTextLayout={onTextLayout}
        style={[
          typography.label,
          {
            color: selected ? p.primary : p.text,
            textAlign: 'center',
            fontWeight: selected ? '700' : '500',
          },
        ]}
      >
        {label}
      </Text>
    </Pressable>
  );
}
function useGlobalAction(pathname: string) {
  const opening = useRef(false);
  useEffect(() => {
    opening.current = false;
  }, [pathname]);
  // These three routes are screens above the tabs. Dismissing one returns to the same
  // list, archive selection and scroll position without creating a second tab navigator.
  return (href: '/work' | '/record' | '/stats') => {
    if (opening.current) return;
    opening.current = true;
    router.push(href);
  };
}

export function GlobalTabBar(
  props: TabBarProps & {
    compact?: boolean;
    fit?: NavigationFit;
    menu?: boolean;
  }
) {
  const p = usePalette();
  const t = useMessages();
  const insets = useSafeAreaInsets();
  const pathname = usePathname();
  const open = useGlobalAction(pathname);
  const selected = props.state.routes[props.state.index].name;
  const choices: (NavigationChoice & { short?: string })[] = [
    {
      label: t.navTrips,
      icon: 'trips',
      selected: selected === 'trips',
      testID: 'nav-trips',
      onPress: () => {
        if (selected === 'trips' && pathname.startsWith('/trips/')) router.dismissTo('/trips');
        else selectTab(props, 'trips');
      },
    },
    {
      label: t.localWork,
      short: t.navWork,
      icon: 'ledger',
      testID: 'nav-work',
      onPress: () => open('/work'),
    },
    {
      label: t.recordExpense,
      short: t.navRecord,
      icon: 'record',
      testID: 'nav-record',
      onPress: () => open('/record'),
    },
    { label: t.navStats, icon: 'stats', testID: 'nav-stats', onPress: () => open('/stats') },
    {
      label: t.myAccount,
      icon: 'user',
      selected: selected === 'me',
      testID: 'nav-me',
      onPress: () => selectTab(props, 'me'),
    },
  ];
  if (props.menu)
    return (
      <NavigationMenu
        testID="global-navigation-menu"
        title={t.navigationMenu}
        label={selected === 'me' ? t.myAccount : t.navTrips}
        closeLabel={t.closeNavigation}
        choices={choices}
      />
    );
  if (props.compact) return null;
  return (
    <View
      onLayout={props.fit?.onLayout}
      style={{
        flexDirection: 'row',
        paddingBottom: insets.bottom,
        paddingLeft: insets.left,
        paddingRight: insets.right,
        backgroundColor: p.surface,
        borderTopWidth: sizing.border,
        borderTopColor: p.border,
      }}
    >
      {choices.map(({ testID, label, short, icon, selected, onPress }) => {
        const primary = testID === 'nav-record';
        const color = selected || primary ? p.primary : p.muted;
        return (
          <Pressable
            key={testID}
            testID={testID}
            accessibilityRole={selected === undefined ? 'button' : 'tab'}
            accessibilityLabel={label}
            accessibilityState={selected === undefined ? undefined : { selected }}
            onPress={onPress}
            style={({ pressed }) => ({
              flex: 1,
              minHeight: sizing.touch,
              alignItems: 'center',
              justifyContent: 'flex-end',
              paddingTop: spacing.tiny,
              paddingBottom: spacing.tiny,
              paddingHorizontal: 2,
              backgroundColor: pressed ? p.selected : p.surface,
            })}
          >
            {selected && (
              <View
                style={{
                  position: 'absolute',
                  top: 0,
                  width: 32,
                  height: 3,
                  borderRadius: radius.badge,
                  backgroundColor: p.primary,
                }}
              />
            )}
            <View
              style={{
                width: 36,
                height: 36,
                alignItems: 'center',
                justifyContent: 'center',
                borderRadius: radius.badge,
                backgroundColor: primary ? p.primary : 'transparent',
              }}
            >
              {icon && <Icon name={icon} color={primary ? p.onPrimary : color} />}
            </View>
            <Text
              onTextLayout={props.fit?.onTextLayout}
              style={{
                fontSize: 11,
                lineHeight: 16,
                textAlign: 'center',
                fontWeight: selected || primary ? '700' : '500',
                color,
              }}
            >
              {short ?? label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}
export function GlobalLayout() {
  const p = usePalette();
  const t = useMessages();
  const fit = useNavigationFit(
    `${t.navTrips}:${t.navWork}:${t.navRecord}:${t.navStats}:${t.myAccount}`
  );
  return (
    <Tabs
      backBehavior="history"
      screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: p.background } }}
      layout={(props) => (
        <ScrollChromeProvider header={fit.compact ? <GlobalTabBar {...props} menu /> : null}>
          <ContentInsets
            edges={fit.compact ? ['top', 'bottom', 'left', 'right'] : ['top', 'left', 'right']}
          >
            {props.children}
          </ContentInsets>
        </ScrollChromeProvider>
      )}
      tabBar={(props) => <GlobalTabBar {...props} compact={fit.compact} fit={fit} />}
    >
      <Tabs.Screen name="trips" />
      <Tabs.Screen name="me" />
    </Tabs>
  );
}

function TripChrome({ children, state, navigation }: LayoutProps) {
  const { id, fromMap } = useLocalSearchParams<{ id: string; fromMap?: string }>();
  const mapLabel = mapMessages[useAppLocale()].returnToMap;
  const parentEdges = useContentEdges();
  const t = useMessages();
  const p = usePalette();
  const online = useOnline();
  const { manager, user } = useAuth();
  const { catalog } = useDraftCatalog();
  const query = useTrip(id);
  const options = useExpenseOptions(id);
  const fit = useNavigationFit(`${t.itinerary}:${t.overview}:${t.expenses}:${t.settlement}`);
  const choices = [
    { name: 'itinerary', label: t.itinerary, testID: 'trip-itinerary' },
    { name: 'index', label: t.overview, testID: 'trip-tab-index' },
    { name: 'expenses', label: t.expenses, testID: 'trip-expenses' },
    { name: 'settlement', label: t.settlement, testID: 'trip-settlement' },
  ].map((choice) => ({
    ...choice,
    selected: state.routes[state.index].name === choice.name,
    onPress: () => selectTab({ state, navigation }, choice.name, { id }),
  }));
  const denied =
    isAccessDenied(query.error) ||
    (!!user &&
      !catalog.isVisible({ environment: manager.api.environment, accountId: user.id }, id));
  const menu = (
    <NavigationMenu
      key={id}
      testID="trip-navigation-menu"
      title={t.tripNavigation}
      label={choices.find((choice) => choice.selected)?.label ?? t.overview}
      closeLabel={t.closeNavigation}
      context={!denied ? query.data?.name : undefined}
      choices={choices}
      iconOnly={!fit.compact}
    />
  );
  const header = (
    <View
      // Measure the fixed row only: moving into padded content must not reset its overflow.
      onLayout={fit.compact ? undefined : fit.onLayout}
      style={{
        width: '100%',
        maxWidth: 640,
        alignSelf: 'center',
        paddingHorizontal: fit.compact ? 0 : spacing.medium,
        paddingVertical: spacing.small,
        gap: spacing.small,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.small }}>
        <View style={{ alignSelf: 'flex-start', maxWidth: '100%', flexShrink: 1 }}>
          <Action
            variant="ghost"
            icon="chevron-left"
            label={fromMap === '1' ? mapLabel : t.back}
            testID="trip-back"
            onPress={() => router.dismissTo(fromMap === '1' ? '/map' : '/trips')}
          />
        </View>
        <View
          style={{
            flex: 1,
            flexDirection: 'row',
            justifyContent: 'flex-end',
            alignItems: 'center',
            gap: spacing.small,
          }}
        >
          {!fit.compact && menu}
          {!!query.data && !denied && (
            <Pressable
              testID="trip-invitation"
              accessibilityRole="button"
              accessibilityLabel={t.inviteMembers}
              accessibilityState={{ disabled: !online }}
              disabled={!online}
              onPress={() => router.push({ pathname: '/trips/[id]/invitation', params: { id } })}
              style={{
                minWidth: sizing.touch,
                minHeight: sizing.touch,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Icon name="user-plus" color={online ? p.primary : p.onDisabled} />
            </Pressable>
          )}
        </View>
      </View>
      {fit.compact ? (
        menu
      ) : (
        <View
          style={{
            flexDirection: 'row',
            borderBottomWidth: sizing.border,
            borderBottomColor: p.border,
          }}
        >
          {choices.map(({ name, label, testID, selected, onPress }) => (
            <NavigationItem
              key={name}
              label={label}
              selected={selected}
              testID={testID}
              onTextLayout={fit.onTextLayout}
              // Unvisited sibling tabs have no params; retain this navigator's trip identity.
              onPress={onPress}
            />
          ))}
        </View>
      )}
    </View>
  );
  return (
    <View style={{ flex: 1, backgroundColor: p.background }}>
      {!fit.compact && (
        <SafeAreaView edges={['top', 'left', 'right']} style={{ backgroundColor: p.surface }}>
          {header}
        </SafeAreaView>
      )}
      <ScrollChromeProvider header={fit.compact ? header : null}>
        <ContentInsets
          edges={fit.compact ? parentEdges : parentEdges.filter((edge) => edge !== 'top')}
        >
          {denied ? (
            <Page>
              <Notice tone="danger">{t.notFound}</Notice>
              <Action
                label={t.retry}
                disabled={!online}
                busy={query.isFetching || options.isFetching}
                onPress={() => {
                  void query.refetch();
                  void options.refetch();
                }}
              />
            </Page>
          ) : (
            children
          )}
        </ContentInsets>
      </ScrollChromeProvider>
    </View>
  );
}
export function TripLayout() {
  const t = useMessages();
  return (
    <Tabs
      backBehavior="none"
      screenOptions={{ headerShown: false }}
      tabBar={() => null}
      layout={(props) => <TripChrome {...props} />}
    >
      <Tabs.Screen name="itinerary" options={{ title: t.itinerary }} />
      <Tabs.Screen name="index" options={{ title: t.overview }} />
      <Tabs.Screen name="expenses" options={{ title: t.expenses }} />
      <Tabs.Screen name="settlement" options={{ title: t.settlement }} />
    </Tabs>
  );
}
