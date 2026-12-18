import { TripTodayCard } from './TripToday';
import { BudgetPacePanel } from './BudgetPacePanel';
import { budgetPaceMessages } from '@/i18n/budgetPaceMessages';
import { todayMessages } from '@/i18n/todayMessages';
import { beforeEach, expect, it, vi } from 'vitest';
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { messages } from '@/i18n/messages';
import { colors } from '@/theme/tokens';
import { formatDate, money } from '@/i18n/format';
import type { TripListMetadata } from '@travel-budget/contracts';
import type { Trip } from '@/api/contracts';
import { CopyInvitationAction } from './CopyInvitationAction';
import { TripsScreen } from './TripsScreen';
import { TripListClock } from './TripsHeader';
import { JourneySpotlight } from './JourneySpotlight';
import { TripRecap } from './TripRecap';
import { TripScreen, TripSupplement } from './TripScreen';
import { TripCard } from './TripCard';
import {
  TripCardLayout,
  TripCardSummary,
  TripCardsLoading,
  TripCardSkeleton,
} from './TripCardLayout';
import { TripFinancialSummary, tripDates } from './TripSummary';
import { LocalWorkLink } from './LocalWorkLink';
import { EntryGroup } from '@/components/EntryGroup';
vi.mock('./useTripShareEstimates', () => ({ useTripShareEstimates: () => new Map() }));
vi.mock('./usePersonalBudget', () => ({
  usePersonalBudget: (source: unknown) => source && h.budget,
}));

const h = vi.hoisted(() => ({
  params: {} as { archive?: string },
  locale: 'en' as keyof typeof messages,
  dark: false,
  fontScale: 1,
  width: 390,
  measuredWidth: 0,
  platform: 'ios',
  effects: [] as (() => void)[],
  announce: vi.fn(),
  expanded: false,
  resultOwner: '',
  archiveSelection: { owner: 'https://test/api/v1:account:1', value: 'unarchived' },
  selected: null as { trip: Trip; owner: string } | null,
  online: true,
  itineraryError: null as null | string,
  budget: null as unknown,
  recap: { data: undefined as unknown, error: undefined as unknown },
  user: { id: 'account' } as { id: string } | null,
  deniedIds: [] as string[],
  push: vi.fn(),
  visible: vi.fn(),
  list: {
    data: undefined as { pages: { items: Trip[]; metadata?: TripListMetadata }[] } | undefined,
    error: undefined as unknown,
    isPending: false,
    isError: false,
    isRefetching: false,
    isFetching: false,
    hasNextPage: false,
    isFetchingNextPage: false,
    refetch: vi.fn(),
    fetchNextPage: vi.fn(),
  },
  trip: {
    data: undefined as
      | (Trip & {
          role: 'admin' | 'member';
          expenseCount: number;
          budgetTotal: number | null;
          todayGroupSpent: number;
        })
      | undefined,
    error: undefined as unknown,
    isError: false,
    isPending: false,
    isFetching: false,
    refetch: vi.fn(),
  },
  queue: {
    data: [] as { status: string; environment: string; accountId: string; tripId: string | null }[],
    isPending: false,
    isError: false,
  },
  operations: {
    data: [] as { status: string; environment: string; accountId: string; tripId: string | null }[],
    isPending: false,
    isError: false,
  },
}));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useEffect: (effect: () => void) => {
    h.effects.push(effect);
  },
  useRef: (current: unknown) => ({ current }),
  useCallback: (fn: unknown) => fn,
  useState: (initial: unknown) =>
    initial && typeof initial === 'object' && 'value' in initial
      ? [
          h.archiveSelection,
          (value: typeof h.archiveSelection) => {
            h.archiveSelection = value;
          },
        ]
      : initial === null
        ? [
            h.selected,
            (value: { trip: Trip; owner: string } | null) => {
              h.selected = value;
            },
          ]
        : typeof initial === 'string'
          ? [
              h.resultOwner,
              (value: string) => {
                h.resultOwner = value;
              },
            ]
          : typeof initial === 'number'
            ? [
                h.measuredWidth,
                (value: number) => {
                  h.measuredWidth = value;
                },
              ]
            : [
                h.expanded,
                (value: (old: boolean) => boolean) => {
                  h.expanded = value(h.expanded);
                },
              ],
}));
vi.mock('react-native', () => ({
  ...Object.fromEntries(
    [
      'Text',
      'View',
      'Pressable',
      'FlatList',
      'RefreshControl',
      'ActivityIndicator',
      'Modal',
      'ScrollView',
    ].map((name) => [name, name])
  ),
  useWindowDimensions: () => ({ width: h.width, fontScale: h.fontScale }),
  Platform: {
    get OS() {
      return h.platform;
    },
  },
  AccessibilityInfo: { announceForAccessibilityWithOptions: h.announce },
}));
vi.mock('expo-router', () => ({
  router: {
    push: h.push,
    setParams: (params: object) => {
      h.params = params;
    },
  },
  useIsFocused: () => true,
  useLocalSearchParams: () => h.params,
  useFocusEffect: (fn: () => void) => fn(),
}));
vi.mock('@/components/frame', () => ({ ScreenFrame: 'ScreenFrame' }));
vi.mock('@/components/ui', async () => {
  const { colors } = await import('@/theme/tokens');
  return {
    ...Object.fromEntries(
      [
        'Action',
        'Badge',
        'Card',
        'Copy',
        'DetailRow',
        'Icon',
        'Metric',
        'Notice',
        'Page',
        'Section',
        'Title',
      ].map((name) => [name, name])
    ),
    styles: { page: {} },
    usePalette: () => colors[h.dark ? 'dark' : 'light'],
  };
});
vi.mock('@/i18n/useMessages', async () => {
  const { messages } = await import('@/i18n/messages');
  return { useMessages: () => messages[h.locale], useAppLocale: () => h.locale };
});
vi.mock('@/features/auth/AuthProvider', () => ({
  useAuth: () => ({
    status: 'signedIn',
    user: h.user,
    manager: { api: { environment: 'https://test/api/v1' }, getSignInVersion: () => 1 },
  }),
}));
vi.mock('@/features/localDrafts/provider', () => ({
  useDraftCatalog: () => ({
    catalog: { isVisible: h.visible, hasDenied: () => h.deniedIds.length > 0 },
  }),
}));
vi.mock('@/features/auth/errorMessage', () => ({
  isAccessDenied: (error: unknown) => error === 'denied',
  errorMessage: () => 'Failure',
}));
vi.mock('@/providers/useOnline', () => ({ useOnline: () => h.online }));
vi.mock('@/features/settlement/queries', () => ({ useSettlement: () => h.recap }));
vi.mock('@/features/itinerary/queries', () => ({
  useItinerary: () => ({ data: undefined, error: h.itineraryError, isError: !!h.itineraryError }),
}));
vi.mock('./queries', () => ({
  useTripClock: () => new Date(2026, 9, 9, 10),
  useTripList: () => ({ ...h.list, refresh: h.list.refetch }),
  useTripOverview: () => ({ query: h.trip, now: new Date(2026, 9, 9, 9, 0) }),
}));
vi.mock('expo-clipboard', () => ({ setStringAsync: vi.fn() }));
vi.mock('./PersonalArchive', () => ({ PersonalArchive: 'PersonalArchive' }));
vi.mock('react-native-safe-area-context', () => ({ SafeAreaView: 'SafeAreaView' }));
vi.mock('@/features/expenses/entryProvider', () => ({
  useExpenseQueue: () => ({ records: h.queue }),
}));
vi.mock('@/features/tripEntry/provider', () => ({
  useTripEntry: () => ({ records: h.operations }),
}));

