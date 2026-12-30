import { bindQueryAccount } from '@/components/providers/PrivateScope';
import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TripWithMembers } from '@/types';

const mocks = vi.hoisted(() => ({ getTrips: vi.fn(), push: vi.fn() }));
vi.mock('@/actions', () => ({ getTrips: mocks.getTrips }));
vi.mock('@/hooks/queries/useTripShareEstimates', () => ({
  useTripShareEstimates: () => new Map(),
}));
vi.mock('@/actions/tripLanding.actions', () => ({ getTripLanding: vi.fn() }));
vi.mock('@/components/providers/QueryProvider', () => ({ useAuthenticatedSession: () => true }));
vi.mock('@/i18n/navigation', () => ({ useRouter: () => ({ push: mocks.push }), Link: 'a' }));
vi.mock('@/hooks/queries', async () => {
  const { useTrips } = await import('@/hooks/queries/useTripQueries');
  const { tripKeys } = await import('@/hooks/queries/keys');
  return { useTrips, tripKeys, useTripArchiveMutations: () => ({}) };
});
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock('@/components/trips/DeferredDialogs', () => ({
  CreateTripDialog: ({
    open,
    onSuccess,
  }: {
    open: boolean;
    onSuccess: (trip: { id: string }) => void;
  }) =>
    open ? (
      <button onClick={() => onSuccess({ id: 'committed-trip' })}>finish creation</button>
    ) : null,
  JoinTripDialog: () => null,
  TripExpenseQuickAdd: () => null,
}));
vi.mock('@/components/trips/TripList', () => ({
  default: ({ trips }: { trips: TripWithMembers[] }) => (
    <div>{trips.map((trip) => trip.name).join(',')}</div>
  ),
}));
vi.mock('@/components/trips/EmptyTripsState', () => ({
  default: ({ onCreate }: { onCreate: () => void }) => (
    <div>
      <p>empty-trips</p>
      <button onClick={onCreate}>createTrip</button>
    </div>
  ),
}));
vi.mock('@/components/map', () => ({
  TripMapView: ({ loading }: { loading: boolean }) => (
    <p>{loading ? 'map-loading' : 'map-ready'}</p>
  ),
}));

import TripsPage from '@/app/(app)/trips/page';
import MapPage from '@/app/(app)/map/page';
import { TripLinkSelect } from '@/components/collections/RecordFormFields';
import { useTrips } from '@/hooks/queries/useTripQueries';
import { tripKeys } from '@/hooks/queries/keys';
import { ActionQueryError, unwrapActionResult } from '@/lib/actionQuery';

