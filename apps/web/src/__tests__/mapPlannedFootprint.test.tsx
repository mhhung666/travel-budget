import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { resolveLocation } from '@/lib/places/resolve';
import { computeMapStats, plannedCountrySet, visitedCountrySet } from '@/components/map/stats';
import type { TripDestinationPoint } from '@/components/map/types';
import { ActionQueryError } from '@/lib/actionQuery';
import { isPlannedTrip } from '@/lib/tripStatus';
import MapPage from '@/app/(app)/map/page';
import TripMapView from '@/components/map/TripMapView';
import { OfflineBanner } from '@/components/OfflineBanner';
import type { TripWithMembers } from '@/types';

const read = <T,>(data: T) => ({
  data,
  error: null,
  isError: false,
  isPending: false,
  isFetching: false,
  isPaused: false,
  status: 'success',
  fetchStatus: 'idle',
  refetch: vi.fn(),
});

const state = vi.hoisted(() => ({
  failPhotos: false,
  withPhoto: false,
  failPlaces: false,
  retryPhotos: vi.fn(),
  denied: false,
  tripIds: ['trip-1'],
}));
vi.mock('@/components/providers/QueryProvider', () => ({ useAuthenticatedSession: () => true }));
vi.mock('@/hooks/queries', () => ({
  useTrips: () => read([]),
  useTripRoute: () => ({}),
  useVisitedPlaces: () =>
    state.failPlaces
      ? { ...read(undefined), isError: true }
      : {
          ...read([
            {
              lat: 35.68,
              lon: 139.69,
              name: 'Tokyo',
              countryCode: 'JP',
              weight: 2,
              place: {
                id: 'ne:1159151609',
                level: 'city',
                type: 'city',
                countryCode: 'JP',
                name: '東京',
                names: { en: 'Tokyo' },
              },
              records: [1, 2].map((dayNumber) => ({
                tripId: 'trip-1',
                dayNumber,
                source: 'day',
                lat: 35.68,
                lon: 139.69,
              })),
              planned: true,
              tripIds: state.tripIds,
            },
          ]),
          isError: state.denied,
          error: state.denied ? new ActionQueryError('FORBIDDEN', 'FORBIDDEN') : null,
        },
  useMapPhotos: (enabled: boolean) => {
    if (enabled && state.failPhotos) {
      return { ...read(undefined), isError: true, refetch: state.retryPhotos };
    }
    const photo = {
      id: 'p1',
      trip_id: 'trip-1',
      name: 'Private album',
      thumb_url: '/private.jpg',
      location: { lat: 35.68, lon: 139.69 },
    };
    return read(enabled && state.withPhoto ? [photo] : []);
  },
  useCollections: () => read({ flights: [], stays: [], countries: [] }),
  useAirports: () => read([]),
}));
vi.mock('next/dynamic', () => ({ default: () => () => <div data-testid="map-canvas" /> }));
vi.mock('@/components/map/MapShareDialog', () => ({ default: () => null }));
vi.mock('@/components/map/PhotoPinDialog', () => ({
  default: ({ pin }: { pin: { name: string } | null }) =>
    pin && <div role="dialog">{pin.name}</div>,
}));
vi.mock('@/components/collections/DeferredDialogs', () => ({
  FlightRecordDialog: ({ open }: { open: boolean }) =>
    open ? <div role="dialog">flight-form</div> : null,
}));

const NOW = new Date(2026, 8, 17, 12);

afterEach(() => {
  cleanup();
  state.withPhoto = false;
  state.denied = false;
  state.tripIds = ['trip-1'];
  state.failPhotos = false;
  state.failPlaces = false;
  state.retryPhotos.mockClear();
});

