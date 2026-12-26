import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, waitFor, cleanup } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({
  path: '/trips/abc12345',
  authenticated: true,
  landing: vi.fn(),
  shell: vi.fn(),
  trip: vi.fn(),
  itinerary: vi.fn(),
  unread: vi.fn(),
}));
vi.mock('@/i18n/navigation', () => ({ usePathname: () => mocks.path }));
vi.mock('@/components/providers/QueryProvider', () => ({
  useAuthenticatedSession: () => mocks.authenticated,
}));
vi.mock('@/actions/tripLanding.actions', () => ({ getLedgerTripLanding: mocks.landing }));
vi.mock('@/actions', () => ({
  getTripShell: mocks.shell,
  getTrip: mocks.trip,
  getItinerary: mocks.itinerary,
  getUnreadNotificationCount: mocks.unread,
}));
import { useTripShell, useTrip, useItinerary } from '@/hooks/queries/useTripQueries';
import { useUnreadNotificationCount } from '@/hooks/queries/useNotifications';
import { startTripLanding } from '@/hooks/queries/useLandingRead';
import { tripKeys } from '@/hooks/queries/keys';
import { clearTripAccessModes } from '@/hooks/queries/fetcher';
const payload = {
  shell: { id: 'trip', name: 'Tokyo', ledger: { baseCurrency: 'TWD', moneyScale: 2 } },
  trip: { id: 'trip', name: 'Tokyo', ledger: { baseCurrency: 'TWD', moneyScale: 2 } },
  itinerary: [],
  checklists: [],
  settlement: null,
};
function Page() {
  const trip = useTrip('abc12345');
  const itinerary = useItinerary('abc12345');
  return (
    <span>
      {trip.data?.name} {itinerary.isSuccess ? 'ready' : 'loading'}
    </span>
  );
}
function Shell({ children }: { children?: React.ReactNode }) {
  const shell = useTripShell('abc12345');
  return (
    <div>
      {shell.data?.name}
      {children}
    </div>
  );
}
let client: QueryClient;
beforeEach(() => {
  vi.clearAllMocks();
  clearTripAccessModes();
  mocks.path = '/trips/abc12345';
  mocks.authenticated = true;
  mocks.landing.mockResolvedValue({ success: true, data: payload });
  mocks.shell.mockResolvedValue({ success: true, data: payload.shell });
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30_000 } } });
});
afterEach(() => {
  cleanup();
  client.clear();
  onlineManager.setOnline(true);
  vi.unstubAllGlobals();
});
describe('landing hook wiring', () => {
  it('starts the clicked itinerary during navigation, sharing the pending read with the page', async () => {
    const reply = Promise.withResolvers<{ success: true; data: typeof payload }>();
    mocks.landing.mockReturnValueOnce(reply.promise);
    const started = startTripLanding(client, 'abc12345');
    expect(mocks.landing).toHaveBeenCalledOnce();
    const view = render(
      <QueryClientProvider client={client}>
        <Shell>
          <Page />
        </Shell>
      </QueryClientProvider>
    );
    reply.resolve({ success: true, data: payload });
    await started;
    await waitFor(() => expect(view.getByText(/ready/)).toBeTruthy());
    expect(mocks.landing).toHaveBeenCalledOnce();
    expect(mocks.shell).not.toHaveBeenCalled();
    expect(mocks.trip).not.toHaveBeenCalled();
    expect(mocks.itinerary).not.toHaveBeenCalled();
  });
  it('leaves offline, busy and partially cached routes to their normal reads', async () => {
    onlineManager.setOnline(false);
    expect(startTripLanding(client, 'abc12345')).toBeUndefined();
    onlineManager.setOnline(true);
    const read = client.fetchQuery({ queryKey: tripKeys.currentUser, queryFn: async () => null });
    expect(startTripLanding(client, 'abc12345')).toBeUndefined();
    await read;
    client.setQueryData(tripKeys.shell('abc12345'), payload.shell);
    expect(startTripLanding(client, 'abc12345')).toBeUndefined();
    expect(mocks.landing).not.toHaveBeenCalled();
    expect(client.getQueryData(tripKeys.detail('abc12345'))).toBeUndefined();
  });
  it('requests the direct trip landing ahead of both unread badges', async () => {
    mocks.unread.mockResolvedValue({ success: true, data: { count: 2 } });
    function Bell() {
      useUnreadNotificationCount();
      return null;
    }
    render(
      <QueryClientProvider client={client}>
        <Bell />
        <Bell />
        <Shell />
      </QueryClientProvider>
    );
    await waitFor(() => expect(mocks.unread).toHaveBeenCalledOnce());
    expect(mocks.landing).toHaveBeenCalledBefore(mocks.unread);
  });
  it('coalesces the mounted shell and page into one authenticated bootstrap', async () => {
    const view = render(
      <QueryClientProvider client={client}>
        <Shell>
          <Page />
        </Shell>
      </QueryClientProvider>
    );
    await waitFor(() => expect(view.getByText(/ready/)).toBeTruthy());
    expect(mocks.landing).toHaveBeenCalledOnce();
    expect(mocks.shell).not.toHaveBeenCalled();
    expect(mocks.trip).not.toHaveBeenCalled();
    expect(mocks.itinerary).not.toHaveBeenCalled();
  });
  it('loads a public landing with one GET and no authenticated action', async () => {
    mocks.authenticated = false;
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => payload });
    vi.stubGlobal('fetch', fetchMock);
    const view = render(
      <QueryClientProvider client={client}>
        <Shell>
          <Page />
        </Shell>
      </QueryClientProvider>
    );
    await waitFor(() => expect(view.getByText(/ready/)).toBeTruthy());
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('/landing?date='), {
      cache: 'no-store',
    });
    expect(mocks.landing).not.toHaveBeenCalled();
    expect(mocks.trip).not.toHaveBeenCalled();
  });
  it('starts the cold header before child reads and reuses it across observers', async () => {
    mocks.path = '/trips/abc12345/expenses';
    mocks.trip.mockResolvedValue({ success: true, data: payload.trip });
    function Child() {
      const trip = useTrip('abc12345');
      return <span>{trip.data ? 'ready' : 'loading'}</span>;
    }
    const view = render(
      <QueryClientProvider client={client}>
        <Shell>
          <Child />
        </Shell>
        <Shell />
      </QueryClientProvider>
    );
    await waitFor(() => expect(view.getByText('ready')).toBeTruthy());
    expect(mocks.shell).toHaveBeenCalledOnce();
    expect(mocks.shell).toHaveBeenCalledBefore(mocks.trip);
    expect(mocks.landing).not.toHaveBeenCalled();
  });

  it('keeps other tabs on the lightweight shell request', async () => {
    mocks.path = '/trips/abc12345/expenses';
    const view = render(
      <QueryClientProvider client={client}>
        <Shell />
      </QueryClientProvider>
    );
    await waitFor(() => expect(view.getByText('Tokyo')).toBeTruthy());
    expect(mocks.shell).toHaveBeenCalledOnce();
    expect(mocks.landing).not.toHaveBeenCalled();
  });
});
