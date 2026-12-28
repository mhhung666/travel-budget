import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { PrivateScopeContext } from '@/components/providers/PrivateScope';
import { StatsStartup } from '@/components/stats/StatsStartup';
import { CurrencyPreferenceRow } from '@/components/settings/CurrencyPreferenceRow';
import StatsPage from '@/app/(app)/stats/page';
import WrappedView from '@/components/wrapped/WrappedView';
import { useUnreadNotificationCount } from '@/hooks/queries/useNotifications';
import { tripKeys } from '@/hooks/queries/keys';
import { useTripShareEstimates } from '@/hooks/queries/useTripShareEstimates';
import type { TripWithMembers } from '@/types';

const h = vi.hoisted(() => ({
  desktop: true,
  save: vi.fn(),
  user: vi.fn(),
  stats: vi.fn(),
  unread: vi.fn(),
  page: vi.fn(),
  annual: vi.fn(),
  estimates: vi.fn(),
}));
vi.mock('@/components/wrapped/WrappedShareDialog', () => ({ default: () => null }));
vi.mock('@/i18n/navigation', () => ({ Link: 'a', usePathname: () => '/stats' }));
vi.mock('@/actions', () => ({
  getLedgerCapabilities: async () => ({
    success: true,
    data: { supportedBaseCurrencies: ['TWD', 'USD', 'JPY'] },
  }),
  getCurrentUser: h.user,
  getUnreadNotificationCount: h.unread,
  getYearInReview: h.annual,
  getTripShareEstimates: h.estimates,
  saveCurrencyPreference: h.save,
  getStats: h.stats,
  getStatsExpensePage: h.page,
}));
vi.mock('@/hooks/useMediaQuery', () => ({ useMediaQuery: () => h.desktop }));
vi.mock('@/hooks/queries', async () => ({
  ...(await import('@/hooks/queries/keys')),
  ...(await import('@/hooks/queries/useTripQueries')),
  ...(await import('@/hooks/queries/useStats')),
  ...(await import('@/hooks/queries/useYearInReview')),
  ...(await import('@/hooks/queries/useStatsExpensePages')),
}));
vi.mock('@/components/stats', () => ({
  StatsDashboard: ({
    baseCurrency,
    onLedgerChange,
    onPresetChange,
    expenseDetails,
    onLoadMoreExpenseDetails,
    expenseDetailsHasNextPage,
    onExpenseSortChange,
  }: {
    baseCurrency?: string;
    onLedgerChange: (code?: string) => void;
    onPresetChange: (preset: 'all') => void;
    expenseDetails: { id: string }[];
    onLoadMoreExpenseDetails: () => void;
    expenseDetailsHasNextPage: boolean;
    onExpenseSortChange: (sort: 'amountDesc') => void;
  }) => (
    <>
      <button onClick={() => onLedgerChange()}>{baseCurrency ?? 'all'}</button>
      <button onClick={() => onPresetChange('all')}>all dates</button>
      <button onClick={() => onExpenseSortChange('amountDesc')}>highest</button>
      {expenseDetailsHasNextPage && <button onClick={onLoadMoreExpenseDetails}>next</button>}
      <output>{expenseDetails.map((item) => item.id).join(',')}</output>
    </>
  ),
}));
let client: QueryClient;
const actor = { id: 'alice', preferred_currency: 'USD' };
function view(element: React.ReactNode) {
  return render(
    <QueryClientProvider client={client}>
      <PrivateScopeContext value="user:alice">{element}</PrivateScopeContext>
    </QueryClientProvider>
  );
}
beforeEach(() => {
  vi.resetAllMocks();
  h.desktop = true;
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  h.user.mockResolvedValue({ success: true, data: actor });
  h.unread.mockResolvedValue({ success: true, data: { count: 8 } });
  h.save.mockResolvedValue({ success: true, data: { preferredCurrency: 'JPY' } });
  h.stats.mockImplementation(async ({ displayCurrency }) => ({
    success: true,
    data: {
      totalExpenses: 1,
      report: displayCurrency
        ? { displayCurrency, ratesAsOf: 1234, status: 'complete' }
        : undefined,
    },
  }));
  h.page.mockResolvedValue({ success: true, data: { items: [], nextCursor: null } });
});
afterEach(() => {
  cleanup();
  client.clear();
  vi.useRealTimers();
  window.history.replaceState(null, '', '/');
});