describe('isPlannedTrip', () => {
  it('treats trips as footprints from their departure day onwards', () => {
    expect(isPlannedTrip('2026-09-18', '2026-09-20', NOW)).toBe(true);
    expect(isPlannedTrip(null, null, NOW)).toBe(true);
    expect(isPlannedTrip('2026-09-17', '2026-09-20', NOW)).toBe(false);
    expect(isPlannedTrip('2026-03-01', '2026-03-05', NOW)).toBe(false);
    expect(isPlannedTrip(null, '2026-03-05', NOW)).toBe(false);
  });
});

describe('map stats with planned trips', () => {
  const point = (countryCode: string, planned: boolean, lat: number): TripDestinationPoint => ({
    id: `${countryCode}-${lat}`,
    tripName: countryCode,
    startDate: null,
    endDate: null,
    name: countryCode,
    lat,
    lon: 120,
    countryCode,
    planned,
  });

  it('counts only departed trips as visited and lists planned-only countries separately', () => {
    const destinations = [point('JP', false, 35), point('JP', true, 34), point('KR', true, 37)];
    const heat = [{ lat: 1, lon: 103, weight: 1, countryCode: 'SG', planned: true }];

    const stats = computeMapStats(3, destinations, heat);
    expect(stats.countries).toBe(1);
    expect(stats.cities).toBe(1);
    expect(stats.plannedCountries).toBe(2);
    expect([...visitedCountrySet(destinations, heat)]).toEqual(['JP']);
    expect([...plannedCountrySet(destinations, heat)].sort()).toEqual(['KR', 'SG']);
  });

  it('keeps the public map (no planned flag) counting everything as visited', () => {
    const stats = computeMapStats(1, [], [{ lat: 35, lon: 139, weight: 1, countryCode: 'JP' }]);
    expect(stats.countries).toBe(1);
    expect(stats.plannedCountries).toBe(0);
  });
});