type Element = ReactElement<Record<string, unknown>>;
function nodes(node: ReactNode): Element[] {
  if (Array.isArray(node)) return node.flatMap(nodes);
  if (!isValidElement(node)) return [];
  const element = node as Element;
  if (element.type === TripCardLayout)
    return [
      element,
      ...nodes(TripCardLayout(element.props as Parameters<typeof TripCardLayout>[0])),
    ];
  if (element.type === EntryGroup)
    return [element, ...nodes(EntryGroup(element.props as Parameters<typeof EntryGroup>[0]))];
  return [element, ...nodes(element.props.children as ReactNode)];
}
function find(node: ReactNode, key: string, value: unknown) {
  const element = nodes(node).find((n) => n.props[key] === value);
  if (!element) throw new Error(`Missing ${key}=${String(value)}`);
  return element;
}
function content(node: ReactNode): string {
  if (Array.isArray(node)) return node.map(content).join('');
  if (isValidElement(node) && node.type === EntryGroup)
    return content(EntryGroup(node.props as Parameters<typeof EntryGroup>[0]));
  if (isValidElement(node)) return content((node as Element).props.children as ReactNode);
  return typeof node === 'string' || typeof node === 'number' ? String(node) : '';
}
function press(element: Element) {
  (element.props.onPress as () => void)();
}
function list() {
  return find(TripsScreen(), 'testID', 'trips-list');
}
const trip: Trip = {
  id: 'a',
  name: 'TEST '.repeat(30),
  archived: false,
  phase: 'ongoing',
  description: 'Private note',
  destination: 'TEST city',
  startDate: '2026-10-08',
  endDate: '2026-10-11',
  memberCount: 3,
  mySpent: 43.3,
  myBalance: -0.01,
};
it('opens the right settlement for a finished trip and hides stale or denied totals', () => {
  h.trip.data = {
    ...h.trip.data!,
    ledger: { baseCurrency: 'TWD', moneyScale: 2 },
    phase: 'past',
    expenseCount: 1,
    budgetTotal: 40,
    endDate: '2026-10-08',
  };
  h.recap.data = {
    ledger: { baseCurrency: 'TWD', moneyScale: 2 },
    balances: [
      { userId: 'account', totalOwed: 43.3, totalPaid: 43.29, balance: -0.01 },
      { userId: 'b', totalOwed: 10, totalPaid: 10.01, balance: 0.01 },
    ],
    totalExpenses: 53.3,
    payments: [],
    suggestedTransfers: [{ fromId: 'account', toId: 'b' }],
  };
  const read = () => nodes(TripScreen({ id: trip.id })).find((n) => n.type === TripRecap);
  const page = read();
  expect(page?.props.recap).toMatchObject({
    status: 'pay',
    share: 43.3,
    balance: 0.01,
    remaining: -3.3,
  });
  const receipt = TripRecap(page!.props as Parameters<typeof TripRecap>[0]);
  press(find(receipt, 'testID', 'recap-settlement'));
  expect(h.push).toHaveBeenCalledWith({ pathname: '/trips/[id]/settlement', params: { id: 'a' } });
  h.trip.data!.mySpent = 99;
  expect(read()).toBeUndefined();
  h.recap.error = 'denied';
  expect(nodes(TripScreen({ id: 'a' })).some((n) => n.props.testID === 'trip-add-expense')).toBe(
    false
  );
});

it('announces a supplemental personal estimate alongside the original ledger without converting debt', () => {
  const tree = TripCard({ trip, estimate: { amount: 1.35, currency: 'USD' } });
  const label = find(tree, 'testID', `trip-${trip.id}`).props.accessibilityLabel;
  expect(label).toContain('43.3 TWD ≈ 1.35 USD');
  expect(label).toContain('0.01 TWD');
  const same = TripCard({ trip, estimate: { amount: 43.3, currency: 'TWD' } });
  expect(find(same, 'testID', `trip-${trip.id}`).props.accessibilityLabel).not.toContain('≈');
});
beforeEach(() => {
  h.params = {};
  h.itineraryError = null;
  h.budget = null;
  h.recap = { data: undefined, error: undefined };
  vi.clearAllMocks();
  Object.assign(h, {
    locale: 'en',
    dark: false,
    fontScale: 1,
    width: 390,
    measuredWidth: 0,
    platform: 'ios',
    effects: [],
    expanded: false,
    resultOwner: '',
    online: true,
    user: { id: 'account' },
    deniedIds: [],
    archiveSelection: { owner: 'https://test/api/v1:account:1', value: 'unarchived' },
    selected: null,
  });
  h.visible.mockImplementation((_scope, id) => !h.deniedIds.includes(id));
  Object.assign(h.list, {
    data: { pages: [{ items: [trip] }] },
    error: undefined,
    isError: false,
    isPending: false,
    isRefetching: false,
    isFetching: false,
    hasNextPage: false,
    isFetchingNextPage: false,
  });
  Object.assign(h.trip, {
    data: { ...trip, role: 'member', expenseCount: 0, budgetTotal: null, todayGroupSpent: 0 },
    error: undefined,
    isError: false,
    isPending: false,
    isFetching: false,
  });
  Object.assign(h.queue, { data: [], isPending: false, isError: false });
  Object.assign(h.operations, { data: [], isPending: false, isError: false });
});

