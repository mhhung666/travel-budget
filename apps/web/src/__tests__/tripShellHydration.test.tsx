import type * as React from 'react';
import { createContext, useContext } from 'react';
import userEvent from '@testing-library/user-event';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToString } from 'react-dom/server';
import { hydrateRoot, type Root } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { TripStatsSkeleton } from '@/components/skeletons';
import { TripSpaceShell } from '@/components/trips/space/TripSpaceShell';
import { useTripSpaceActions } from '@/components/trips/space/TripSpaceContext';
import { useDialog } from '@/hooks/useDialog';
import * as tripNavigation from '@/hooks/queries/useTripTabNavigation';
import { useTripSpace } from '@/hooks/useTripSpace';
import { usePathname } from '@/i18n/navigation';
import { tripKeys } from '@/hooks/queries/keys';
import { TripNotFoundError } from '@/hooks/queries/fetcher';
import { useAuthenticatedSession } from '@/components/providers/QueryProvider';

vi.mock('@/components/providers/QueryProvider', () => ({
  useAuthenticatedSession: vi.fn(() => false),
}));
vi.mock('@/hooks/useMediaQuery', () => ({ useMediaQuery: () => false }));
vi.mock('@/hooks/useTripSpace', () => ({ useTripSpace: vi.fn() }));
vi.mock('@/components/trips/DeferredDialogs', async () => {
  const { ResponsiveFormSheet } = await import('@/components/common/ResponsiveFormSheet');
  return {
    ExpenseFormSheet: ({ open, onClose }: { open: boolean; onClose: () => void }) => (
      <ResponsiveFormSheet
        open={open}
        onOpenChange={(visible) => !visible && onClose()}
        title="Add expense"
        description="Record a payment"
      >
        <input aria-label="Amount" />
      </ResponsiveFormSheet>
    ),
    BudgetDialog: () => null,
  };
});
const inbox = vi.hoisted(() => ({
  list: vi.fn(() => ({ data: { unreadCount: 3, items: [] }, isFetching: false })),
  mark: vi.fn(),
}));
vi.mock('@/hooks/queries', () => ({
  useUnreadNotificationCount: () => ({ data: 3 }),
  useNotificationPushSync: vi.fn(),
  useNotificationList: inbox.list,
  useNotificationMutations: () => ({
    markRead: { reset: vi.fn(), mutate: inbox.mark },
    markAllRead: { reset: vi.fn() },
  }),
}));
const linkState = vi.hoisted(() => ({ pendingHref: '' }));
const LinkHref = createContext<string | undefined>(undefined);
vi.mock('next/link', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/link')>()),
  useLinkStatus: () => ({ pending: useContext(LinkHref) === linkState.pendingHref }),
}));
vi.mock('@/i18n/navigation', () => ({
  Link: ({
    children,
    prefetch: _prefetch,
    onNavigate: _onNavigate,
    ...props
  }: React.ComponentProps<'a'> & { prefetch?: boolean; onNavigate?: () => void }) => (
    <LinkHref.Provider value={props.href}>
      <a {...props}>{children}</a>
    </LinkHref.Provider>
  ),
  usePathname: vi.fn(() => '/trips/t1'),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

it.each([false, true])(
  'hydrates cached shell feedback and membership without mismatch (member=%s)',
  async (member) => {
    const noop = vi.fn();
    const dialog = { open: false, data: null, openDialog: noop, closeDialog: noop };
    const cold = {
      trip: undefined,
      isLoading: true,
      isMember: false,
      members: [],
      currentUser: null,
      formQuery: { data: undefined, refetch: noop },
      formReady: false,
      shellQuery: { data: undefined, isFetching: false, refetch: noop },
      itineraryDays: [],
      existingTags: [],
      budgetProgress: { total: null, totalSpent: 0 },
      addExpenseDialog: dialog,
      budgetDialog: dialog,
      handleAddExpense: noop,
      handleSetBudget: noop,
    } as unknown as ReturnType<typeof useTripSpace>;
    vi.mocked(useTripSpace).mockReturnValue(cold);
    const queryClient = new QueryClient();
    const app = (
      <QueryClientProvider client={queryClient}>
        <TripSpaceShell tripId="t1">
          <p>route content</p>
        </TripSpaceShell>
      </QueryClientProvider>
    );
    const container = document.createElement('div');
    document.body.append(container);
    container.innerHTML = renderToString(app);
    vi.mocked(useTripSpace).mockReturnValue({
      ...cold,
      trip: { name: 'Cached trip' },
      isLoading: false,
      isMember: member,
      shellQuery: { data: {}, isFetching: false, refetch: noop },
    } as unknown as ReturnType<typeof useTripSpace>);
    const errors = vi.fn();
    let root!: Root;
    try {
      await act(async () => {
        root = hydrateRoot(container, app, { onRecoverableError: errors });
      });
      expect(screen.getByRole('heading', { name: 'Cached trip' })).toBeInTheDocument();
      expect(!!screen.queryByText(/totalSpent/)).toBe(member);
      expect(screen.queryAllByRole('link', { name: 'tabs.notes' })).toHaveLength(member ? 1 : 0);
      const summary = screen.queryByRole('button', { name: /totalSpent/ });
      expect(!!summary).toBe(member);
      if (summary) {
        expect(summary).toHaveAttribute('aria-haspopup', 'dialog');
        fireEvent.click(screen.getByText(/totalSpent/));
        expect(noop).toHaveBeenCalledOnce();
      }
      expect(screen.queryByText('loading')).not.toBeInTheDocument();
      expect(errors).not.toHaveBeenCalled();
    } finally {
      await act(async () => root?.unmount());
      queryClient.clear();
      container.remove();
    }
  }
);

it.each([
  [true, 't1', true],
  [true, 'shortcode', true],
  [true, 'other', false],
  [false, 't1', false],
] as const)('reserves inert member slots while opening %s / %s', (authenticated, id, match) => {
  const client = new QueryClient();
  client.setQueryData(tripKeys.list, [
    { id: 't1', hash_code: 'shortcode', name: 'List title', role: 'admin', my_spent: 452 },
  ]);
  vi.mocked(useAuthenticatedSession).mockReturnValue(authenticated);
  vi.mocked(usePathname).mockReturnValue('/trips/' + id + '/stats');
  const pending = {
    isMember: false,
    isLoading: true,
    members: [],
    itineraryDays: [],
    currentUser: null,
    shellQuery: { data: undefined, isFetching: false, refetch: vi.fn() },
    budgetProgress: { total: null, totalSpent: 0 },
    addExpenseDialog: { open: false },
    budgetDialog: { open: false },
  } as unknown as ReturnType<typeof useTripSpace>;
  vi.mocked(useTripSpace).mockReturnValue(pending);
  const app = () => (
    <QueryClientProvider client={client}>
      <TripSpaceShell tripId={id}>
        <p>content</p>
      </TripSpaceShell>
    </QueryClientProvider>
  );
  const view = render(app());
  try {
    const nav = screen.getByRole('navigation');
    expect(nav.children).toHaveLength(authenticated ? 6 : 5);
    expect(nav.querySelector('[aria-current=page]')).toHaveTextContent('tabs.spendingAnalysis');
    expect(!!screen.queryByRole('heading', { name: 'List title' })).toBe(match);
    expect(!!document.querySelector('.trip-summary-placeholder')).toBe(authenticated);
    expect(document.querySelector('.trip-space-header')).toHaveAttribute('aria-busy', 'true');
    expect(screen.queryByRole('link', { name: 'tabs.album' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'tabs.notes' })).toBeNull();
    expect(screen.getByRole('button', { name: 'more' })).toBeEnabled();
    if (authenticated) {
      expect(document.querySelector('.trip-summary-placeholder > div')).toHaveClass(
        'max-w-6xl',
        'px-4',
        'sm:px-6'
      );
      const album = screen.getByText('tabs.album');
      expect(album).toBeVisible();
      expect(album).not.toHaveClass('text-transparent');
      expect(album.closest('[aria-hidden="true"]')).not.toBeNull();
      expect(album.closest('a,button,[tabindex]')).toBeNull();
      expect(screen.getByText('tabs.notes')).not.toHaveClass('text-transparent');
    } else {
      expect(screen.queryByText('tabs.album')).toBeNull();
      expect(screen.queryByText('tabs.notes')).toBeNull();
    }
    expect(screen.queryByText(/452/)).toBeNull();
    expect(client.getQueryData(tripKeys.shell(id))).toBeUndefined();

    vi.mocked(useTripSpace).mockReturnValue({
      ...pending,
      isLoading: false,
      shellQuery: { ...pending.shellQuery, isError: true, error: new Error('unavailable') },
    } as unknown as ReturnType<typeof useTripSpace>);
    view.rerender(app());
    expect(document.querySelector('.trip-space-header')).toHaveAttribute('aria-busy', 'false');
    expect(document.querySelector('.trip-summary-placeholder')).toBeNull();
    expect(screen.queryByRole('heading', { name: 'List title' })).toBeNull();
    expect(nav.children).toHaveLength(5);
    expect(screen.getByRole('button', { name: 'retry' })).toBeVisible();
    expect(screen.queryByText('content')).toBeNull();

    vi.mocked(useTripSpace).mockReturnValue({
      ...pending,
      isLoading: false,
      shellQuery: { ...pending.shellQuery, isError: true, error: new TripNotFoundError() },
    } as ReturnType<typeof useTripSpace>);
    view.rerender(app());
    expect(screen.getByRole('alert')).toHaveTextContent('detail.unavailableHint');
    expect(screen.getByRole('link', { name: 'detail.backToTrips' })).toHaveAttribute(
      'href',
      '/trips'
    );
    expect(screen.queryByRole('button', { name: 'retry' })).toBeNull();
    expect(screen.queryByRole('navigation')).toBeNull();
    expect(screen.queryByText('content')).toBeNull();
  } finally {
    view.unmount();
    client.clear();
    vi.mocked(usePathname).mockReturnValue('/trips/t1');
    vi.mocked(useAuthenticatedSession).mockReturnValue(false);
  }
});

function ActivityTrigger() {
  const { openAddExpense } = useTripSpaceActions();
  return <button onClick={() => openAddExpense({ description: 'Tokyo' })}>Record Tokyo</button>;
}

function renderMemberShell(
  formReady: boolean,
  isMember = true,
  memberCount = 2,
  total: number | null = null,
  summary?: { expense_count: number; start_date?: string; end_date?: string },
  dayCount = 0
) {
  const queryClient = new QueryClient();
  vi.mocked(useTripSpace).mockImplementation(function useTripFixture() {
    return {
      trip: { name: 'Trip', member_count: memberCount, ...summary },
      itineraryDays: Array.from({ length: dayCount }, (_, i) => ({ id: String(i) })),
      isMember,
      formQuery: { data: undefined, isFetching: true, refetch: vi.fn() },
      formReady,
      shellQuery: { data: {}, isFetching: false, refetch: vi.fn() },
      budgetProgress: { total, totalSpent: 0 },
      addExpenseDialog: useDialog(),
      budgetDialog: useDialog(),
    } as unknown as ReturnType<typeof useTripSpace>;
  });
  const shell = () => (
    <QueryClientProvider client={queryClient}>
      <TripSpaceShell tripId="t1">
        <ActivityTrigger />
      </TripSpaceShell>
    </QueryClientProvider>
  );
  const view = render(shell());

  return { view, queryClient, refresh: () => view.rerender(shell()) };
}

const emptyReport = { kind: 'empty', dayRows: 0, memberRows: 0, hasDates: false } as const;
const singleExpense = { kind: 'single', dayRows: 0, multiDay: false } as const;
it.each([
  [true, 1, { expense_count: 0 }, 0, emptyReport],
  [true, 1, { expense_count: 0 }, 1, { ...emptyReport, dayRows: 1 }],
  [true, 1, { expense_count: 0 }, 60, { ...emptyReport, dayRows: 4 }],
  [true, 2, { expense_count: 0 }, 0, { ...emptyReport, memberRows: 2 }],
  [
    true,
    8,
    { expense_count: 0, start_date: '2028-02-28', end_date: '2028-02-29' },
    2,
    { ...emptyReport, dayRows: 2, memberRows: 4, hasDates: true },
  ],
  [false, 2, { expense_count: 0 }, 2, undefined],
  [
    true,
    1,
    { expense_count: 1, start_date: '2028-02-29', end_date: '2028-02-29' },
    0,
    singleExpense,
  ],
  [true, 1, { expense_count: 1 }, 0, singleExpense],
  [true, 1, { expense_count: 1, start_date: '2028-02-28' }, 1, singleExpense],
  [true, 1, { expense_count: 1 }, 2, { ...singleExpense, dayRows: 2 }],
  [
    true,
    1,
    { expense_count: 1, start_date: '2028-02-28', end_date: '2028-02-29' },
    0,
    { ...singleExpense, multiDay: true },
  ],
  [
    true,
    1,
    { expense_count: 1, start_date: '2028-02-28', end_date: '2028-03-05' },
    5,
    { ...singleExpense, multiDay: true, dayRows: 4 },
  ],
  [true, 1, { expense_count: 2 }, 0, { kind: 'soloMultiple' }],
  [true, 2, { expense_count: 1 }, 0, { kind: 'group', memberRows: 2, dayRows: 0 }],
  [true, 7, { expense_count: 50 }, 30, { kind: 'group', memberRows: 4, dayRows: 4 }],
  [true, 2, undefined, 2, undefined],
  [false, 2, { expense_count: 1 }, 1, undefined],
  [false, 1, { expense_count: 1 }, 0, undefined],
  [false, 1, { expense_count: 0 }, 2, undefined],
  [false, 1, { expense_count: 50 }, 2, undefined],
] as const)(
  'previews the right analysis layout for membership %s, %i travelers, %o, %i cached days',
  (member, count, summary, days, layout) => {
    const navigation = vi.spyOn(tripNavigation, 'useTripTabNavigation');
    navigation.mockReturnValue({ navigate: vi.fn(), pendingHref: '/trips/t1/stats' });
    const { view, queryClient } = renderMemberShell(false, member, count, null, summary, days);
    const expected = render(<TripStatsSkeleton layout={layout} />);
    try {
      const pane = view.container.querySelector('.page-placeholder');
      expect(pane?.isEqualNode(expected.container.firstChild)).toBe(true);
      const rows =
        layout && layout.kind !== 'soloMultiple'
          ? [layout.kind === 'single' ? 0 : layout.memberRows, layout.dayRows]
          : [];
      const lists = view.container.querySelectorAll('.page-placeholder ul');
      expect(Array.from(lists, (list) => list.childElementCount)).toEqual(rows.filter(Boolean));
      if (layout?.kind === 'single') {
        expect(pane?.querySelectorAll('.md\\:col-span-7 > div')).toHaveLength(
          layout.multiDay ? 2 : 0
        );
        expect(pane?.querySelector('.h-\\[320px\\]')).toBeNull();
      }
      expect(queryClient.isFetching()).toBe(0);
    } finally {
      expected.unmount();
      view.unmount();
      queryClient.clear();
      navigation.mockRestore();
    }
  }
);

it.each([
  [true, 0, 0],
  [true, 1, 1],
  [true, 3, 3],
  [true, 800, 5],
  [true, undefined, 1],
  [false, 0, 1],
  [false, 1, 1],
  [false, 800, 1],
] as const)(
  'sizes expense previews from member summaries only (member=%s, count=%s)',
  (member, count, rows) => {
    const navigation = vi.spyOn(tripNavigation, 'useTripTabNavigation');
    navigation.mockReturnValue({ navigate: vi.fn(), pendingHref: '/trips/t1/expenses' });
    const summary = count === undefined ? undefined : { expense_count: count };
    const { view, queryClient } = renderMemberShell(false, member, 2, null, summary);
    try {
      const pane = view.container.querySelector('.page-placeholder');
      expect(pane?.querySelectorAll('li')).toHaveLength(rows);
      expect(!!pane?.querySelector('.border-dashed')).toBe(rows === 0);
      expect(queryClient.isFetching()).toBe(0);
    } finally {
      view.unmount();
      queryClient.clear();
      navigation.mockRestore();
    }
  }
);

it('stops announcing a cached analysis link when superseded or already on screen', () => {
  const navigation = vi.spyOn(tripNavigation, 'useTripTabNavigation');
  const idle = { navigate: vi.fn(), pendingHref: undefined };
  navigation.mockReturnValue(idle);
  linkState.pendingHref = '/trips/t1/stats';
  const { view, queryClient, refresh } = renderMemberShell(true);
  try {
    const analysis = screen.getByRole('link', { name: 'tabs.spendingAnalysis' });
    expect(analysis.querySelector('[role="status"]')).toHaveTextContent('opening');
    navigation.mockReturnValue({ ...idle, pendingHref: '/trips/t1/expenses' });
    refresh();
    expect(analysis.querySelector('[role="status"]')).toBeNull();
    expect(view.container.querySelectorAll('.trip-tab-pending')).toHaveLength(1);
    navigation.mockReturnValue(idle);
    vi.mocked(usePathname).mockReturnValue(linkState.pendingHref);
    refresh();
    expect(analysis).toHaveAttribute('aria-current', 'page');
    expect(view.container.querySelector('.trip-tab-pending')).toBeNull();
  } finally {
    view.unmount();
    queryClient.clear();
    navigation.mockRestore();
    linkState.pendingHref = '';
    vi.mocked(usePathname).mockReturnValue('/trips/t1');
  }
});

it('aligns the budget and its progress bar with the visible pane, including the preview', () => {
  const navigation = vi.spyOn(tripNavigation, 'useTripTabNavigation');
  const idle = { navigate: vi.fn(), pendingHref: undefined };
  navigation.mockReturnValue(idle);
  const { view, queryClient, refresh } = renderMemberShell(true, true, 2, 500);
  try {
    const check = (width: string, padding: string) => {
      expect(view.container.querySelector('.trip-summary button')).toHaveClass(
        width,
        padding,
        'sm:px-6',
        'transition-none'
      );
      expect(screen.getByRole('progressbar').parentElement).toHaveClass(
        width,
        padding,
        'sm:px-6',
        'transition-none'
      );
    };
    check('max-w-4xl', 'px-4');
    for (const [href, width] of [
      ['/trips/t1/checklists', 'max-w-3xl'],
      ['/trips/t1/expenses', 'max-w-3xl'],
      ['/trips/t1/stats', 'max-w-6xl'],
      ['/trips/t1/album', 'max-w-5xl'],
      ['/trips/t1/settlement', 'max-w-6xl'],
      ['/trips/t1/notes', 'max-w-3xl'],
      ['/trips/t1', 'max-w-4xl'],
    ]) {
      const padding = href.endsWith('/expenses') ? 'px-[min(1rem,5vw)]' : 'px-4';
      navigation.mockReturnValue({ ...idle, pendingHref: href });
      refresh();
      check(width, padding);
      expect(view.container.querySelector('.page-placeholder')).toHaveClass(
        width,
        padding,
        'sm:px-6'
      );
      vi.mocked(usePathname).mockReturnValue(href);
      navigation.mockReturnValue(idle);
      refresh();
      check(width, padding);
    }
    vi.mocked(usePathname).mockReturnValue('/trips/t1/activity');
    refresh();
    check('max-w-2xl', 'px-4');
    vi.mocked(usePathname).mockReturnValue('/trips/t1/settings');
    refresh();
    check('max-w-4xl', 'px-4');
  } finally {
    view.unmount();
    queryClient.clear();
    navigation.mockRestore();
    vi.mocked(usePathname).mockReturnValue('/trips/t1');
  }
});

it.each(['stats', 'settlement', 'expenses', 'album', 'checklists', 'notes'])(
  'immediately previews the requested %s pane without unmounting the previous one',
  (tab) => {
    const navigation = vi.spyOn(tripNavigation, 'useTripTabNavigation');
    navigation.mockReturnValue({ navigate: vi.fn(), pendingHref: '/trips/t1/' + tab });
    const { view, queryClient, refresh } = renderMemberShell(true, true, 1);
    try {
      expect(!!view.container.querySelector('.trip-summary')).toBe(tab !== 'stats');
      const previous = screen.getByText('Record Tokyo');
      expect(previous.closest('[inert]')).toHaveClass('opacity-0');
      const preview = view.container.querySelector('.page-placeholder');
      expect(preview).toHaveAttribute('data-immediate');
      expect(preview?.parentElement).toHaveAttribute('aria-hidden', 'true');
      const pending = view.container.querySelector('.trip-tab-pending');
      expect(pending?.closest('a')).toHaveAttribute('href', '/trips/t1/' + tab);
      expect(view.container.querySelector('[aria-current="page"]')).toHaveAttribute(
        'href',
        '/trips/t1'
      );

      navigation.mockReturnValue({ navigate: vi.fn(), pendingHref: undefined });
      refresh();
      expect(view.container.querySelector('.page-placeholder')).toBeNull();
      expect(view.container.querySelector('.trip-summary')).toBeVisible();
      expect(screen.getByText('Record Tokyo')).toBe(previous);
      expect(previous.closest('[inert]')).toBeNull();
    } finally {
      view.unmount();
      queryClient.clear();
      navigation.mockRestore();
    }
  }
);

it.each([
  [1, null, false],
  [2, null, true],
  [1, 500, true],
] as const)(
  'keeps the appropriate analysis summary for %i members and a budget of %s',
  (count, total, show) => {
    vi.mocked(usePathname).mockReturnValue('/trips/t1/stats');
    try {
      const { view, queryClient } = renderMemberShell(false, true, count, total);
      expect(!!view.container.querySelector('.trip-summary')).toBe(show);
      expect(!!screen.queryByText('totalSpent')).toBe(count > 1);
      if (total) expect(screen.getByRole('progressbar')).toBeVisible();
      view.unmount();
      queryClient.clear();
    } finally {
      vi.mocked(usePathname).mockReturnValue('/trips/t1');
    }
  }
);

it.each([
  '',
  '/notes',
  '/checklists',
  '/expenses',
  '/stats',
  '/settlement',
  '/album',
  '/settings',
  '/activity',
])(
  'offers exactly one notes link from the member trip screen "%s", none for visitors',
  (suffix) => {
    vi.mocked(usePathname).mockReturnValue('/trips/t1' + suffix);
    try {
      for (const member of [true, false]) {
        const { view, queryClient } = renderMemberShell(false, member);
        try {
          const tabs = screen.getByRole('navigation', { name: 'tabs.label' });
          const links = Array.from(tabs.querySelectorAll('a'), (link) => link.getAttribute('href'));
          expect(links).toHaveLength(member ? 6 : 5);
          expect(new Set(links).size).toBe(links.length);
          expect(links).toContain('/trips/t1/checklists');
          expect(links).toContain('/trips/t1/stats');
          expect(links.includes('/trips/t1/album')).toBe(member);
          const members = screen.queryByRole('link', { name: 'tabs.members' });
          if (member) expect(members).toHaveAttribute('href', '/trips/t1/settings#members');
          else expect(members).toBeNull();
          const notes = screen.queryAllByRole('link', { name: 'tabs.notes' });
          expect(notes).toHaveLength(member ? 1 : 0);
          if (member) {
            expect(notes[0]).toHaveAttribute('href', '/trips/t1/notes');
            expect(notes[0].getAttribute('aria-current')).toBe(suffix === '/notes' ? 'page' : null);
          }
        } finally {
          view.unmount();
          queryClient.clear();
        }
      }
    } finally {
      vi.mocked(usePathname).mockReturnValue('/trips/t1');
    }
  }
);

it('moves the same member controls, remembers the placement and keeps visitors at the top', async () => {
  const user = userEvent.setup();
  const toggle = async (name: string) => {
    const trigger = screen.getByRole('button', { name: /more/ });
    act(() => trigger.focus());
    await user.keyboard('{Enter}');
    const item = await screen.findByRole('menuitem', { name });
    act(() => item.focus());
    await user.keyboard('{Enter}');
    await waitFor(() => expect(trigger).toHaveFocus());
  };
  const mount = (member = true) => {
    const { view, queryClient } = renderMemberShell(true, member);
    return {
      root: view.container.querySelector('.trip-space'),
      close: () => {
        view.unmount();
        queryClient.clear();
      },
    };
  };
  let page = mount();
  try {
    const notes = screen.getByRole('link', { name: 'tabs.notes' });
    expect(page.root).not.toHaveAttribute('data-bottom-controls');
    await toggle('moveControlsDown');
    expect(page.root).toHaveAttribute('data-bottom-controls');
    expect(screen.getByRole('link', { name: 'tabs.notes' })).toBe(notes);
    page.close();
    page = mount(false);
    expect(page.root).not.toHaveAttribute('data-bottom-controls');
    await user.click(screen.getByRole('button', { name: 'more' }));
    expect(screen.queryByRole('menuitem', { name: /moveControls/ })).toBeNull();
    await user.keyboard('{Escape}');
    page.close();
    page = mount();
    expect(page.root).toHaveAttribute('data-bottom-controls');
    await toggle('moveControlsUp');
    expect(page.root).not.toHaveAttribute('data-bottom-controls');
  } finally {
    page.close();
    localStorage.removeItem('travel-budget:bottom-trip-controls');
  }
});

it('opens notifications from More and restores keyboard focus without marking a notification read', async () => {
  const user = userEvent.setup();
  const { view, queryClient } = renderMemberShell(false);
  try {
    expect(screen.getByRole('heading', { name: 'Trip' })).toHaveAttribute('title', 'Trip');
    const more = screen.getByRole('button', { name: /more.*withCount/ });
    expect(inbox.list).toHaveBeenLastCalledWith(false);
    more.focus();
    await user.keyboard('{Enter}');
    const item = await screen.findByRole('menuitem', { name: 'withCount' });
    expect(screen.getByRole('menu')).toHaveTextContent('Trip');
    expect(inbox.list).toHaveBeenLastCalledWith(false);
    item.focus();
    await user.keyboard('{Enter}');
    expect(await screen.findByRole('button', { name: 'assistantDrafts' })).toBeVisible();
    expect(inbox.list).toHaveBeenLastCalledWith(true);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(more).toHaveFocus());
    expect(inbox.mark).not.toHaveBeenCalled();
  } finally {
    view.unmount();
    queryClient.clear();
  }
});

it.each([36, 110])(
  'waits for enough room to collapse a %spx trip summary without oscillating',
  (height) => {
    let measure = () => {};
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          measure = callback;
        }
        observe() {}
        disconnect() {}
      }
    );
    const { view, queryClient } = renderMemberShell(true);
    let frame: FrameRequestCallback | undefined;
    const request = vi.fn((callback: FrameRequestCallback) => {
      frame = callback;
      return 1;
    });
    const cancel = vi.fn();
    vi.stubGlobal('requestAnimationFrame', request);
    vi.stubGlobal('cancelAnimationFrame', cancel);
    try {
      const root = view.container.querySelector<HTMLElement>('.trip-space')!;
      const summary = root.querySelector<HTMLElement>('.trip-summary')!;
      root.style.fontSize = '16px';
      Object.defineProperty(summary, 'offsetHeight', { value: height });
      measure();
      measure();
      expect(request).toHaveBeenCalledOnce();
      frame!(0);
      const scroll = (y: number) => {
        vi.stubGlobal('scrollY', y);
        fireEvent.scroll(window);
      };
      const before = height === 36 ? 64 : 134;
      scroll(before);
      expect(summary).not.toHaveClass('hidden');
      scroll(before + 1);
      expect(summary).toHaveClass('hidden');
      scroll(9);
      expect(summary).toHaveClass('hidden');
      scroll(8);
      expect(summary).not.toHaveClass('hidden');
      vi.stubGlobal('innerHeight', 440);
      fireEvent.resize(window);
      expect(root).toHaveAttribute('data-short-viewport');
      vi.stubGlobal('innerHeight', 750);
      fireEvent.resize(window);
      expect(root).not.toHaveAttribute('data-short-viewport');
      const header = root.querySelector<HTMLElement>('.trip-space-header')!;
      // A long trip title can wrap to several lines even on a tall device.
      Object.defineProperty(header, 'offsetHeight', { value: 380, configurable: true });
      measure();
      expect(root).not.toHaveAttribute('data-short-viewport');
      frame!(16);
      expect(root).toHaveAttribute('data-short-viewport');
      Object.defineProperty(header, 'offsetHeight', { value: 160 });
      measure();
      frame!(32);
      expect(root).not.toHaveAttribute('data-short-viewport');
      measure();
    } finally {
      view.unmount();
      queryClient.clear();
      vi.unstubAllGlobals();
    }
    expect(cancel).toHaveBeenCalledWith(1);
  }
);

it.each([false, true])(
  'returns focus to the activity after Escape (form ready=%s)',
  async (formReady) => {
    const user = userEvent.setup();
    const { view, queryClient } = renderMemberShell(formReady);
    try {
      const trigger = screen.getByRole('button', { name: 'Record Tokyo' });
      trigger.focus();
      await user.keyboard('{Enter}');
      expect(await screen.findByRole('dialog', { name: 'Add expense' })).toBeVisible();
      expect(trigger).not.toHaveFocus();
      await user.keyboard('{Escape}');
      await waitFor(() => expect(trigger).toHaveFocus());
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    } finally {
      view.unmount();
      queryClient.clear();
    }
  }
);