async function selectYen() {
  const user = userEvent.setup();
  view(<CurrencyPreferenceRow />);
  const trigger = await screen.findByRole('button', { name: /USD/ });
  await waitFor(() => expect(trigger).toBeEnabled());
  await user.click(trigger);
  await user.type(await screen.findByRole('combobox'), 'JPY');
  await user.click(await screen.findByRole('option', { name: /JPY/ }));
  return user;
}

it('saves a searchable selection once and updates the signed-in Web account cache', async () => {
  await selectYen();
  await screen.findByText('saved');
  expect(h.save).toHaveBeenCalledExactlyOnceWith({ preferredCurrency: 'JPY' }, actor.id);
  expect(client.getQueryData(tripKeys.currentUser)).toEqual({
    ...actor,
    preferred_currency: 'JPY',
  });
});

it('uses a full-height picker on small screens and waits for an explicit choice', async () => {
  h.desktop = false;
  const user = userEvent.setup();
  view(<CurrencyPreferenceRow />);
  const trigger = await screen.findByRole('button', { name: /USD/ });
  await waitFor(() => expect(trigger).toBeEnabled());
  await user.click(trigger);
  expect(await screen.findByRole('dialog', { name: 'title' })).toBeVisible();
  const input = screen.getByRole('combobox');
  expect(input).not.toHaveFocus();
  await user.type(input, 'JPY{Enter}');
  expect(h.save).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'cancel' }));
  await waitFor(() => expect(trigger).toHaveFocus());
  expect(h.save).not.toHaveBeenCalled();
  await user.click(trigger);
  await user.click(await screen.findByRole('option', { name: /JPY/ }));
  await screen.findByText('saved');
  expect(h.save).toHaveBeenCalledExactlyOnceWith({ preferredCurrency: 'JPY' }, actor.id);
});

it('reads the account after an unknown result and never resubmits the write', async () => {
  h.save.mockRejectedValueOnce(new Error('network'));
  const user = await selectYen();
  await screen.findByText('uncertain');
  expect(screen.getByRole('button', { name: /USD/ })).toBeDisabled();
  h.user.mockResolvedValueOnce({ success: true, data: { ...actor, preferred_currency: 'JPY' } });
  await user.click(screen.getByRole('button', { name: 'refresh' }));
  expect(await screen.findByRole('button', { name: /JPY/ })).toBeEnabled();
  expect(h.save).toHaveBeenCalledOnce();
});

it.each(['', '?preset=all', '?start=2024-02-29&end=2024-02-29'])(
  'keeps the original document cache key on hydration for /stats%s',
  async (search) => {
    window.history.replaceState(null, '', '/stats' + search);
    view(<StatsPage />);
    await waitFor(() => expect(h.page).toHaveBeenCalledOnce());
    expect(window.location.search).toBe(search);
  }
);

it.each([
  ['', '2026-02-01', '2026-02-01'],
  ['?preset=year', '2026-01-01', '2026-02-01'],
  ['?preset=last30', '2026-01-03', '2026-02-01'],
  ['?start=2026-01-01&end=2026-01-31', '2026-01-01', '2026-01-31'],
])(
  'updates rolling periods on resume and leaves explicit January dates fixed for /stats%s',
  async (search, startDate, endDate) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 0, 31, 23, 59, 59));
    window.history.replaceState(null, '', '/stats' + search);
    view(<StatsPage />);
    await waitFor(() => expect(h.page).toHaveBeenCalledOnce());
    expect(h.stats).toHaveBeenCalledWith(
      expect.objectContaining({ endDate: '2026-01-31' }),
      actor.id
    );
    vi.setSystemTime(new Date(2026, 1, 1, 0, 0, 1));
    fireEvent(window, new Event('focus'));
    const dates = expect.objectContaining({ startDate, endDate });
    await waitFor(() => expect(h.page).toHaveBeenLastCalledWith(dates, actor.id));
    expect(h.stats).toHaveBeenLastCalledWith(dates, actor.id);
    expect(window.location.search).toBe(search);
  }
);

function Badge() {
  const count = useUnreadNotificationCount();
  return <span>{count.data}</span>;
}