it.each(['zh', 'zh-CN', 'en', 'jp'] as const)(
  'keeps incomplete date-only values explicit in %s',
  (locale) => {
    const t = messages[locale];
    expect(tripDates({ startDate: null, endDate: null }, t)).toBe(t.unscheduled);
    expect(tripDates(trip, t, locale)).toBe(
      `${formatDate(trip.startDate!, locale)} — ${formatDate(trip.endDate!, locale)}`
    );
    expect(tripDates({ startDate: null, endDate: trip.endDate }, t, locale)).toBe(
      `${t.startDate}: ${t.notSet} · ${t.endDate}: ${formatDate(trip.endDate!, locale)}`
    );
    expect(tripDates({ startDate: trip.startDate, endDate: null }, t)).toContain(
      `${t.endDate}: ${t.notSet}`
    );
  }
);
it.each([
  [36.21, 'receivable'],
  [-0.01, 'payable'],
  [0, 'balanced'],
] as const)('shows the backend balance %s with its direction', (balance, label) => {
  const tree = TripFinancialSummary({ trip: { ...trip, myBalance: balance } });
  expect(find(tree, 'testID', 'trip-balance').props).toMatchObject({
    label: messages.en[label],
    value: money(Math.abs(balance)),
  });
  expect(find(tree, 'testID', 'trip-my-spent').props.value).toBe(money(43.3));
});
it('uses measured container width, including card padding and the page cap', () => {
  h.width = 1200;
  h.measuredWidth = 0;
  const tree = TripFinancialSummary({ trip });
  expect(tree.props.style.flexDirection).toBe('column');
  (tree.props.onLayout as (e: unknown) => void)({ nativeEvent: { layout: { width: 310 } } });
  expect(TripFinancialSummary({ trip }).props.style.flexDirection).toBe('column');
  (tree.props.onLayout as (e: unknown) => void)({ nativeEvent: { layout: { width: 600 } } });
  expect(TripFinancialSummary({ trip }).props.style.flexDirection).toBe('row');
  h.fontScale = 2;
  expect(TripFinancialSummary({ trip }).props.style.flexDirection).toBe('column');
});
it('keeps long archived names and truthful accounting in the accessible card, in both palettes', () => {
  for (const dark of [false, true]) {
    h.dark = dark;
    const card = TripCard({ trip: { ...trip, archived: true, myBalance: 0 } });
    const tree = find(card, 'testID', `trip-${trip.id}`);
    expect(tree.props.accessibilityLabel).toContain(trip.name);
    expect(tree.props.accessibilityLabel).toContain(messages.en.archived);
    expect(tree.props.accessibilityLabel).toContain(messages.en.balanced);
    expect(nodes(card).some((n) => n.props.numberOfLines !== undefined)).toBe(false);
    expect(card.props.style).toMatchObject({
      backgroundColor: colors[dark ? 'dark' : 'light'].surface,
    });
    expect(tree.props.style).not.toHaveProperty('backgroundColor');
    press(tree);
  }
  expect(h.push).toHaveBeenLastCalledWith({
    pathname: '/trips/[id]/itinerary',
    params: { id: 'a' },
  });
});
it('deduplicates paged trips while preserving refresh and load-more callbacks', () => {
  h.list.data!.pages.push({ items: [trip, { ...trip, id: 'b' }] });
  h.list.hasNextPage = true;
  const tree = list();
  expect((tree.props.data as Trip[]).map((t) => t.id)).toEqual(['a', 'b']);
  ((tree.props.refreshControl as Element).props.onRefresh as () => void)();
  press(tree.props.ListFooterComponent as Element);
  expect(h.list.refetch).toHaveBeenCalledOnce();
  expect(h.list.fetchNextPage).toHaveBeenCalledOnce();
});
it.each(['catalog', 'http', 'no-account'])(
  'hides cached names and figures after %s denial',
  (source) => {
    if (source === 'catalog') h.deniedIds = ['a'];
    if (source === 'http') {
      h.trip.error = h.list.error = 'denied';
      h.trip.isError = h.list.isError = true;
    }
    if (source === 'no-account') h.user = null;
    expect(list().props.data).toEqual([]);
    const overview = TripScreen({ id: 'a' });
    expect(content(overview)).not.toContain(trip.name);
    expect(nodes(overview).some((n) => n.props.testID === 'trip-add-expense')).toBe(false);
  }
);
it('retains authorized stale cards with a retry, but does not render an empty success after failure', () => {
  h.list.isError = true;
  h.list.error = 'network';
  expect(list().props.data).toHaveLength(1);
  expect(content(list().props.ListHeaderComponent as ReactNode)).toContain(messages.en.staleData);
  h.list.data = undefined;
  expect(list().props.ListEmptyComponent).toBeUndefined();
});
it('keeps an offline local entry and disables online create, join, and pagination', () => {
  h.online = false;
  h.list.hasNextPage = true;
  const tree = list();
  for (const id of ['create-trip', 'join-trip'])
    expect(find(tree.props.ListHeaderComponent as ReactNode, 'testID', id).props.disabled).toBe(
      true
    );
  expect((tree.props.ListFooterComponent as Element).props.disabled).toBe(true);
  press(find(LocalWorkLink(), 'testID', 'local-work'));
  expect(h.push).toHaveBeenCalledWith('/work');
});
it('places personal finances before add and metadata, with unset budget distinct from zero', () => {
  const tree = TripScreen({ id: 'a' });
  const all = nodes(tree);
  expect(all.findIndex((n) => n.type === TripFinancialSummary)).toBeLessThan(
    all.findIndex((n) => n.props.testID === 'trip-add-expense')
  );
  expect(all.findIndex((n) => n.props.testID === 'trip-add-expense')).toBeLessThan(
    all.findIndex((n) => n.props.testID === 'trip-budget')
  );
  expect(find(tree, 'testID', 'trip-budget').props.value).toBe(messages.en.notSet);
  h.trip.data!.budgetTotal = 0;
  expect(find(TripScreen({ id: 'a' }), 'testID', 'trip-budget').props.value).toBe(money(0));
  press(find(tree, 'testID', 'trip-add-expense'));
  expect(h.push).toHaveBeenCalledWith({
    pathname: '/trips/[id]/expenses/new',
    params: { id: 'a' },
  });
});
it('offers loading and error/retry without fabricated overview metrics', () => {
  h.trip.data = undefined;
  h.trip.isPending = true;
  expect(nodes(TripScreen({ id: 'a' })).some((n) => n.type === 'ActivityIndicator')).toBe(true);
  h.trip.isPending = false;
  h.trip.isError = true;
  const tree = TripScreen({ id: 'a' });
  expect(nodes(tree).some((n) => n.props.testID === 'trip-budget')).toBe(false);
  press(find(tree, 'label', messages.en.retry));
  expect(h.trip.refetch).toHaveBeenCalledOnce();
});
it('makes long supplement text reachable through an expanded disclosure', () => {
  const props = { destination: 'TEST city', description: 'Private note '.repeat(100) };
  expect(content(TripSupplement(props))).not.toContain(props.description);
  press(find(TripSupplement(props), 'testID', 'trip-supplement'));
  expect(find(TripSupplement(props), 'testID', 'trip-supplement').props.accessibilityState).toEqual(
    { expanded: true }
  );
  expect(content(TripSupplement(props))).toContain(props.description);
});
it('counts only unresolved queue and pending E operations without exposing payloads', () => {
  const scope = { environment: 'https://test/api/v1', accountId: 'account', tripId: 'trip' };
  h.queue.data = [
    { ...scope, status: 'resolved' },
    { ...scope, status: 'queued' },
  ];
  h.operations.data = [
    { ...scope, status: 'pending' },
    { ...scope, status: 'completed' },
  ];
  expect(content(LocalWorkLink())).toContain(`${messages.en.queueTitle}: 1`);
  expect(content(LocalWorkLink())).toContain(`${messages.en.pendingOperations}: 1`);
});
it('keeps the local destination while hiding zero counts, including zero beside a positive count', () => {
  expect(content(LocalWorkLink())).not.toContain(': 0');
  expect(find(LocalWorkLink(), 'testID', 'local-work').props.accessibilityLabel).toBe(
    messages.en.localWork
  );
  const scope = { environment: 'https://test/api/v1', accountId: 'account', tripId: 'a' };
  h.operations.data = [{ ...scope, status: 'pending' }];
  expect(content(LocalWorkLink())).not.toContain(messages.en.queueTitle);
  expect(find(LocalWorkLink(), 'testID', 'local-work').props.accessibilityLabel).toContain(
    `${messages.en.pendingOperations}: 1`
  );
});
it.each(['admin', 'member'] as const)(
  'keeps grouped destinations for %s, archived and offline trips with the current ID',
  (role) => {
    h.trip.data = { ...h.trip.data!, role, archived: true };
    h.online = false;
    for (const id of ['65a000000000000000000001', '65a000000000000000000002']) {
      const tree = TripScreen({ id });
      expect(find(tree, 'label', messages.en.archived)).toBeDefined();
      for (const [testID, pathname] of [
        ['trip-budget-open', '/trips/[id]/budget'],
        ['trip-settings', '/trips/[id]/settings'],
        ['trip-members', '/trips/[id]/members'],
      ]) {
        const row = find(tree, 'testID', testID);
        expect(row.props.disabled).not.toBe(true);
        press(row);
        expect(h.push).toHaveBeenLastCalledWith({ pathname, params: { id } });
      }
      expect(
        nodes(tree)
          .filter((n) => n.type === 'Action' && !n.props.secondary)
          .map((n) => n.props.testID)
      ).toEqual(['trip-add-expense']);
    }
  }
);
it('keeps create, join and local work reachable in an empty travel list', () => {
  h.list.data = { pages: [{ items: [] }] };
  const tree = list();
  expect(content(tree.props.ListEmptyComponent as ReactNode)).toContain(messages.en.noGeneralTrips);
  for (const [testID, path] of [
    ['create-trip', '/trips/create'],
    ['join-trip', '/trips/join'],
  ]) {
    press(find(tree.props.ListHeaderComponent as ReactNode, 'testID', testID));
    expect(h.push).toHaveBeenLastCalledWith(path);
  }
  press(find(LocalWorkLink(), 'testID', 'local-work'));
  expect(h.push).toHaveBeenLastCalledWith('/work');
});
it.each(['queue', 'operations'] as const)(
  'does not turn %s failure into zero, and retains the local link',
  (source) => {
    h[source].isError = true;
    const tree = LocalWorkLink();
    expect(content(tree)).toContain(messages.en.localStatusUnavailable);
    expect(content(tree)).not.toContain(': 0');
    expect(find(tree, 'testID', 'local-work')).toBeDefined();
  }
);
it('does not turn local loading into zero', () => {
  h.queue.isPending = true;
  expect(content(LocalWorkLink())).toContain(messages.en.loading);
  expect(content(LocalWorkLink())).not.toContain(': 0');
});

