import { afterEach, it, expect, vi } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import FootprintList from '@/components/map/FootprintList';
import type { TripWithMembers } from '@/types';
import { groupMapPlaces } from '@travel-budget/companion';
afterEach(cleanup);
const trips = [
  { id: 't1', hash_code: 'firstaaa', name: 'First', start_date: '2023-07-07' },
  { id: 't2', hash_code: 'secondaa', name: 'Again', start_date: '2025-04-11' },
  { id: 't3', hash_code: 'newagain', name: 'No location' },
] as TripWithMembers[];
const p = { name: 'Tainan', lat: 22.99, lon: 120.21, tripIds: ['t1'] };
const places = groupMapPlaces([p, { ...p, tripIds: ['t1', 't2'] }]);
it('shows distinct visits newest first and routes with member trip codes', async () => {
  const user = userEvent.setup(),
    select = vi.fn();
  render(
    <FootprintList
      places={places}
      trips={trips}
      totalTrips={trips.length}
      selectedKeys={[places[0].key]}
      onSelect={select}
      names={null}
      planned={false}
      onFlights={vi.fn()}
    />
  );
  expect(screen.getByText('revisited')).toBeInTheDocument();
  expect(screen.queryByText('tripScope')).toBeNull();
  expect(screen.getAllByRole('link').map((e) => e.getAttribute('href'))).toEqual([
    '/trips/secondaa',
    '/trips/firstaaa',
  ]);
  await user.click(screen.getByRole('button', { name: 'clearPlace' }));
  expect(select).toHaveBeenCalledWith([]);
});
it('shows the place once for a city-state and uses the only known date', () => {
  const city = groupMapPlaces([
    { ...p, lat: 1.29, lon: 103.85, name: 'Singapore', countryCode: 'SG' },
  ]);
  const props = {
    places: city,
    trips: [{ ...trips[0], start_date: null, end_date: '2025-09-10' }],
    totalTrips: 1,
    onSelect: vi.fn(),
    names: new Intl.DisplayNames('en', { type: 'region' }),
    planned: false,
    onFlights: vi.fn(),
  };
  const { rerender } = render(<FootprintList {...props} selectedKeys={[]} />);
  expect(screen.getAllByText('Singapore')).toHaveLength(1);
  rerender(<FootprintList {...props} selectedKeys={[city[0].key]} />);
  expect(screen.getAllByText('Singapore')).toHaveLength(1);
  expect(screen.getByText('2025-09-10')).toBeInTheDocument();
});
it('provides a path back to trips without a destination', () => {
  render(
    <FootprintList
      places={places}
      trips={trips}
      totalTrips={trips.length}
      selectedKeys={[]}
      onSelect={vi.fn()}
      names={null}
      planned={false}
      onFlights={vi.fn()}
    />
  );
  expect(screen.getByText('tripScope')).toBeInTheDocument();
  expect(screen.getByText('noCoordinates')).toBeInTheDocument();
  expect(screen.getByText('No location').closest('a')).toHaveAttribute('href', '/trips/newagain');
});
