import type { PropsWithChildren } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, renderHook, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import type { PersonalBudget } from '@travel-budget/contracts';
import { BudgetPacePanel } from '@/components/trips/space/BudgetPacePanel';
import { usePersonalBudget } from '@/components/trips/space/usePersonalBudget';
import type { TripShell } from '@/types';
import { localDateKey } from '@/lib/tripStatus';

const h = vi.hoisted(() => ({
  get: vi.fn(),
  online: vi.fn(() => true),
  user: { id: 'me', preferred_currency: 'USD' },
}));
vi.mock('@/actions', () => ({ getPersonalBudget: h.get }));
vi.mock('@/hooks/queries/useTripQueries', () => ({ useCurrentUser: () => ({ data: h.user }) }));
vi.mock('@/hooks/useOnlineStatus', () => ({ useOnlineStatus: h.online }));

const row: PersonalBudget = {
  tripId: '1'.repeat(24),
  day: '2026-12-17',
  startDate: '2026-12-16',
  endDate: '2026-12-20',
  ledger: { baseCurrency: 'TWD', moneyScale: 2 },
  todaySpent: 14,
  spent: 100,
  total: 125,
  display: {
    currency: 'USD',
    spent: 3.13,
    reference: { total: 4, remaining: 0.8, date: '2026-12-16' },
  },
};
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  h.online.mockReturnValue(true);
});

it('keeps spending, daily allowance, projections and differently dated conversions distinct', async () => {
  const user = userEvent.setup();
  render(<BudgetPacePanel row={row} />);
  expect(screen.getByText('paceNear')).toBeVisible();
  expect(screen.getByText('NT$6.25')).toBeVisible();
  expect(screen.getByText('paceProjection')).not.toBeVisible();
  await user.click(screen.getByText('paceTitle'));
  for (const value of [
    'NT$100',
    'NT$125',
    'NT$25',
    '≈ NT$250',
    '≈ 3.13 USD',
    '≈ 4 USD',
    '≈ 0.8 USD',
    'paceNote',
    'paceRate',
  ])
    expect(screen.getByText(value)).toBeVisible();
});

it('marks the over-budget percentage as well as the capped progress indicator', () => {
  const view = render(<BudgetPacePanel row={{ ...row, spent: 500, total: 400 }} />);
  expect(screen.getByText('paceUsage')).toHaveClass('text-destructive-text');
  expect(view.container.querySelector('.bg-destructive-text')).toHaveStyle({ width: '100%' });
  view.rerender(<BudgetPacePanel row={row} />);
  expect(screen.getByText('paceUsage')).not.toHaveClass('text-destructive-text');
});

it('never invents missing estimates or a percentage for a zero or unset budget', () => {
  const view = render(
    <BudgetPacePanel
      row={{ ...row, total: 0, display: { currency: 'USD', spent: null, reference: null } }}
    />
  );
  expect(screen.getByText('paceOver')).toBeVisible();
  expect(screen.getByText('paceUnavailable')).toBeInTheDocument();
  expect(screen.queryByText('paceUsage')).toBeNull();
  expect(screen.queryByText('paceHistorical')).toBeNull();
  expect(screen.queryByText('paceRate')).toBeNull();
  view.rerender(<BudgetPacePanel row={{ ...row, total: null, display: null }} />);
  expect(view.container).toBeEmptyDOMElement();
});

it('only supplements a matching online member shell and drops stale data on edits or disconnection', async () => {
  const client = new QueryClient();
  const wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const shell = {
    id: row.tripId,
    role: 'member',
    ledger: row.ledger,
    total_spent: row.spent,
    budget: { total: row.total },
    start_date: row.startDate,
    end_date: row.endDate,
  } as TripShell;
  h.get.mockResolvedValue({ success: true, data: { ...row, day: localDateKey() } });
  const { result, rerender, unmount } = renderHook(
    ({ trip, version }: { trip: TripShell; version: number }) => usePersonalBudget(trip, version),
    { wrapper, initialProps: { trip: { ...shell, role: null } as TripShell, version: 1 } }
  );
  try {
    expect(result.current).toBeNull();
    expect(h.get).not.toHaveBeenCalled();
    const pending = { ...shell, expenseProjection: { base: shell, contributions: {} } };
    rerender({ trip: pending, version: 2 });
    expect(h.get).not.toHaveBeenCalled();
    rerender({ trip: shell, version: 2 });
    await waitFor(() => expect(result.current?.display?.spent).toBe(3.13));
    expect(h.get).toHaveBeenCalledWith(row.tripId, -new Date().getTimezoneOffset());
    rerender({ trip: { ...shell, total_spent: 101 }, version: 3 });
    await waitFor(() => expect(h.get).toHaveBeenCalledTimes(2));
    expect(result.current).toBeNull();
    h.online.mockReturnValue(false);
    rerender({ trip: shell, version: 4 });
    expect(h.get).toHaveBeenCalledTimes(2);
    expect(result.current).toBeNull();
  } finally {
    unmount();
    client.clear();
  }
});