it('counts the same visible scopes and trip results as the recovery lists', () => {
  const scope = { environment: 'https://test/api/v1', accountId: 'account', tripId: 'trip' };
  h.deniedIds = ['hidden'];
  h.queue.data = [
    { ...scope, status: 'queued' },
    { ...scope, status: 'attention', tripId: 'hidden' },
    { ...scope, status: 'prepared', accountId: 'other' },
    { ...scope, status: 'queued', environment: 'https://other/api/v1' },
    { ...scope, status: 'resolved' },
  ];
  h.operations.data = [
    { ...scope, status: 'pending' },
    { ...scope, status: 'pending', tripId: 'hidden' },
    { ...scope, status: 'pending', accountId: 'other' },
    { ...scope, status: 'pending', environment: 'https://other/api/v1' },
    { ...scope, status: 'completed' },
  ];
  expect(content(LocalWorkLink())).toContain(`${messages.en.queueTitle}: 1`);
  expect(content(LocalWorkLink())).toContain(`${messages.en.pendingOperations}: 1`);
  h.deniedIds = ['trip', 'hidden'];
  expect(content(LocalWorkLink())).not.toContain(messages.en.queueTitle);
  expect(content(LocalWorkLink())).not.toContain(messages.en.pendingOperations);
  expect(find(LocalWorkLink(), 'testID', 'local-work')).toBeDefined();
  h.user = { id: 'other' };
  h.deniedIds = [];
  expect(content(LocalWorkLink())).toContain(`${messages.en.queueTitle}: 1`);
  expect(content(LocalWorkLink())).toContain(`${messages.en.pendingOperations}: 1`);
  h.queue.isError = true;
  expect(content(LocalWorkLink())).toContain(messages.en.localStatusUnavailable);
  expect(content(LocalWorkLink())).not.toContain(': 0');
});