it('gives the cold account, summary and first page priority over the unread count', async () => {
  const user = Promise.withResolvers<unknown>();
  const stats = Promise.withResolvers<unknown>();
  const page = Promise.withResolvers<unknown>();
  h.user.mockReturnValueOnce(user.promise);
  h.stats.mockReturnValueOnce(stats.promise);
  h.page.mockReturnValueOnce(page.promise);
  view(
    <StatsStartup>
      <Badge />
      <StatsPage />
    </StatsStartup>
  );
  expect(h.user).toHaveBeenCalledExactlyOnceWith(actor.id);
  expect(h.unread).not.toHaveBeenCalled();
  await act(async () => user.resolve({ success: true, data: actor }));
  await waitFor(() => expect(h.stats).toHaveBeenCalledOnce());
  expect(h.unread).not.toHaveBeenCalled();
  await act(async () => stats.resolve({ success: true, data: { totalExpenses: 1 } }));
  await waitFor(() => expect(h.page).toHaveBeenCalledOnce());
  expect(h.unread).not.toHaveBeenCalled();
  await act(async () => page.resolve({ success: true, data: { items: [], nextCursor: null } }));
  expect(await screen.findByText('8')).toBeVisible();
  expect(h.unread).toHaveBeenCalledExactlyOnceWith(actor.id);
});

it('still starts the badge if the initial report fails', async () => {
  h.stats.mockRejectedValueOnce(new Error('disconnected'));
  view(
    <StatsStartup>
      <Badge />
      <StatsPage />
    </StatsStartup>
  );
  expect(await screen.findByText('8')).toBeVisible();
  expect(h.stats).toHaveBeenCalledBefore(h.unread);
  expect(h.page).not.toHaveBeenCalled();
});

it('waits for a stale overview to refresh before requesting details at its new cutoff', async () => {
  const first = view(<StatsPage />);
  await waitFor(() => expect(h.page).toHaveBeenCalledOnce());
  await waitFor(() => expect(client.isFetching()).toBe(0));
  first.unmount();
  const stats = Promise.withResolvers<unknown>();
  h.stats.mockReturnValueOnce(stats.promise);
  view(<StatsPage />);
  expect(h.stats).toHaveBeenCalledTimes(2);
  expect(screen.getByRole('button', { name: 'all' })).toBeVisible();
  expect(h.page).toHaveBeenCalledOnce();
  await act(async () =>
    stats.resolve({
      success: true,
      data: {
        totalExpenses: 1,
        report: { ratesAsOf: 2490, status: 'complete', displayCurrency: 'USD' },
      },
    })
  );
  await waitFor(() => expect(h.page).toHaveBeenCalledTimes(2));
  expect(h.page).toHaveBeenLastCalledWith(expect.objectContaining({ ratesAsOf: 2490 }), actor.id);
});

it.each(['account', 'summary', 'details'])(
  'hides cached statistics from the first %s access denial until retry succeeds',
  async (source) => {
    client.setDefaultOptions({ queries: { retry: 1, retryDelay: 10 } });
    view(<StatsPage />);
    await waitFor(() => expect(h.page).toHaveBeenCalledOnce());
    expect(await screen.findByRole('button', { name: 'all' })).toBeVisible();
    const read = source === 'account' ? h.user : source === 'summary' ? h.stats : h.page;
    const retry = Promise.withResolvers<unknown>();
    read
      .mockResolvedValueOnce({ success: false, error: 'denied', code: 'FORBIDDEN' })
      .mockReturnValueOnce(retry.promise);
    const result = client.refetchQueries({
      predicate: ({ queryKey }) =>
        source === 'account'
          ? queryKey[0] === 'currentUser'
          : queryKey[0] === 'stats' && (queryKey[3] === 'expense-pages') === (source === 'details'),
    });
    await waitFor(() => expect(read).toHaveBeenCalledTimes(3));
    expect(screen.queryByRole('button', { name: 'all' })).toBeNull();
    await act(async () => {
      retry.resolve(await read.mock.results[0].value);
      await result;
    });
    expect(await screen.findByRole('button', { name: 'all' })).toBeVisible();
  }
);

it.each(['summary', 'details'])(
  'hides cached report content when the %s is invalidated mid-read',
  async (source) => {
    view(<StatsPage />);
    expect(await screen.findByRole('button', { name: 'all' })).toBeVisible();
    await waitFor(() => expect(h.page).toHaveBeenCalledOnce());
    (source === 'summary' ? h.stats : h.page).mockResolvedValue({
      success: false,
      error: 'RESOURCE_CHANGED',
      code: 'RESOURCE_CHANGED',
    });
    await act(async () => {
      await client.refetchQueries({ queryKey: ['stats'] });
    });
    await waitFor(() => expect(screen.queryByRole('button', { name: 'all' })).toBeNull());
  }
);

