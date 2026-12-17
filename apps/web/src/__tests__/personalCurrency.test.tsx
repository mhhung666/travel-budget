import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { CurrencyPreferenceRow } from '@/components/settings/CurrencyPreferenceRow';
import StatsPage from '@/app/(app)/stats/page';
import WrappedView from '@/components/wrapped/WrappedView';
import { tripKeys } from '@/hooks/queries/keys';
import { useTripShareEstimates } from '@/hooks/queries/useTripShareEstimates';
import type { TripWithMembers } from '@/types';

const h = vi.hoisted(() => ({
  desktop: true,
  save: vi.fn(),
  user: vi.fn(),
  stats: vi.fn(),
  page: vi.fn(),
  annual: vi.fn(),
  estimates: vi.fn(),
}));
vi.mock('@/components/wrapped/WrappedShareDialog', () => ({ default: () => null }));
vi.mock('@/i18n/navigation', () => ({ Link: 'a' }));
vi.mock('@/actions', () => ({
  getLedgerCapabilities: async () => ({
    success: true,
    data: { supportedBaseCurrencies: ['TWD', 'USD', 'JPY'] },
  }),
  getCurrentUser: h.user,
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
  }: {
    baseCurrency?: string;
    onLedgerChange: (code?: string) => void;
  }) => <button onClick={() => onLedgerChange()}>{baseCurrency ?? 'all'}</button>,
}));
let client: QueryClient;
const actor = { id: 'alice', preferred_currency: 'USD' };
function view(element: React.ReactNode) {
  return render(<QueryClientProvider client={client}>{element}</QueryClientProvider>);
}
beforeEach(() => {
  vi.resetAllMocks();
  h.desktop = true;
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  h.user.mockResolvedValue({ success: true, data: actor });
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
  expect(h.save).toHaveBeenCalledExactlyOnceWith({ preferredCurrency: 'JPY' });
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
  expect(h.save).toHaveBeenCalledExactlyOnceWith({ preferredCurrency: 'JPY' });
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
    expect(h.stats).toHaveBeenCalledWith(expect.objectContaining({ endDate: '2026-01-31' }));
    vi.setSystemTime(new Date(2026, 1, 1, 0, 0, 1));
    fireEvent(window, new Event('focus'));
    const dates = expect.objectContaining({ startDate, endDate });
    await waitFor(() => expect(h.page).toHaveBeenLastCalledWith(dates));
    expect(h.stats).toHaveBeenLastCalledWith(dates);
    expect(window.location.search).toBe(search);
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

it('keeps bookmarked ledger filters separate from account reporting and passes the overview cutoff to pages', async () => {
  window.history.replaceState(null, '', '/stats?currency=JPY&preset=all&category=food');
  const user = userEvent.setup();
  view(<StatsPage />);
  await waitFor(() => expect(h.page).toHaveBeenCalledOnce());
  expect(window.location.search).toBe('?currency=JPY&preset=all&category=food');
  expect(h.stats).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ baseCurrency: 'JPY', displayCurrency: undefined })
  );
  expect(h.page).toHaveBeenCalledWith(
    expect.objectContaining({
      baseCurrency: 'JPY',
      filters: expect.objectContaining({ category: 'food' }),
    })
  );
  await user.click(await screen.findByRole('button', { name: 'JPY' }));
  await waitFor(() => expect(h.page).toHaveBeenCalledTimes(2));
  expect(h.stats).toHaveBeenLastCalledWith(
    expect.objectContaining({ displayCurrency: 'USD', baseCurrency: undefined })
  );
  expect(h.page).toHaveBeenLastCalledWith(
    expect.objectContaining({ displayCurrency: 'USD', ratesAsOf: 1234 })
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
    expect.objectContaining({ displayCurrency: 'USD', baseCurrency: undefined })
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