it.each(['USD', 'JPY'] as const)(
  'B3 trip summaries use their own %s unit rather than default expense currency',
  (base) => {
    const t = {
      ...trip,
      ledger: { baseCurrency: base, moneyScale: 2 as const },
      mySpent: 0.01,
      myBalance: -0.01,
    };
    const view = TripFinancialSummary({ trip: t });
    expect(find(view, 'testID', 'trip-my-spent').props.value).toBe(
      `${base} · ${base === 'JPY' ? '¥' : '$'}0.01`
    );
    expect(find(view, 'testID', 'trip-balance').props.value).toBe(
      `${base} · ${base === 'JPY' ? '¥' : '$'}0.01`
    );
  }
);

const listMetadata: TripListMetadata = {
  archive: 'unarchived',
  sort: 'list',
  date: '2026-10-12',
  counts: { unarchived: 43, archived: 42 },
  quickAdd: { candidateCount: 43, ongoingCount: 0, directTripId: null },
};
it('uses full authorized totals for tabs and preserves the last restored archived empty page', () => {
  h.list.data = { pages: [{ items: [trip], metadata: listMetadata }] };
  let tree = list();
  expect(
    find(tree.props.ListHeaderComponent as ReactNode, 'testID', 'trips-unarchived').props
      .accessibilityLabel
  ).toBe('Trips (43)');
  expect(
    find(tree.props.ListHeaderComponent as ReactNode, 'testID', 'trips-archived').props
      .accessibilityLabel
  ).toBe('Archived (42)');
  press(find(tree.props.ListHeaderComponent as ReactNode, 'testID', 'trips-archived'));
  h.list.data = {
    pages: [
      {
        items: [],
        metadata: { ...listMetadata, archive: 'archived', counts: { unarchived: 85, archived: 0 } },
      },
    ],
  };
  tree = list();
  expect(content(tree.props.ListEmptyComponent as ReactNode)).toContain(
    messages.en.noArchivedTrips
  );
  expect(
    find(tree.props.ListHeaderComponent as ReactNode, 'testID', 'trips-archived')
  ).toBeDefined();
  press(find(tree.props.ListHeaderComponent as ReactNode, 'testID', 'trips-unarchived'));
  tree = list();
  expect(
    nodes(tree.props.ListHeaderComponent as ReactNode).some(
      (node) => node.props.testID === 'trips-archived'
    )
  ).toBe(false);
});
it('known catalog revocation suppresses full totals including trips absent from this page', () => {
  h.list.data = { pages: [{ items: [trip], metadata: listMetadata }] };
  h.deniedIds = ['different-page-id'];
  const header = list().props.ListHeaderComponent as ReactNode;
  expect(
    nodes(header).some(
      (node) =>
        String(node.props.accessibilityLabel ?? node.props.label).includes('(43)') ||
        String(node.props.accessibilityLabel ?? node.props.label).includes('(42)')
    )
  ).toBe(false);
});
function renderPass(row: Trip, online = true) {
  const pass = JourneySpotlight({ trips: [row], online, version: 1 })!;
  return (pass.type as (props: unknown) => ReactNode)(pass.props);
}

it('opens separate expense and budget destinations only for available personal figures', () => {
  h.budget = {
    startDate: trip.startDate,
    endDate: trip.endDate,
    day: '2026-10-09',
    total: 103.3,
    spent: trip.mySpent,
    todaySpent: 4,
  };
  const amounts = (tree: ReactNode) => nodes(tree).filter((n) => n.props.value && n.props.onPress);
  const tree = renderPass(trip);
  const cells = amounts(tree);
  expect(cells).toHaveLength(2);
  const [expense, budget] = cells.map((cell) =>
    (cell.type as (props: unknown) => ReactNode)(cell.props)
  );
  press(find(expense, 'testID', 'journey-expenses'));
  press(find(budget, 'testID', 'journey-budget'));
  expect(h.push.mock.calls).toEqual([
    [{ pathname: '/trips/[id]/expenses', params: { id: 'a' } }],
    [{ pathname: '/trips/[id]/budget', params: { id: 'a' } }],
  ]);
  expect(amounts(renderPass(trip, false))).toHaveLength(0);
  h.itineraryError = 'denied';
  expect(amounts(renderPass(trip))).toHaveLength(0);
});

it('opens the itinerary, a clean expense form without a stop, and the appropriate pre/post-trip actions', () => {
  const active = renderPass(trip);
  press(find(active, 'testID', 'journey-title'));
  press(find(active, 'testID', 'record-stop'));
  const before = renderPass({ ...trip, phase: 'upcoming', startDate: '2026-10-10' });
  press(find(before, 'testID', 'journey-budget'));
  press(find(before, 'testID', 'journey-first'));
  const after = renderPass({ ...trip, phase: 'past', endDate: '2026-10-08' });
  press(find(after, 'testID', 'journey-recap'));
  press(find(after, 'testID', 'journey-settlement'));
  expect(h.push.mock.calls.map(([target]) => target)).toEqual([
    { pathname: '/trips/[id]/itinerary', params: { id: 'a' } },
    { pathname: '/trips/[id]/expenses/new', params: { id: 'a' } },
    { pathname: '/trips/[id]/budget', params: { id: 'a' } },
    { pathname: '/trips/[id]/itinerary', params: { id: 'a' } },
    { pathname: '/trips/[id]', params: { id: 'a' } },
    { pathname: '/trips/[id]/settlement', params: { id: 'a' } },
  ]);
});