it('shows the first rows with the summary on a date switch and only loads distinct continuations or sorts', async () => {
  client.setDefaultOptions({ queries: { staleTime: 30000, retry: false } });
  const overview = (id: string, ratesAsOf: number) => ({
    success: true,
    data: {
      totalExpenses: 21,
      report: { displayCurrency: 'USD', ratesAsOf, offsetMinutes: 480, status: 'complete' },
      firstExpensePage: { items: [{ id }], nextCursor: id + '-more' },
    },
  });
  h.stats
    .mockResolvedValueOnce(overview('new', 101))
    .mockResolvedValueOnce(overview('history', 102));
  h.page.mockResolvedValueOnce({
    success: true,
    data: { items: [{ id: 'older' }], nextCursor: null },
  });
  view(<StatsPage />);
  expect(await screen.findByText('new')).toBeVisible();
  fireEvent.click(screen.getByText('all dates'));
  expect(await screen.findByText('history')).toBeVisible();
  expect(screen.queryByText('new')).toBeNull();
  expect(h.page).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('next'));
  expect(await screen.findByText('history,older')).toBeVisible();
  expect(h.page).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      startDate: undefined,
      endDate: undefined,
      ratesAsOf: 102,
      offsetMinutes: 480,
      cursor: 'history-more',
      sort: 'dateDesc',
    }),
    actor.id
  );
  fireEvent.click(screen.getByText('highest'));
  await waitFor(() => expect(h.page).toHaveBeenCalledTimes(2));
  expect(h.page).toHaveBeenLastCalledWith(
    expect.objectContaining({
      ratesAsOf: 102,
      cursor: undefined,
      sort: 'amountDesc',
    }),
    actor.id
  );
  expect(screen.queryByText('history,older')).toBeNull();
});

it.each([
  ['first row', 'new', 21, 200],
  ['expense count', 'old', 22, 200],
  ['total amount', 'old', 21, 230],
] as const)(
  'refreshes paginated ledger details when the %s changes with the same cursor',
  async (_, id, count, total) => {
    window.history.replaceState(null, '', '/stats?currency=JPY&preset=all');
    client.setDefaultOptions({ queries: { staleTime: 30000, retry: false } });
    const report = (row: string, totalExpenses = 21, totalAmount = 200) => ({
      success: true,
      data: {
        totalExpenses,
        totalAmount,
        firstExpensePage: { items: [{ id: row }, { id: 'boundary' }], nextCursor: 'same-cursor' },
      },
    });
    h.stats.mockResolvedValue(report('old'));
    h.page.mockResolvedValueOnce({
      success: true,
      data: { items: [{ id: 'older' }], nextCursor: null },
    });
    view(<StatsPage />);
    expect(await screen.findByText('old,boundary')).toBeVisible();
    fireEvent.click(screen.getByText('next'));
    expect(await screen.findByText('old,boundary,older')).toBeVisible();
    const refresh = () =>
      act(async () => {
        await client.refetchQueries({
          predicate: ({ queryKey }) => queryKey[0] === 'stats' && queryKey[3] !== 'expense-pages',
        });
      });
    await refresh();
    expect(await screen.findByText('old,boundary,older')).toBeVisible();
    h.stats.mockResolvedValue(report(id, count, total));
    await refresh();
    expect(await screen.findByText(id + ',boundary')).toBeVisible();
    expect(screen.getByText('next')).toBeVisible();
    expect(h.page).toHaveBeenCalledOnce();
  }
);

it('does not seed expense pages from an abandoned account read', async () => {
  const pending = Promise.withResolvers<unknown>();
  h.stats.mockReturnValueOnce(pending.promise);
  const open = view(<StatsPage />);
  await waitFor(() => expect(h.stats).toHaveBeenCalledOnce());
  open.unmount();
  await act(async () =>
    pending.resolve({
      success: true,
      data: {
        totalExpenses: 1,
        firstExpensePage: { items: [{ id: 'old-user' }], nextCursor: null },
      },
    })
  );
  const pages = client.getQueriesData({
    predicate: ({ queryKey }) => queryKey[3] === 'expense-pages',
  });
  expect(pages.every(([, data]) => !data)).toBe(true);
  expect(h.page).not.toHaveBeenCalled();
});