let client: QueryClient;
beforeEach(() => {
  vi.clearAllMocks();
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});
afterEach(() => {
  cleanup();
  client.clear();
});
function mount() {
  return render(
    <QueryClientProvider client={client}>
      <TripsPage />
    </QueryClientProvider>
  );
}
describe('trip list query feedback', () => {
  it('navigates to the created ID when only a commit receipt is returned', async () => {
    mocks.getTrips.mockResolvedValue({ success: true, data: [] });
    mount();
    await screen.findByText('empty-trips');
    fireEvent.click(screen.getByRole('button', { name: 'createTrip' }));
    fireEvent.click(await screen.findByRole('button', { name: 'finish creation' }));
    expect(mocks.push).toHaveBeenCalledExactlyOnceWith('/trips/committed-trip');
  });
  it.each(['FORBIDDEN', 'UNAUTHORIZED', 'NOT_FOUND'])(
    'hides the previously loaded map and list after a %s response',
    async (code) => {
      client.setQueryData(tripKeys.list, [{ id: 'trip', name: 'Private trip', archived_at: null }]);
      mocks.getTrips.mockResolvedValue({ success: false, code, error: code });
      render(
        <QueryClientProvider client={client}>
          <MapPage />
          <TripsPage />
        </QueryClientProvider>
      );
      expect(screen.getByText('map-ready')).toBeVisible();
      expect(screen.getByText('Private trip')).toBeVisible();
      if (code === 'UNAUTHORIZED') {
        expect(await screen.findByRole('link', { name: 'login' })).toHaveAttribute(
          'href',
          '/login?redirect=%2Fmap'
        );
        expect(screen.getByText('queryLoadFailed')).toBeVisible();
      } else {
        await waitFor(() => expect(screen.getAllByText('queryLoadFailed')).toHaveLength(2));
        expect(screen.queryByRole('link', { name: 'login' })).toBeNull();
      }
      expect(screen.queryByText('Private trip')).toBeNull();
      expect(screen.queryByText('map-ready')).toBeNull();
      expect(screen.queryByText('empty-trips')).toBeNull();
    }
  );

  it('preserves the cached map on background failure', async () => {
    client.setQueryData(tripKeys.list, []);
    mocks.getTrips.mockResolvedValue({ success: false, error: 'INTERNAL_ERROR' });
    render(
      <QueryClientProvider client={client}>
        <MapPage />
      </QueryClientProvider>
    );
    await screen.findByText('queryRefreshFailed');
    expect(screen.getByText('map-ready')).toBeInTheDocument();
    expect(screen.queryByText('map-loading')).not.toBeInTheDocument();
  });

  it('disables a failed trip selector and retries without submitting its parent form', async () => {
    mocks.getTrips.mockResolvedValue({ success: false, error: 'INTERNAL_ERROR' });
    const submit = vi.fn((event: React.FormEvent) => event.preventDefault());
    render(
      <QueryClientProvider client={client}>
        <form onSubmit={submit}>
          <TripLinkSelect value={null} onChange={vi.fn()} />
        </form>
      </QueryClientProvider>
    );
    await screen.findByText('queryLoadFailed');
    expect(screen.getByRole('combobox')).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'retry' }));
    expect(submit).not.toHaveBeenCalled();
    await waitFor(() => expect(mocks.getTrips).toHaveBeenCalledTimes(2));
  });

  it('preserves the failure code and successful null/empty values', () => {
    expect(unwrapActionResult({ success: true, data: null })).toBeNull();
    expect(unwrapActionResult({ success: true, data: [] })).toEqual([]);
    try {
      unwrapActionResult({ success: false, error: 'db unavailable', code: 'INTERNAL_ERROR' });
      expect.fail('must throw');
    } catch (error) {
      expect(error).toBeInstanceOf(ActionQueryError);
      expect(error).toMatchObject({ message: 'db unavailable', code: 'INTERNAL_ERROR' });
    }
  });

  it('shows a retryable error, not empty trips, and recovers on retry', async () => {
    mocks.getTrips.mockResolvedValueOnce({ success: false, error: 'INTERNAL_ERROR' });
    mocks.getTrips.mockResolvedValueOnce({ success: true, data: [] });
    mount();
    await screen.findByText('queryLoadFailed');
    expect(screen.queryByText('empty-trips')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'retry' }));
    await screen.findByText('empty-trips');
    expect(mocks.getTrips).toHaveBeenCalledTimes(2);
  });

  it('keeps cached rows during refetch and after a transport failure', async () => {
    client.setQueryData(tripKeys.list, [{ id: 'trip', name: 'Cached trip', archived_at: null }]);
    let reject!: (reason: Error) => void;
    mocks.getTrips.mockReturnValue(
      new Promise((_, fail) => {
        reject = fail;
      })
    );
    mount();
    await waitFor(() => expect(mocks.getTrips).toHaveBeenCalledOnce());
    expect(screen.queryByText('queryRefreshing')).toBeNull();
    expect(screen.getByText('Cached trip')).toBeInTheDocument();
    expect(screen.getByText('refreshingList')).toHaveAttribute('role', 'status');
    expect(screen.queryByRole('status', { name: 'card.loading' })).toBeNull();
    await act(async () => reject(new Error('offline')));
    await screen.findByText('queryRefreshFailed');
    expect(screen.queryByText('refreshingList')).toBeNull();
    expect(screen.getByText('Cached trip')).toBeInTheDocument();
  });

  it('does not restore denied trips if the next request loses its connection', async () => {
    client.setQueryData(tripKeys.list, [{ id: 'old', name: 'Denied trip', archived_at: null }]);
    mocks.getTrips
      .mockResolvedValueOnce({ success: false, code: 'UNAUTHORIZED', error: 'UNAUTHORIZED' })
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce({ success: true, data: [] });
    mount();
    await screen.findByText('queryLoadFailed');
    await act(async () => client.refetchQueries({ queryKey: tripKeys.list }));
    expect(mocks.getTrips).toHaveBeenCalledTimes(2);
    expect(client.getQueryState(tripKeys.list)?.error).toMatchObject({ code: 'UNAUTHORIZED' });
    expect(screen.queryByText('Denied trip')).toBeNull();
    expect(screen.getByText('queryLoadFailed')).toBeVisible();
    await act(async () => client.refetchQueries({ queryKey: tripKeys.list }));
    expect(await screen.findByText('empty-trips')).toBeVisible();
  });

  it('labels cached trips and keeps the two tab counts in sync with the displayed snapshot', async () => {
    const trip = {
      id: 't',
      name: 'Saved',
      archived_at: null,
      ledger: { baseCurrency: 'JPY', moneyScale: 2 },
    };
    const archived = { ...trip, id: 'old', archived_at: '2026-01-01' };
    client.setQueryData(tripKeys.list, [trip, archived]);
    let resolve!: (value: unknown) => void;
    mocks.getTrips.mockReturnValueOnce(
      new Promise((done) => {
        resolve = done;
      })
    );
    mount();
    expect(screen.getByText('refreshingList')).toBeVisible();
    expect(screen.getByRole('tab', { name: 'tabActive (1)' })).toBeVisible();
    expect(screen.getByRole('tab', { name: 'tabArchived (1)' })).toBeVisible();
    expect(screen.getByText('Saved')).toBeVisible();
    await act(async () =>
      resolve({
        success: true,
        data: [{ ...trip, name: 'Updated' }, { ...trip, name: 'New', id: 'n' }, archived],
      })
    );
    expect(await screen.findByText('Updated,New')).toBeVisible();
    expect(screen.getByRole('tab', { name: 'tabActive (2)' })).toBeVisible();
    expect(screen.queryByText('refreshingList')).toBeNull();
  });

  it('checks an empty tab or filter without labelling it as a visible saved list', async () => {
    const user = userEvent.setup();
    const archived = {
      id: 'old',
      name: 'Kyoto',
      archived_at: '2026-01-01',
      ledger: { baseCurrency: 'JPY', moneyScale: 2 },
    };
    client.setQueryData(tripKeys.list, [archived]);
    const read = Promise.withResolvers<unknown>();
    mocks.getTrips.mockReturnValueOnce(read.promise);
    mount();
    expect(screen.getByText('card.loading')).toBeVisible();
    expect(screen.queryByText('noActiveTrips')).toBeNull();
    expect(screen.queryByText('refreshingList')).toBeNull();

    await user.click(screen.getByRole('tab', { name: 'tabArchived (1)' }));
    expect(screen.getByText('Kyoto')).toBeVisible();
    expect(screen.getByText('refreshingList')).toBeVisible();
    const search = screen.getByRole('searchbox');
    fireEvent.change(search, { target: { value: 'Osaka' } });
    expect(screen.queryByText('card.loading')).toBeNull();
    expect(screen.getByText('checkingMatches').closest('[role="status"]')).toHaveAttribute(
      'aria-busy',
      'true'
    );
    expect(screen.queryByText('refreshingList')).toBeNull();
    expect(screen.queryByText('noMatchingTrips')).toBeNull();
    expect(screen.getByRole('button', { name: 'resetTripView' })).toBeEnabled();

    await act(async () => read.resolve({ success: true, data: [archived] }));
    expect(await screen.findByText('noMatchingTrips')).toBeVisible();
    expect(screen.queryByText('checkingMatches')).toBeNull();
    expect(search).toHaveValue('Osaka');
    await user.click(screen.getByRole('tab', { name: 'tabActive (0)' }));
    expect(screen.getByText('noActiveTrips')).toBeVisible();
    expect(screen.queryByText('card.loading')).toBeNull();
  });

  it('keeps the search and sort when the updated list contains a new match', async () => {
    const saved = {
      id: 't',
      name: 'Kyoto',
      archived_at: null,
      ledger: { baseCurrency: 'JPY', moneyScale: 2 },
    };
    client.setQueryData(tripKeys.list, [saved]);
    const read = Promise.withResolvers<unknown>();
    mocks.getTrips.mockReturnValueOnce(read.promise);
    mount();
    const search = screen.getByRole('searchbox');
    fireEvent.change(search, { target: { value: 'Osaka' } });
    fireEvent.click(screen.getByRole('button', { name: 'sortAndFilter' }));
    fireEvent.change(screen.getByRole('combobox', { name: 'sortTrips' }), {
      target: { value: 'latest' },
    });
    const status = screen.getByRole('status', { busy: true });
    expect(status).toHaveTextContent('order.latest');
    expect(status).toHaveTextContent('checkingMatches');
    expect(status).not.toHaveTextContent('noMatchingTrips');
    expect(screen.queryByText('card.loading')).toBeNull();

    await act(async () =>
      read.resolve({ success: true, data: [saved, { ...saved, id: 'new', name: 'Osaka' }] })
    );
    expect(await screen.findByText('Osaka')).toBeVisible();
    expect(status).toHaveAttribute('aria-busy', 'false');
    expect(status).toHaveTextContent('matches');
    expect(status).toHaveTextContent('order.latest');
    expect(status).not.toHaveTextContent('checkingMatches');
    expect(search).toHaveValue('Osaka');
    expect(mocks.getTrips).toHaveBeenCalledOnce();
  });

  it('does not offer first-trip onboarding while checking a restored empty list', async () => {
    client.setQueryData(tripKeys.list, []);
    let resolve!: (response: unknown) => void;
    mocks.getTrips.mockReturnValue(
      new Promise((done) => {
        resolve = done;
      })
    );
    mount();
    const pending = await screen.findByRole('status', { name: 'card.loading' });
    expect(pending.querySelector('[data-trip-card-skeleton]')).toBeNull();
    expect(screen.queryByText('queryRefreshing')).toBeNull();
    expect(screen.queryByText('empty-trips')).not.toBeInTheDocument();
    await act(async () =>
      resolve({
        success: true,
        data: [
          {
            id: 'created',
            name: 'Spring',
            archived_at: null,
            ledger: { baseCurrency: 'JPY', moneyScale: 2 },
          },
        ],
      })
    );
    expect(await screen.findByText('Spring')).toBeInTheDocument();
  });

  it('distinguishes a cached empty list from missing data on refresh failure', async () => {
    client.setQueryData(tripKeys.list, []);
    mocks.getTrips.mockResolvedValue({ success: false, error: 'INTERNAL_ERROR' });
    mount();
    await screen.findByText('queryRefreshFailed');
    expect(screen.getByText('empty-trips')).toBeInTheDocument();
    expect(screen.queryByText('queryLoadFailed')).not.toBeInTheDocument();
  });

  it('revalidates a stale list on return using the account of the original document', async () => {
    bindQueryAccount(client, 'user:original');
    client.setDefaultOptions({
      queries: { retry: false, staleTime: 30000, refetchOnWindowFocus: false },
    });
    client.setQueryData(tripKeys.list, [{ id: 'trip', name: 'Earlier', archived_at: null }]);
    mocks.getTrips.mockResolvedValueOnce({
      success: false,
      error: 'ACCOUNT_CHANGED',
      code: 'UNAUTHORIZED',
    });
    mount();
    expect(screen.getByText('Earlier')).toBeVisible();
    try {
      await act(async () => {
        focusManager.setFocused(false);
        focusManager.setFocused(true);
      });
      expect(mocks.getTrips).not.toHaveBeenCalled();
      await act(async () => {
        focusManager.setFocused(false);
        await client.invalidateQueries({ queryKey: tripKeys.list, refetchType: 'none' });
        focusManager.setFocused(true);
      });
      await screen.findByText('queryLoadFailed');
      expect(mocks.getTrips).toHaveBeenCalledExactlyOnceWith('original');
      expect(screen.queryByText('Earlier')).toBeNull();
    } finally {
      focusManager.setFocused(undefined);
    }
  });

  it('does not fetch disabled trips, then fetches when enabled', async () => {
    function Probe({ enabled }: { enabled: boolean }) {
      const query = useTrips(enabled);
      return <span>{query.isSuccess ? 'ready' : 'waiting'}</span>;
    }
    mocks.getTrips.mockResolvedValue({ success: true, data: [] });
    const view = render(
      <QueryClientProvider client={client}>
        <Probe enabled={false} />
      </QueryClientProvider>
    );
    expect(mocks.getTrips).not.toHaveBeenCalled();
    view.rerender(
      <QueryClientProvider client={client}>
        <Probe enabled />
      </QueryClientProvider>
    );
    await waitFor(() => expect(screen.getByText('ready')).toBeInTheDocument());
    expect(mocks.getTrips).toHaveBeenCalledOnce();
  });
});