it('opens the itinerary from the card body and retains direct overview and invitation actions in More', () => {
  const tree = list();
  const row = (tree.props.renderItem as (info: { item: Trip; index: number }) => Element)({
    item: trip,
    index: 0,
  });
  const card = nodes(row).find((node) => node.type === TripCard)!;
  const body = TripCard(card.props as Parameters<typeof TripCard>[0]);
  press(find(body, 'testID', 'trip-a'));
  expect(h.push).toHaveBeenCalledExactlyOnceWith({
    pathname: '/trips/[id]/itinerary',
    params: { id: trip.id },
  });
  h.push.mockClear();
  press(find(body, 'testID', 'trip-more-a'));
  const modal = TripsScreen();
  expect(h.push).not.toHaveBeenCalled();
  expect(nodes(modal).find((n) => n.type === CopyInvitationAction)?.props.tripId).toBe('a');
  press(find(modal, 'testID', 'trip-more-overview'));
  expect(h.push).toHaveBeenCalledExactlyOnceWith({ pathname: '/trips/[id]', params: { id: 'a' } });
  expect(h.selected).toBeNull();
});
it('keeps on-device alerts discoverable without duplicating an idle bottom action', () => {
  expect(LocalWorkLink({ alertsOnly: true })).toBeNull();
  expect(LocalWorkLink()).not.toBeNull();
  h.queue.isPending = true;
  expect(content(LocalWorkLink({ alertsOnly: true }))).toContain(messages.en.loading);
  h.queue.isPending = false;
  h.operations.isError = true;
  expect(content(LocalWorkLink({ alertsOnly: true }))).toContain(
    messages.en.localStatusUnavailable
  );
  h.operations.isError = false;
  h.operations.data = [
    {
      status: 'pending',
      environment: 'https://test/api/v1',
      accountId: 'account',
      tripId: trip.id,
    },
  ];
  expect(content(LocalWorkLink({ alertsOnly: true }))).toContain(messages.en.pendingOperations);
});
it('shows an archive result outside the scrolled list, scoped to its tab and owner', () => {
  h.selected = { trip, owner: h.archiveSelection.owner };
  const archive = nodes(TripsScreen()).find((node) => String(node.type) === 'PersonalArchive')!;
  (archive.props.onSettled as () => void)();
  const screen = TripsScreen();
  expect(content(find(screen, 'testID', 'trip-archive-result'))).toContain(
    messages.en.archiveSuccess
  );
  expect(h.selected).toBeNull();
  h.user = { id: 'another' };
  expect(content(TripsScreen())).not.toContain(messages.en.archiveSuccess);
});
it('reports singular and plural member totals on Hermes without Intl.PluralRules', () => {
  vi.stubGlobal('Intl', Object.create(Intl, { PluralRules: { value: undefined } }));
  try {
    for (const [memberCount, expected] of [
      [1, '1 member'],
      [3, '3 members'],
    ] as const) {
      const main = find(TripCard({ trip: { ...trip, memberCount } }), 'testID', 'trip-a');
      expect(main.props.accessibilityLabel).toContain(expected + ',');
    }
  } finally {
    vi.unstubAllGlobals();
  }
});
it('card actions are siblings of the main itinerary hit target and archived cards only offer more', () => {
  const tree = TripCard({
    trip: { ...trip, phase: 'past' },
    actions: true,
    onMore: () => h.push('more'),
  });
  const main = find(tree, 'testID', `trip-${trip.id}`);
  expect(nodes(main).some((node) => String(node.props.testID).startsWith('trip-action'))).toBe(
    false
  );
  press(find(tree, 'testID', `trip-action-${trip.id}`));
  expect(h.push).toHaveBeenCalledExactlyOnceWith({
    pathname: '/trips/[id]/settlement',
    params: { id: trip.id },
  });
  h.push.mockClear();
  press(find(tree, 'testID', `trip-more-${trip.id}`));
  expect(h.push).toHaveBeenCalledExactlyOnceWith('more');
  const archived = TripCard({ trip: { ...trip, archived: true }, actions: true });
  expect(nodes(archived).some((node) => node.props.testID === `trip-action-${trip.id}`)).toBe(
    false
  );
});
it('an open more dialog cannot carry the previous account name into a new login', () => {
  const tree = list();
  const row = (tree.props.renderItem as (info: { item: Trip; index: number }) => Element)({
    item: trip,
    index: 0,
  });
  const card = nodes(row).find((node) => node.type === TripCard)!;
  (card.props.onMore as () => void)();
  expect(nodes(TripsScreen()).some((node) => node.props.visible === true)).toBe(true);
  h.user = { id: 'another-account' };
  expect(nodes(TripsScreen()).some((node) => node.props.visible === true)).toBe(false);
});
it('refreshes More with the current row and dismisses removed trips without reopening them', () => {
  h.selected = { trip, owner: h.archiveSelection.owner };
  const sheet = () => nodes(TripsScreen()).find((n) => n.type === 'Modal')!;
  h.list.data = { pages: [{ items: [{ ...trip, name: 'New trip name' }] }] };
  expect(content(sheet())).toContain('New trip name');
  h.list.data.pages[0].items = [];
  const removed = sheet();
  expect(removed.props.visible).toBe(false);
  expect(nodes(removed).some((n) => n.type === CopyInvitationAction)).toBe(false);
  expect(h.selected).toBeNull();
  h.list.data.pages[0].items = [trip];
  expect(sheet().props.visible).toBe(false);
});

it('preserves the archive confirmation result while its row moves, but never after denial', () => {
  h.selected = { trip, owner: h.archiveSelection.owner };
  h.expanded = true; // The boolean state mock is also used by archiveBusy.
  h.list.data = { pages: [{ items: [] }] };
  const sheet = () => nodes(TripsScreen()).find((n) => n.type === 'Modal')!;
  expect(sheet().props.visible).toBe(true);
  expect(find(sheet(), 'testID', 'trip-more-overview').props.disabled).toBe(true);
  h.deniedIds = [trip.id];
  expect(sheet().props.visible).toBe(false);
});

it('the global archived navigation request selects the archive tab even on a retained homepage, then consumes the request', () => {
  h.params = { archive: 'archived' };
  list();
  const screen = list();
  expect(h.archiveSelection.value).toBe('archived');
  expect(h.params.archive).toBeUndefined();
  expect(
    nodes(screen.props.ListHeaderComponent as ReactNode).find(
      (n) => n.props.testID === 'trips-archived'
    )?.props.accessibilityState &&
      (
        nodes(screen.props.ListHeaderComponent as ReactNode).find(
          (n) => n.props.testID === 'trips-archived'
        )?.props.accessibilityState as { selected: boolean }
      ).selected
  ).toBe(true);
});