it('keeps bookmarked ledger filters separate from account reporting and passes the overview cutoff to pages', async () => {
  window.history.replaceState(null, '', '/stats?currency=JPY&preset=all&category=food');
  const user = userEvent.setup();
  view(<StatsPage />);
  await waitFor(() => expect(h.page).toHaveBeenCalledOnce());
  expect(window.location.search).toBe('?currency=JPY&preset=all&category=food');
  expect(h.stats).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ baseCurrency: 'JPY', displayCurrency: undefined }),
    actor.id
  );
  expect(h.page).toHaveBeenCalledWith(
    expect.objectContaining({
      baseCurrency: 'JPY',
      filters: expect.objectContaining({ category: 'food' }),
    }),
    actor.id
  );
  await user.click(await screen.findByRole('button', { name: 'JPY' }));
  await waitFor(() => expect(h.page).toHaveBeenCalledTimes(2));
  expect(h.stats).toHaveBeenLastCalledWith(
    expect.objectContaining({ displayCurrency: 'USD', baseCurrency: undefined }),
    actor.id
  );
  expect(h.page).toHaveBeenLastCalledWith(
    expect.objectContaining({ displayCurrency: 'USD', ratesAsOf: 1234 }),
    actor.id
  );
  expect(window.location.search).not.toContain('currency');
  expect(h.save).not.toHaveBeenCalled();
});

it('batches foreign cards, excluding old estimates with a different total or unit', async () => {
  const requests = Array.from({ length: 51 }, (_, i) => ({
    id: String(i),
    my_spent: 100,
    ledger: { baseCurrency: 'TWD', moneyScale: 2 },
  })) as TripWithMembers[];
  requests.push({
    id: 'same',
    my_spent: 8,
    ledger: { baseCurrency: 'USD', moneyScale: 2 },
  } as TripWithMembers);
  h.estimates.mockImplementation(async (ids: string[]) => ({
    success: true,
    data: {
      displayCurrency: 'USD',
      items: ids.map((tripId) => ({
        tripId,
        ledger: { baseCurrency: tripId === '1' ? 'EUR' : 'TWD', moneyScale: 2 },
        mySpent: tripId === '2' ? 99 : 100,
        displayAmount: 3.13,
      })),
    },
  }));
  function Cards() {
    const estimates = useTripShareEstimates(requests, 1);
    return <p>{estimates.size} estimates</p>;
  }
  view(<Cards />);
  await screen.findByText('49 estimates');
  expect(h.estimates).toHaveBeenCalledTimes(2);
  expect(h.estimates.mock.calls.map(([ids]) => ids.length)).toEqual([50, 1]);
});

it('loads all trips by default without running a provisional TWD request', async () => {
  window.history.replaceState(null, '', '/stats');
  view(<StatsPage />);
  await waitFor(() => expect(h.page).toHaveBeenCalledOnce());
  expect(h.stats).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ displayCurrency: 'USD', baseCurrency: undefined }),
    actor.id
  );
  expect(window.location.search).not.toContain('currency');
});

it('shows money in a private annual card only for a complete year in the active currency', async () => {
  const user = userEvent.setup();
  h.annual.mockImplementation(async (year) => ({
    success: true,
    data: {
      availableYears: [2026, 2025],
      review: {
        year: year ?? 2026,
        distanceKm: 0,
        totalSpend: year ? 0 : 356,
        expenseCount: 1,
        busiestMonth: 0,
        monthlySpend: Array(12).fill(0),
      },
      report: {
        status: year ? 'unavailable' : 'complete',
        estimated: !year,
        displayCurrency: 'USD',
        totalCount: 1,
        includedCount: year ? 0 : 1,
        byCurrency: [],
      },
    },
  }));
  view(<WrappedView />);
  expect(await screen.findByText(/≈ .*356/)).toBeInTheDocument();
  expect(h.annual).toHaveBeenCalledExactlyOnceWith(null, 'USD', -new Date().getTimezoneOffset());
  expect(screen.getByText('monthlyTitle')).toBeInTheDocument();
  h.annual.mockResolvedValueOnce({
    success: false,
    error: 'RESOURCE_CHANGED',
    code: 'RESOURCE_CHANGED',
  });
  await act(async () => {
    await client.refetchQueries({ queryKey: ['yearInReview'] });
  });
  await waitFor(() => expect(screen.queryByText(/356/)).toBeNull());
  expect(screen.queryByText('monthlyTitle')).toBeNull();
  await act(async () => {
    await client.refetchQueries({ queryKey: ['yearInReview'] });
  });
  expect(await screen.findByText(/≈ .*356/)).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: '2025' }));
  expect(await screen.findByText(/waiting/)).toBeInTheDocument();
  expect(screen.queryByText('stat.spend')).toBeNull();
  expect(screen.queryByText('monthlyTitle')).toBeNull();
  expect(screen.queryByText(/356/)).toBeNull();
});
