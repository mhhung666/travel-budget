import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import ExpensePage from '@/app/(app)/trips/[id]/expenses/page';
import TripStatsPage from '@/app/(app)/trips/[id]/stats/page';
import MapPage from '@/app/(app)/map/page';
import { MapLoadingBoundary } from '@/components/map/MapLoadingBoundary';
import { MapCanvasSkeleton, MapSkeleton } from '@/components/map/MapSkeleton';
import type { Expense } from '@/types';

const reads = vi.hoisted(() => ({ trip: vi.fn(), rows: vi.fn(), retry: vi.fn(), online: true }));
vi.mock('@/components/providers/QueryProvider', () => ({ useAuthenticatedSession: () => true }));
vi.mock('next/navigation', () => ({
  useParams: () => ({ id: 'local' }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/i18n/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/hooks/useOnlineStatus', () => ({ useOnlineStatus: () => reads.online }));
vi.mock('@/hooks/queries', () => ({
  useTrips: reads.rows,
  useTripStats: reads.rows,
  useTrip: reads.trip,
  useExpenses: reads.rows,
  useItinerary: () => ({ data: [] }),
  useTripMembership: () => ({ members: [], isMember: false, query: { data: true } }),
  useExpenseMutations: () => ({ remove: { isPending: false } }),
  useCommentCounts: () => ({ data: {} }),
}));
vi.mock('@/components/common', async () => ({
  ConfirmDialog: () => null,
  EmptyState: ({ title }: { title: string }) => <p>{title}</p>,
  ...(await import('@/components/common/ErrorState')),
}));
vi.mock('@/components/trips/space/TripSpaceContext', () => ({
  useTripSpaceActions: () => ({ openAddExpense: vi.fn(), expenseCount: 1 }),
}));
vi.mock('@/components/trips/DeferredDialogs', () => ({ ExpenseFormSheet: () => null }));
vi.mock('@/components/trips/detail', async () => ({
  TripExpenses: (await import('@/components/trips/detail/TripExpenses')).default,
}));
vi.mock('@/components/trips/detail/ReceiptAttachments', () => ({ ReceiptThumb: () => null }));
vi.mock('@/components/expenses', () => ({
  ExpenseComments: () => null,
  ExpenseCommentsToggle: () => null,
}));
vi.mock('@/components/export', () => ({ ExportMenu: () => null }));
vi.mock('@/components/stats', () => ({
  TripStatsView: ({ stats }: { stats: { totalAmount: number } }) => (
    <div>total {stats.totalAmount}</div>
  ),
}));
vi.mock('@/components/map', async () => {
  const { MapSkeleton } = await import('@/components/map/MapSkeleton');
  return {
    TripMapView: ({ loading }: { loading: boolean }) =>
      loading ? <MapSkeleton /> : <div>map-ready</div>,
  };
});
const expense: Expense = {
  id: 'e',
  trip_id: 'local',
  payer_id: 'u',
  payer_name: 'Traveler',
  amount: 240,
  original_amount: 1200,
  currency: 'JPY',
  exchange_rate: 0.2,
  description: 'A long title for a train ticket '.repeat(4).trim(),
  category: 'tickets',
  date: '2028-02-29',
  created_at: '2028-02-29',
  splits: [],
  attachments: [],
  itinerary_day_ids: [],
  tags: [],
};

beforeEach(() => {
  reads.online = true;
  reads.trip.mockReturnValue({ data: { name: 'Local' }, refetch: vi.fn() });
  reads.rows.mockReturnValue({
    data: undefined,
    isPending: true,
    isFetching: false,
    refetch: reads.retry,
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
});

it.each([
  ['expense', ExpensePage],
  ['trip analysis', TripStatsPage],
  ['map', MapPage],
] as const)('keeps the %s skeleton through restore and shows retry on failure', (tab, Page) => {
  const view = render(<Page />);
  const name = tab === 'map' ? 'loadingData' : 'loading';
  const placeholder = screen.getByRole('status', { name });
  expect(placeholder).toBeVisible();
  expect(placeholder).toHaveAttribute('data-immediate', 'true');
  expect(placeholder.querySelector('[aria-hidden]')).toBeVisible();
  reads.rows.mockReturnValue({
    data: undefined,
    isFetching: true,
    isLoading: true,
    refetch: reads.retry,
  });
  view.rerender(<Page />);
  expect(screen.getByRole('status', { name })).toBeVisible();
  expect(screen.queryByText('noExpenses')).toBeNull();
  reads.rows.mockReturnValue({ data: undefined, isError: true, refetch: reads.retry });
  view.rerender(<Page />);
  expect(screen.queryByRole('status', { name })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'retry' }));
  expect(reads.retry).toHaveBeenCalledOnce();
  reads.rows.mockReturnValue({ data: undefined, isPaused: true, refetch: reads.retry });
  view.rerender(<Page />);
  expect(screen.getByText('queryPaused')).toBeVisible();
  reads.online = false;
  view.rerender(<Page />);
  expect(screen.getByText('queryOfflineMissing')).toBeVisible();
  expect(screen.queryByRole('status', { name })).toBeNull();
});

it('keeps the single expense placeholder after navigation until the read actually settles', () => {
  const view = render(<ExpensePage />);
  expect(screen.getByRole('status', { name: 'loading' }).querySelectorAll('li')).toHaveLength(1);
  reads.rows.mockReturnValue({ data: undefined, isFetching: true, refetch: reads.retry });
  view.rerender(<ExpensePage />);
  expect(screen.getByRole('status', { name: 'loading' }).querySelectorAll('li')).toHaveLength(1);
  reads.rows.mockReturnValue({ data: [], refetch: reads.retry });
  view.rerender(<ExpensePage />);
  expect(screen.getByText('noExpenses')).toBeVisible();
  expect(screen.queryByRole('status', { name: 'loading' })).toBeNull();
});

it('counts one continuous wait across map data, layer and canvas replacements', () => {
  vi.useFakeTimers();
  const boundary = (children: React.ReactNode) => (
    <MapLoadingBoundary>{children}</MapLoadingBoundary>
  );
  const view = render(boundary(<MapSkeleton />));
  expect(screen.getByRole('status', { name: 'loadingData' })).toBeVisible();
  act(() => vi.advanceTimersByTime(2_500));
  view.rerender(boundary(<MapSkeleton key="layer" step="loadingLayer" />));
  expect(screen.getByRole('status', { name: 'loadingLayer' })).toBeVisible();
  act(() => vi.advanceTimersByTime(2_499));
  view.rerender(boundary(<MapCanvasSkeleton />));
  expect(screen.getByRole('status', { name: 'loadingCanvas' })).toBeVisible();
  expect(screen.queryByRole('button')).toBeNull();
  act(() => vi.advanceTimersByTime(1));
  expect(screen.getByText('slowLoading')).toBeVisible();
  const reload = screen.getByRole('button', { name: 'reloadMap' });
  expect(reload).toBeVisible();
  expect(reload).toHaveAccessibleDescription('slowLoading');
  expect(reads.retry).not.toHaveBeenCalled();

  view.rerender(boundary(<span>ready</span>));
  act(() => vi.advanceTimersByTime(10_000));
  view.rerender(boundary(<MapSkeleton step="loadingTrips" />));
  expect(screen.getByRole('status', { name: 'loadingTrips' })).toBeVisible();
  expect(screen.queryByRole('button')).toBeNull();
  reads.online = false;
  view.rerender(boundary(<MapCanvasSkeleton />));
  act(() => vi.advanceTimersByTime(12_000));
  expect(screen.queryByRole('button')).toBeNull();
});

it('leaves the cached map in place when refreshing trips', () => {
  reads.rows.mockReturnValue({ data: [], isFetching: true, refetch: reads.retry });
  render(<MapPage />);
  expect(screen.getByText('map-ready')).toBeVisible();
  expect(document.querySelector('.page-placeholder')).toBeNull();
});

it('keeps the analysis visible while a cached report refreshes or the refresh fails', () => {
  const cached = { data: { totalAmount: 572 }, refetch: reads.retry };
  reads.rows.mockReturnValue({ ...cached, isFetching: true });
  const view = render(<TripStatsPage />);
  const total = screen.getByText('total 572');
  expect(total).toBeVisible();
  expect(document.querySelector('.page-placeholder')).toBeNull();
  reads.rows.mockReturnValue({ ...cached, isError: true });
  view.rerender(<TripStatsPage />);
  expect(screen.getByText('total 572')).toBe(total);
  fireEvent.click(screen.getByRole('button', { name: 'retry' }));
  expect(reads.retry).toHaveBeenCalledOnce();
});

it('keeps a cached list expanded during background reads and uses the same calendar day as the filter', () => {
  reads.rows.mockReturnValue({ data: [expense], refetch: reads.retry });
  const view = render(<ExpensePage />);
  const title = screen.getByText(expense.description);
  expect(title).toHaveClass('line-clamp-2');
  expect(title.closest('button')).toHaveAttribute('aria-expanded', 'false');
  fireEvent.click(title);
  expect(title.className).not.toMatch(/line-clamp|truncate/);
  expect(title.closest('button')).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getByText('2028/2/29')).toBeVisible();
  expect(screen.getByText(/2028年2月29日/)).toBeVisible();
  expect(screen.getByText('1,200 JPY')).toBeVisible();
  reads.rows.mockReturnValue({ data: [expense], isFetching: true, refetch: reads.retry });
  view.rerender(<ExpensePage />);
  expect(screen.queryByRole('status', { name: 'loading' })).toBeNull();
  expect(screen.getByText(expense.description).closest('button')).toHaveAttribute(
    'aria-expanded',
    'true'
  );
  fireEvent.click(title);
  expect(title).toHaveClass('line-clamp-2');
  reads.rows.mockReturnValue({ data: [], refetch: reads.retry });
  view.rerender(<ExpensePage />);
  expect(screen.getByText('noExpenses')).toBeVisible();
  expect(screen.getByText('noExportResults')).toBeVisible();
});