it('UX-T tabs are horizontal semantic controls, followed by local work alerts', () => {
  h.list.data = { pages: [{ items: [trip], metadata: listMetadata }] };
  const header = list().props.ListHeaderComponent as ReactNode;
  const tablist = find(header, 'accessibilityRole', 'tablist');
  expect((tablist.props.style as { flexDirection: string }).flexDirection).toBe('row');
  const general = find(tablist, 'testID', 'trips-unarchived');
  expect(general.type).toBe('Pressable');
  expect(general.props.accessibilityState).toEqual({ selected: true, disabled: false });
  const all = nodes(header);
  expect(all.indexOf(tablist)).toBeLessThan(all.findIndex((n) => n.type === LocalWorkLink));
  expect(all.find((n) => n.type === LocalWorkLink)?.props.alertsOnly).toBe(true);
});
it('keeps the clock above an empty tab if the other tab has trips, not on a new account', () => {
  const clock = () =>
    nodes(list().props.ListHeaderComponent as ReactNode).some(
      (node) => node.type === TripListClock
    );
  h.list.data = {
    pages: [{ items: [], metadata: { ...listMetadata, counts: { archived: 1, unarchived: 0 } } }],
  };
  expect(clock()).toBe(true);
  h.deniedIds = ['unavailable'];
  expect(clock()).toBe(false);
  h.deniedIds = [];
  h.list.data.pages[0].metadata = { ...listMetadata, counts: { archived: 0, unarchived: 0 } };
  expect(clock()).toBe(false);
  h.archiveSelection.value = 'archived';
  h.list.data.pages[0].metadata = {
    ...listMetadata,
    archive: 'archived',
    counts: { archived: 0, unarchived: 1 },
  };
  expect(clock()).toBe(true);
});
it('UX-T a truly empty list moves create and join into the empty state without duplicate header actions', () => {
  h.list.data = {
    pages: [{ items: [], metadata: { ...listMetadata, counts: { archived: 0, unarchived: 0 } } }],
  };
  const tree = list();
  expect(
    nodes(tree.props.ListHeaderComponent as ReactNode).some((n) => n.props.testID === 'create-trip')
  ).toBe(false);
  expect(content(tree.props.ListEmptyComponent as ReactNode)).toContain(messages.en.noTrips);
  expect(
    find(tree.props.ListEmptyComponent as ReactNode, 'testID', 'create-trip').props.label
  ).toBe(messages.en.createFirstTrip);
  press(find(tree.props.ListEmptyComponent as ReactNode, 'testID', 'join-trip'));
  expect(h.push).toHaveBeenCalledWith('/trips/join');
});
it('UX-T compact finances always stack despite iPad width, and the card has no nested controls', () => {
  h.measuredWidth = 1000;
  expect(TripFinancialSummary({ trip, compact: true }).props.style.flexDirection).toBe('column');
  const tree = TripCard({ trip, actions: true, onMore: vi.fn() });
  const main = find(tree, 'testID', `trip-${trip.id}`);
  expect(nodes(main).filter((n) => n.props.onPress)).toHaveLength(1);
  expect(main.props.accessibilityLabel).toContain(trip.destination);
  const withoutDestination = TripCard({ trip: { ...trip, destination: null } });
  const label = find(withoutDestination, 'testID', `trip-${trip.id}`).props.accessibilityLabel;
  expect(label).not.toMatch(/,\s*,/);
  expect(label).toContain(`${trip.memberCount} ${trip.memberCount === 1 ? 'member' : 'members'}`);
  expect(main.props.accessibilityLabel).toContain(messages.en.openTrip);
  const more = find(tree, 'testID', `trip-more-${trip.id}`);
  expect(more.props.accessibilityLabel).toContain(trip.name);
  expect(
    (more.props.style as (p: { pressed: boolean }) => object)({ pressed: false })
  ).toMatchObject({ minWidth: 48, minHeight: 48 });
  expect(find(tree, 'testID', `trip-action-${trip.id}`).props.variant).toBe('secondary');
});
it('UX-T more uses a scrollable bottom sheet and clears private content after revocation', () => {
  h.selected = { trip, owner: 'https://test/api/v1:account:1' };
  const tree = TripsScreen();
  const modal = nodes(tree).find((n) => n.type === 'Modal')!;
  expect(modal.props).toMatchObject({ visible: true, transparent: true, animationType: 'slide' });
  expect(content(modal)).toContain(trip.name);
  h.deniedIds = [trip.id];
  const denied = nodes(TripsScreen()).find((n) => n.type === 'Modal')!;
  expect(denied.props.visible).toBe(false);
  expect(content(denied)).not.toContain(trip.name);
});

it.each(['zh', 'zh-CN', 'en', 'jp'] as const)(
  'simplified card removes symbols and duplicate zero in visible and accessible content (%s)',
  (locale) => {
    h.locale = locale;
    const card = TripCard({
      trip: { ...trip, mySpent: 27897.92, myBalance: 0, archived: true, phase: 'past' },
      actions: true,
    });
    const main = find(card, 'testID', `trip-${trip.id}`);
    expect(main.props.accessibilityLabel).toContain('27,897.92 TWD');
    expect(main.props.accessibilityLabel).toContain(messages[locale].balanced);
    expect(main.props.accessibilityLabel).not.toContain('0 TWD');
    expect(main.props.accessibilityLabel).not.toContain(messages[locale].past);
    expect(main.props.accessibilityLabel).not.toContain('NT$');
    const layout = nodes(card).find((node) => node.type === TripCardLayout)!;
    const summary = layout.props.summary as Element;
    expect(content(summary.props.left as ReactNode)).toContain('27,897.92 TWD');
    expect(content(summary.props.right as ReactNode)).toBe(messages[locale].balanced);
    expect(card.props.style).toMatchObject({ borderRadius: 14 });
  }
);
it('card summaries reflow by their measured width and font scale, with no divider after stacking', () => {
  h.width = 1200;
  h.measuredWidth = 250;
  let summary = TripCardSummary({ left: 'share', right: 'balance' });
  expect(summary.props.style.flexDirection).toBe('column');
  expect(nodes(summary)[2].props.style as object).not.toHaveProperty('borderLeftWidth');
  (summary.props.onLayout as (e: unknown) => void)({ nativeEvent: { layout: { width: 320 } } });
  summary = TripCardSummary({ left: 'share', right: 'balance' });
  expect(summary.props.style.flexDirection).toBe('row');
  expect(nodes(summary)[2].props.style as object).toMatchObject({
    borderLeftWidth: 1,
    paddingLeft: 12,
  });
  h.fontScale = 2;
  expect(TripCardSummary({ left: 'share', right: 'balance' }).props.style.flexDirection).toBe(
    'column'
  );
});
it('initial and next-page loading use passive card slots while background refresh preserves cards', () => {
  h.list.isPending = true;
  h.list.data = undefined;
  const empty = list().props.ListEmptyComponent as Element;
  expect(empty.type).toBe(TripCardsLoading);
  expect(empty.props.archived).toBe(false);
  h.online = false;
  expect(list().props.ListEmptyComponent).toBeUndefined();
  h.online = true;
  h.list.isPending = false;
  h.list.data = { pages: [{ items: [trip], metadata: listMetadata }] };
  h.list.isFetching = true;
  expect(list().props.data).toEqual([trip]);
  h.list.hasNextPage = true;
  h.list.isFetchingNextPage = true;
  const footer = list().props.ListFooterComponent as Element;
  expect(footer.type).toBe(TripCardsLoading);
  expect(footer.props.count).toBe(1);
  const skeleton = TripCardSkeleton({ archived: true });
  expect(skeleton.props).toMatchObject({
    pointerEvents: 'none',
    accessible: false,
    accessibilityElementsHidden: true,
    importantForAccessibility: 'no-hide-descendants',
  });
  const layout = skeleton.props.children as Element;
  expect(layout.type).toBe(TripCardLayout);
  expect(layout.props.shortcut).toBe(false);
  expect(nodes(skeleton).some((node) => node.props.onPress)).toBe(false);
});