describe('TripMapView planned footprint and flight entry', () => {
  it('uses the offline banner for cached trips and places and flags a missing layer once', () => {
    const connection = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const page = () => (
      <>
        <OfflineBanner />
        <MapPage />
      </>
    );
    try {
      const view = render(page());
      expect(screen.getByTestId('map-canvas')).toBeVisible();
      expect(screen.getByRole('status')).toHaveTextContent('banner');
      expect(screen.queryByText('queryOfflineCached')).toBeNull();

      state.failPlaces = true;
      view.rerender(page());
      expect(screen.getByText('banner')).toBeVisible();
      expect(screen.getByText('queryOfflineMissing')).toBeVisible();
      expect(screen.queryByText('queryOfflineCached')).toBeNull();
      expect(screen.queryByTestId('map-canvas')).toBeNull();
    } finally {
      connection.mockRestore();
    }
  });

  const trips = [
    {
      id: 'trip-1',
      hash_code: 'samplejp',
      name: 'Tokyo',
      start_date: '2099-01-01',
      end_date: '2099-01-05',
      destination_location: resolveLocation({
        name: 'Tokyo',
        display_name: 'Tokyo',
        lat: 35.68,
        lon: 139.69,
        country_code: 'JP',
      }),
    },
  ] as unknown as TripWithMembers[];

  it('does not count a trip that has not started, and marks its country as planned', async () => {
    const user = userEvent.setup();
    render(<TripMapView trips={trips} loading={false} error="" />);

    expect(screen.getByRole('button', { name: 'planned' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('東京')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'layers' }));
    await user.click(screen.getByRole('menuitem', { name: 'modeCountries' }));
    expect(screen.getByText('statPlannedCountries')).toBeInTheDocument();
    expect(screen.getByText('countryPlanned')).toBeInTheDocument();
    await user.click(screen.getByText('countryPlanned'));
    expect(screen.getByRole('button', { name: 'planned' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('link', { name: /Tokyo/ })).toHaveAttribute('href', '/trips/samplejp');
  });

  it('removes a previously visible layer when its refresh is denied', () => {
    const page = () => <TripMapView trips={trips} loading={false} error="" />;
    const view = render(page());
    expect(screen.getByTestId('map-canvas')).toBeVisible();
    state.denied = true;
    view.rerender(page());
    expect(screen.queryByTestId('map-canvas')).toBeNull();
    expect(screen.queryByText('東京')).toBeNull();
    expect(screen.getByText('queryLoadFailed')).toBeVisible();
  });

  it('drops cached places with trips missing from a newer membership list', () => {
    const rows = trips.map((trip) => ({ ...trip, name: 'Holiday', destination_location: null }));
    const page = () => <TripMapView trips={rows} loading={false} error="" />;
    const view = render(page());
    expect(screen.getByText('東京')).toBeVisible();
    state.tripIds = ['trip-1', 'removed'];
    view.rerender(page());
    expect(screen.queryByText('東京')).toBeNull();
    expect(screen.getByTestId('map-canvas')).toBeVisible();
  });

  it('closes open photos and clears their thumbnails when membership disappears', async () => {
    const user = userEvent.setup();
    state.withPhoto = true;
    const page = (rows: TripWithMembers[]) => <TripMapView trips={rows} loading={false} error="" />;
    const view = render(page(trips));
    await user.click(screen.getByRole('button', { name: 'layers' }));
    await user.click(screen.getByRole('menuitem', { name: 'modePhotos' }));
    await user.click(screen.getByRole('button', { name: /Private album/ }));
    expect(screen.getByRole('dialog')).toHaveTextContent('Private album');
    expect(view.container.querySelector('img[src="/private.jpg"]')).toBeInTheDocument();
    view.rerender(page([]));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(view.container.querySelector('img[src="/private.jpg"]')).toBeNull();
    expect(screen.getByText('photoEmpty')).toBeVisible();
    view.rerender(page(trips));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('excludes future itinerary days from density and ranking', async () => {
    const user = userEvent.setup();
    render(<TripMapView trips={trips} loading={false} error="" />);
    await user.click(screen.getByRole('button', { name: 'layers' }));
    await user.click(screen.getByRole('menuitem', { name: /cityHeat.*modeHeat/ }));
    expect(screen.getByText('heatEmpty')).toBeInTheDocument();
    expect(screen.queryByText('東京')).not.toBeInTheDocument();
    expect(screen.queryByText('heatRule')).not.toBeInTheDocument();
  });

  it('keeps the controls usable after a failed photo read and retries only that layer', async () => {
    const user = userEvent.setup();
    state.failPhotos = true;
    render(<TripMapView trips={trips} loading={false} error="" />);
    await user.click(screen.getByRole('button', { name: 'layers' }));
    await user.click(screen.getByRole('menuitem', { name: 'modePhotos' }));
    expect(screen.getByText('queryLoadFailed')).toBeInTheDocument();
    expect(screen.queryByTestId('map-canvas')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'retry' }));
    expect(state.retryPhotos).toHaveBeenCalledOnce();
    await user.click(screen.getByRole('button', { name: 'planned' }));
    expect(screen.getByText('東京')).toBeInTheDocument();
    expect(screen.queryByText('queryLoadFailed')).not.toBeInTheDocument();
  });

  it('can still open flights if itinerary positions are unavailable', async () => {
    const user = userEvent.setup();
    state.failPlaces = true;
    render(<TripMapView trips={trips} loading={false} error="" />);
    expect(screen.getByText('queryLoadFailed')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'layers' }));
    await user.click(screen.getByRole('menuitem', { name: 'modeFlights' }));
    expect(screen.getByRole('button', { name: 'flights.addFlight' })).toBeEnabled();
    expect(screen.queryByText('queryLoadFailed')).not.toBeInTheDocument();
  });

  it('opens the flight form straight from the empty flight list', async () => {
    const user = userEvent.setup();
    render(<TripMapView trips={trips} loading={false} error="" />);

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'layers' }));
    await user.click(screen.getByRole('menuitem', { name: 'modeFlights' }));
    await user.click(screen.getByRole('button', { name: 'flights.addFlight' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('flight-form');
  });
});
