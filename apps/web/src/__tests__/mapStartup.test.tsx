import {
  IsRestoringProvider,
  onlineManager,
  QueryClient,
  QueryClientProvider,
} from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import MapPage from '@/app/(app)/map/page';
import { MapLoadingBoundary, MapWait } from '@/components/map/MapLoadingBoundary';
import { tripKeys } from '@/hooks/queries/keys';
import { useUnreadNotificationCount } from '@/hooks/queries/useNotifications';
import { localDateKey } from '@/lib/tripStatus';
import { resolveLocation } from '@/lib/places/resolve';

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
  useTripRoute: () => ({}),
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

const client = new QueryClient({
  defaultOptions: { queries: { retry: false, staleTime: 30_000 } },
});
afterEach(() => {
  cleanup();
  client.clear();
  onlineManager.setOnline(true);
  vi.restoreAllMocks();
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

const trip = {
  id: 'return',
  name: '陽朔',
  hash_code: 'return01',
  ledger: { baseCurrency: 'TWD', moneyScale: 2 },
  start_date: '2024-12-20',
  end_date: '2024-12-24',
};
const city = resolveLocation({
  name: '臺中市',
  display_name: '臺中市',
  country_code: 'TW',
  lat: 24.15,
  lon: 120.67,
})!;
function places(flight: boolean) {
  return [
    {
      ...city,
      tripIds: [trip.id],
      weight: flight ? 0 : 1,
      records: [
        {
          tripId: trip.id,
          source: 'day',
          dayNumber: 5,
          lat: city.lat,
          lon: city.lon,
          passage: flight ? 'flight' : undefined,
        },
      ],
    },
  ];
}
function cacheMap() {
  client.setQueryData(tripKeys.list, [trip]);
  client.setQueryData(tripKeys.visitedPlacesFor(null, localDateKey()), places(false));
}
function map(restoring = false) {
  return (
    <QueryClientProvider client={client}>
      <IsRestoringProvider value={restoring}>
        <MapLoadingBoundary>
          <MapPage />
        </MapLoadingBoundary>
      </IsRestoringProvider>
    </QueryClientProvider>
  );
}

it('withholds restored totals and pins through both serialized map reads', async () => {
  cacheMap();
  await client.invalidateQueries({ refetchType: 'none' });
  const list = Promise.withResolvers<unknown>();
  const layer = Promise.withResolvers<unknown>();
  reads.list.mockReturnValue(list.promise);
  reads.places.mockReturnValue(layer.promise);
  function expectWaiting() {
    expect(screen.queryByText('canvas')).toBeNull();
    expect(screen.queryByRole('heading')).toBeNull();
    expect(screen.queryByText('臺中市')).toBeNull();
    expect(screen.getByRole('status')).toBeVisible();
  }
  const view = render(map(true));
  expectWaiting();
  expect(reads.list).not.toHaveBeenCalled();
  view.rerender(map());
  expect(reads.list).toHaveBeenCalledOnce();
  expect(reads.places).not.toHaveBeenCalled();
  expectWaiting();
  await act(async () => list.resolve({ success: true, data: [trip] }));
  await waitFor(() => expect(reads.places).toHaveBeenCalledOnce());
  expectWaiting();
  expect(screen.getByRole('button', { name: 'layers' })).toBeEnabled();
  await act(async () => layer.resolve({ success: true, data: places(true) }));
  expect(await screen.findByText('canvas')).toBeVisible();
  expect(screen.getByRole('heading', { name: 'pastMatches' })).toBeVisible();
  expect(screen.getByRole('button', { name: /臺中市.*flightOnlyCount/ })).toBeVisible();
  expect(screen.queryByText('heatVisits')).toBeNull();
});

it('checks an invalidated layer even if another page already loaded the list', async () => {
  cacheMap();
  await client.invalidateQueries({ queryKey: tripKeys.visitedPlaces });
  const layer = Promise.withResolvers<unknown>();
  reads.places.mockReturnValue(layer.promise);
  render(map());
  expect(reads.list).not.toHaveBeenCalled();
  expect(screen.getByRole('status', { name: 'loadingLayer' })).toBeVisible();
  expect(screen.queryByText('canvas')).toBeNull();
  await act(async () => layer.resolve({ success: false, code: 'FORBIDDEN', error: 'FORBIDDEN' }));
  expect(await screen.findByText('queryLoadFailed')).toBeVisible();
  expect(screen.queryByRole('heading', { name: 'pastSummary' })).toBeNull();
  expect(screen.queryByText('canvas')).toBeNull();
});

it('opens fresh in-memory results immediately and keeps a search through background refreshes', async () => {
  cacheMap();
  render(map());
  expect(reads.list).not.toHaveBeenCalled();
  expect(reads.places).not.toHaveBeenCalled();
  const canvas = screen.getByText('canvas');
  const search = screen.getByRole('searchbox');
  fireEvent.change(search, { target: { value: '臺中' } });
  for (const [key, read, data] of [
    [tripKeys.list, reads.list, [trip]],
    [tripKeys.visitedPlaces, reads.places, places(true)],
  ] as const) {
    const pending = Promise.withResolvers<unknown>();
    read.mockReturnValue(pending.promise);
    await act(async () => {
      void client.invalidateQueries({ queryKey: key });
    });
    await waitFor(() => expect(read).toHaveBeenCalledOnce());
    expect(screen.getByText('canvas')).toBe(canvas);
    expect(screen.getByRole('searchbox')).toBe(search);
    expect(search).toHaveValue('臺中');
    await act(async () => pending.resolve({ success: true, data }));
    await waitFor(() => expect(client.isFetching()).toBe(0));
  }
  expect(await screen.findByRole('button', { name: /臺中市.*flightOnlyCount/ })).toBeVisible();
  expect(screen.getByRole('searchbox')).toHaveValue('臺中');
});

it('uses saved places offline without waiting for a request', async () => {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  onlineManager.setOnline(false);
  cacheMap();
  await client.invalidateQueries({ refetchType: 'none' });
  render(map());
  expect(screen.getByText('canvas')).toBeVisible();
  expect(screen.getByText('臺中市')).toBeVisible();
  expect(screen.queryByRole('status')).toBeNull();
  expect(reads.list).not.toHaveBeenCalled();
  expect(reads.places).not.toHaveBeenCalled();
});

it('offers the cached map with a retry after an unsuccessful first refresh', async () => {
  cacheMap();
  await client.invalidateQueries({ refetchType: 'none' });
  reads.list.mockRejectedValueOnce(new TypeError('Failed to fetch'));
  reads.places.mockRejectedValueOnce(new TypeError('Failed to fetch'));
  render(map());
  expect(await screen.findByText('canvas')).toBeVisible();
  expect(screen.getByText('臺中市')).toBeVisible();
  expect(screen.getByText('queryRefreshFailed')).toBeVisible();
  expect(screen.getByRole('button', { name: 'retry' })).toBeEnabled();
  expect(screen.queryByRole('status')).toBeNull();
});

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