it.each(['ios', 'android', 'web'])('loading announces once per list on %s', (platform) => {
  h.platform = platform;
  const loading = TripCardsLoading({ count: 3 });
  h.effects.forEach((effect) => effect());
  if (platform === 'ios') {
    expect(h.announce).toHaveBeenCalledExactlyOnceWith(messages.en.tripCardsLoading, {
      queue: true,
    });
  } else {
    expect(h.announce).not.toHaveBeenCalled();
  }
  expect(
    nodes(loading).filter((node) => node.props.accessibilityLiveRegion === 'polite')
  ).toHaveLength(1);
});

it.each(['zh', 'zh-CN', 'en', 'jp'] as const)(
  'shows upcoming tickets, personal budget and correct activity target in %s',
  (locale) => {
    h.locale = locale;
    const labels = todayMessages[locale];
    const today = { ...h.trip.data!, budgetTotal: 43.25, todayGroupSpent: 100 };
    const activity = {
      id: 'ticket',
      title: 'Old Town',
      type: 'sightseeing' as const,
      time: '09:30',
      endTime: null,
      location: null,
      locationName: '',
      note: '',
      confirmationCode: 'T-124',
      hasTicket: true as const,
    };
    const itinerary = {
      tripId: trip.id,
      startDate: trip.startDate,
      endDate: trip.endDate,
      days: [
        {
          id: 'day',
          dayNumber: 2,
          title: 'Friday',
          location: null,
          content: '',
          date: '2026-10-09',
          outsideTripRange: false,
          activities: [activity],
        },
      ],
    };
    const now = new Date(2026, 9, 9, 9, 0);
    const personal = {
      day: '2026-10-09',
      tripId: today.id,
      ledger: { baseCurrency: 'TWD', moneyScale: 2 as const },
      startDate: today.startDate,
      endDate: today.endDate,
      total: today.budgetTotal,
      spent: today.mySpent,
      todaySpent: 11.51,
      display: {
        currency: 'USD',
        spent: 1.35,
        reference: { date: '2026-10-08', total: 1.38, remaining: -0.01 },
      },
    };
    const card = TripTodayCard({ trip: today, itinerary, now, personal });
    expect(find(card, 'testID', 'today-personal-spent').props.value).toBe(money(11.51, locale));
    expect(find(card, 'testID', 'today-available').props.value).toBe(money(0, locale));
    const pace = BudgetPacePanel({ row: personal });
    const t = budgetPaceMessages[locale];
    expect(content(pace)).toContain(t.paceOver);
    expect(content(pace)).toContain('2026-10-08');
    expect(find(pace, 'testID', 'budget-left-estimate').props).toMatchObject({
      label: t.paceExcess,
      value: '≈ 0.01 USD',
    });
    expect(find(pace, 'testID', 'budget-projection').props.value).toEqual(
      '≈ ' + money(86.6, locale)
    );
    expect(find(pace, 'testID', 'budget-historical').props.value).toEqual('≈ 1.35 USD');
    const absent = BudgetPacePanel({
      row: { ...personal, display: { ...personal.display, spent: null, reference: null } },
    });
    expect(content(absent)).toContain(t.paceUnavailable);
    expect(
      nodes(absent).some(
        (n) => n.props.testID === 'budget-historical' || n.props.testID === 'budget-estimate'
      )
    ).toBe(false);
    expect(BudgetPacePanel({ row: { ...personal, total: null, display: null } })).toBeNull();
    expect(find(card, 'testID', 'today-remaining').props).toMatchObject({
      label: labels.over,
      value: money(0.05, locale),
    });
    expect(find(card, 'testID', 'trip-group-spent').props.value).toBe(money(100, locale));
    expect(find(card, 'value', 'T-124')).toBeDefined();
    press(find(card, 'testID', 'today-show-ticket'));
    expect(h.push).toHaveBeenCalledWith({
      pathname: '/tickets/[id]',
      params: { id: trip.id, activityId: 'ticket' },
    });
    press(find(card, 'testID', 'today-next'));
    expect(h.push).toHaveBeenCalledWith({
      pathname: '/trips/[id]/itinerary',
      params: { id: trip.id, activityId: 'ticket' },
    });
    expect(
      content(TripTodayCard({ trip: today, itinerary, now: new Date(2026, 9, 9, 14, 0) }))
    ).toContain(labels.done);
    const empty = TripTodayCard({
      trip: { ...today, budgetTotal: null },
      itinerary: { ...itinerary, days: [] },
      now,
    });
    expect(content(empty)).toContain(labels.empty);
    expect(find(empty, 'testID', 'today-remaining').props.value).toBe(labels.noBudget);
    expect(
      TripTodayCard({ trip: today, itinerary: { ...itinerary, tripId: 'other' }, now })
    ).toBeNull();
  }
);
it('hides the whole overview if the member itinerary reports lost access', () => {
  h.itineraryError = 'denied';
  const view = TripScreen({ id: trip.id });
  expect(
    nodes(view).some(
      (n) => n.type === TripFinancialSummary || n.props.testID === 'trip-add-expense'
    )
  ).toBe(false);
  expect(content(view)).not.toContain(trip.name);
});
