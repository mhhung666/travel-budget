import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import MapPage from '@/app/(app)/map/page';
import { MapLoadingBoundary, MapWait } from '@/components/map/MapLoadingBoundary';
import { tripKeys } from '@/hooks/queries/keys';
import { useUnreadNotificationCount } from '@/hooks/queries/useNotifications';

const reads = vi.hoisted(() => ({ list: vi.fn(), places: vi.fn(), count: vi.fn(), member: true }));
vi.mock('@/components/providers/QueryProvider', () => ({
  useAuthenticatedSession: () => reads.member,
}));
vi.mock('@/actions', () => ({
  getTrips: reads.list,
  getVisitedPlaces: reads.places,
  getUnreadNotificationCount: reads.count,
}));
vi.mock('@/actions/tripLanding.actions', () => ({ getLedgerTripLanding: vi.fn() }));
vi.mock('@/i18n/navigation', () => ({ usePathname: () => '/map', Link: 'a' }));
vi.mock('@/hooks/queries', async () => ({
  useTrips: (await import('@/hooks/queries/useTripQueries')).useTrips,
  useVisitedPlaces: (await import('@/hooks/queries/useVisitedPlaces')).useVisitedPlaces,
  useMapPhotos: () => ({}),
  useCollections: () => ({}),
  useAirports: () => ({}),
}));
vi.mock('@/components/map', async () => ({
  TripMapView: (await import('@/components/map/TripMapView')).default,
}));
vi.mock('next/dynamic', () => ({ default: () => () => <span>canvas</span> }));
vi.mock('@/components/map/PhotoPinDialog', () => ({ default: () => null }));
vi.mock('@/components/collections/DeferredDialogs', () => ({ FlightRecordDialog: () => null }));

const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
afterEach(() => {
  cleanup();
  client.clear();
  reads.member = true;
  vi.resetAllMocks();
});

it('offers guests a return to the map without starting any member reads', () => {
  reads.member = false;
  client.setQueryData(tripKeys.list, [{ id: 'private', name: 'Cached trip' }]);
  render(
    <QueryClientProvider client={client}>
      <MapPage />
    </QueryClientProvider>
  );
  expect(screen.getByRole('heading', { name: 'signInTitle' })).toBeVisible();
  expect(screen.getByRole('link', { name: 'login' })).toHaveAttribute(
    'href',
    '/login?redirect=%2Fmap'
  );
  expect(screen.queryByText('Cached trip')).toBeNull();
  expect(screen.queryByText('queryLoadFailed')).toBeNull();
  expect(screen.queryByRole('button', { name: 'retry' })).toBeNull();
  expect(reads.list).not.toHaveBeenCalled();
  expect(reads.places).not.toHaveBeenCalled();
});

it('offers sign-in when the session expires while loading a map layer', async () => {
  reads.list.mockResolvedValue({ success: true, data: [] });
  reads.places.mockResolvedValue({ success: false, code: 'UNAUTHORIZED', error: 'UNAUTHORIZED' });
  render(
    <QueryClientProvider client={client}>
      <MapPage />
    </QueryClientProvider>
  );
  expect(await screen.findByRole('link', { name: 'login' })).toHaveAttribute(
    'href',
    '/login?redirect=%2Fmap'
  );
  expect(screen.queryByText('canvas')).toBeNull();
  expect(screen.queryByText('queryLoadFailed')).toBeNull();
});

function Badge() {
  const { data } = useUnreadNotificationCount();
  return <span>{data}</span>;
}

it.each([false, true])(
  'leaves no secondary read queued behind a slow map (restored list %s)',
  async (restored) => {
    if (restored) client.setQueryData(tripKeys.list, [], { updatedAt: 1 });
    const list = Promise.withResolvers<unknown>();
    const places = Promise.withResolvers<unknown>();
    reads.list.mockReturnValue(list.promise);
    reads.places.mockReturnValue(places.promise);
    reads.count.mockResolvedValue({ success: true, data: { count: 7 } });
    render(
      <QueryClientProvider client={client}>
        <MapLoadingBoundary>
          <Badge />
          <MapPage />
        </MapLoadingBoundary>
      </QueryClientProvider>
    );
    expect(reads.list).toHaveBeenCalledOnce();
    expect(reads.places).not.toHaveBeenCalled();
    expect(reads.count).not.toHaveBeenCalled();
    await act(async () => list.resolve({ success: true, data: [] }));
    await waitFor(() => expect(reads.places).toHaveBeenCalledOnce());
    expect(reads.count).not.toHaveBeenCalled();
    await act(async () => places.resolve({ success: true, data: [] }));
    expect(await screen.findByText('canvas')).toBeVisible();
    expect(await screen.findByText('7')).toBeVisible();
    expect(reads.count).toHaveBeenCalledOnce();
  }
);

it('detaches the old document from map reads during a user-requested reload', () => {
  reads.list.mockReturnValue(new Promise(() => {}));
  const page = (reloading: boolean) => (
    <QueryClientProvider client={client}>
      <MapWait value={{ waiting: true, reloading, slow: true }}>
        <Badge />
        <MapPage />
      </MapWait>
    </QueryClientProvider>
  );
  const view = render(page(false));
  const list = client.getQueryCache().find({ queryKey: tripKeys.list });
  expect(list?.getObserversCount()).toBe(1);
  view.rerender(page(true));
  expect(list?.getObserversCount()).toBe(0);
  expect(screen.queryByRole('button', { name: 'reloadMap' })).toBeNull();
  expect(reads.places).not.toHaveBeenCalled();
  expect(reads.count).not.toHaveBeenCalled();
});
