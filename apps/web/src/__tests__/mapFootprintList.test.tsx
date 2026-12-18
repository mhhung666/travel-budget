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
      selectedKeys={[places[0].key]}
      onSelect={select}
      names={null}
      planned={false}
      onFlights={vi.fn()}
    />
  );
  expect(screen.getByText('revisited')).toBeInTheDocument();
  expect(screen.getAllByRole('link').map((e) => e.getAttribute('href'))).toEqual([
    '/trips/secondaa',
    '/trips/firstaaa',
  ]);
  await user.click(screen.getByRole('button', { name: 'clearPlace' }));
  expect(select).toHaveBeenCalledWith([]);
});
it('provides a path back to trips without a destination', () => {
  render(
    <FootprintList
      places={places}
      trips={trips}
      selectedKeys={[]}
      onSelect={vi.fn()}
      names={null}
      planned={false}
      onFlights={vi.fn()}
    />
  );
  expect(screen.getByText('noCoordinates')).toBeInTheDocument();
  expect(screen.getByText('No location').closest('a')).toHaveAttribute('href', '/trips/newagain');
});
