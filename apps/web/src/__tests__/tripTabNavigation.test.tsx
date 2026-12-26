import type { ReactNode } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ROUTES } from '@/constants/routes';
import { tripKeys } from '@/hooks/queries/keys';
import { clearTripAccessModes } from '@/hooks/queries/fetcher';
import { prepareTripTab, useTripTabNavigation } from '@/hooks/queries/useTripTabNavigation';

const mocks = vi.hoisted(() => ({
  router: { push: vi.fn(), prefetch: vi.fn() },
  getTripStats: vi.fn(),
  getExpenses: vi.fn(),
  getTrip: vi.fn(),
  getNotes: vi.fn(),
  getTripPhotos: vi.fn(),
}));
vi.mock('@/actions', () => mocks);
vi.mock('@/i18n/navigation', () => ({ useRouter: () => mocks.router }));
vi.mock('@/components/providers/QueryProvider', () => ({ useAuthenticatedSession: () => true }));

const id = 'testtrip';
const stats = ROUTES.TRIP_STATS(id);
const ledger = { baseCurrency: 'TWD', moneyScale: 2 };
const report = { ledger, totalAmount: 123 };
const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

function setup() {
  const { result, unmount, rerender } = renderHook(
    (pathname: string) => useTripTabNavigation(id, pathname, true),
    {
      initialProps: ROUTES.TRIP_DETAIL(id),
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    }
  );
  return {
    unmount,
    rerender,
    result,
    click: async (href: string) => {
      const event = { preventDefault: vi.fn() };
      await act(async () => {
        window.dispatchEvent(new MouseEvent('click'));
        result.current.navigate(event, href);
      });
      return event;
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  mocks.getTripStats.mockResolvedValue({ success: true, data: report });
});
afterEach(() => {
  cleanup();
  client.clear();
  clearTripAccessModes();
  onlineManager.setOnline(true);
  vi.useRealTimers();
  vi.resetAllMocks();
});

it('only loads a requested cold tab, then leaves stale cache hits to the page', async () => {
  const { click } = setup();
  expect(client.isFetching()).toBe(0);
  expect((await click(stats)).preventDefault).toHaveBeenCalledOnce();
  expect(client.getQueryData(tripKeys.stats(id))).toEqual(report);
  expect(mocks.router.push).toHaveBeenCalledWith(stats);
  expect((await click(stats)).preventDefault).not.toHaveBeenCalled();
  expect(mocks.getTripStats).toHaveBeenCalledOnce();
  expect(mocks.getTrip).not.toHaveBeenCalled();
  expect(mocks.getExpenses).not.toHaveBeenCalled();
});

it('coalesces the pending expense rows and keeps any cached trip detail', async () => {
  client.setQueryData(tripKeys.detail(id), { ledger });
  mocks.getExpenses.mockResolvedValue({ success: true, data: [] });
  const open = () => prepareTripTab(client, id, ROUTES.TRIP_EXPENSES(id), true, true);
  await Promise.all([open(), open()]);
  expect(mocks.getExpenses).toHaveBeenCalledOnce();
  expect(mocks.getTrip).not.toHaveBeenCalled();
  expect(client.getQueryData(tripKeys.expenses(id))).toEqual([]);
});

it('never initiates private reads for a visitor or a new read offline', () => {
  for (const href of [ROUTES.TRIP_ALBUM(id), ROUTES.TRIP_NOTES(id)]) {
    expect(prepareTripTab(client, id, href, true, false)).toBeUndefined();
    expect(prepareTripTab(client, id, href, false, true)).toBeUndefined();
  }
  onlineManager.setOnline(false);
  expect(prepareTripTab(client, id, stats, true, true)).toBeUndefined();
  expect(client.getQueryCache().getAll()).toHaveLength(0);
});

it('releases a slow read to the destination and never pushes twice', async () => {
  const response = Promise.withResolvers<unknown>();
  mocks.getTripStats.mockReturnValue(response.promise);
  const { click, result } = setup();
  await click(stats);
  expect(result.current.pendingHref).toBe(stats);
  expect(mocks.router.prefetch).toHaveBeenCalledWith(stats);
  expect(mocks.router.push).not.toHaveBeenCalled();
  await act(() => vi.advanceTimersByTimeAsync(450));
  expect(mocks.router.push).toHaveBeenCalledWith(stats);
  await act(async () => response.resolve({ success: true, data: report }));
  expect(mocks.router.push).toHaveBeenCalledOnce();
  expect(client.getQueryData(tripKeys.stats(id))).toEqual(report);
});

it('does not resume a pending tab after another route replaced it without a click', async () => {
  const response = Promise.withResolvers<unknown>();
  mocks.getTripStats.mockReturnValue(response.promise);
  const { click, rerender, result } = setup();
  await click(stats);
  rerender(ROUTES.TRIP_EXPENSES(id));
  const afterReplacement = result.current.pendingHref;
  rerender(ROUTES.TRIP_DETAIL(id));
  await act(async () => response.resolve({ success: true, data: report }));
  expect(mocks.router.push).not.toHaveBeenCalled();
  expect(afterReplacement).toBeUndefined();
});

it.each(['other link', 'back', 'unmount'])('ignores a late response after %s', async (intent) => {
  const response = Promise.withResolvers<unknown>();
  mocks.getTripStats.mockReturnValue(response.promise);
  const { click, unmount } = setup();
  await click(stats);
  if (intent === 'other link') {
    client.setQueryData(tripKeys.notes(id), []);
    expect((await click(ROUTES.TRIP_NOTES(id))).preventDefault).not.toHaveBeenCalled();
  } else if (intent === 'back') {
    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
  } else unmount();
  await act(async () => response.resolve({ success: true, data: report }));
  await act(() => vi.advanceTimersByTimeAsync(500));
  expect(mocks.router.push).not.toHaveBeenCalled();
});
