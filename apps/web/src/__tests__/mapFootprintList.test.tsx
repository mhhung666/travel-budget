import { afterEach, it, expect, vi } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import FootprintList, { defaultFilters } from '@/components/map/FootprintList';
import { footprints } from '@/lib/places/footprints';
import { resolveLocation } from '@/lib/places/resolve';
import type { TripWithMembers } from '@/types';
afterEach(cleanup);
const tainan = resolveLocation({
  name: 'Tainan',
  display_name: 'Tainan',
  lat: 22.99,
  lon: 120.21,
  country_code: 'TW',
});
const trips = [
  {
    id: 't1',
    hash_code: 'firstaaa',
    name: 'First',
    start_date: '2023-07-07',
    destination_location: tainan,
  },
  {
    id: 't2',
    hash_code: 'secondaa',
    name: 'Again',
    start_date: '2025-04-11',
    destination_location: tainan,
  },
  { id: 't3', hash_code: 'newagain', name: 'No location', start_date: '2024-05-06' },
] as TripWithMembers[];
function setup(allTrips = trips) {
  const names = new Intl.DisplayNames('en', { type: 'region', style: 'short' });
  const { past, records, tripGroups } = footprints(allTrips, [], {
    today: '2026-01-01',
    locale: 'en',
    countries: names,
    ...defaultFilters,
  });
  return {
    scope: past,
    tripGroups,
    records,
    planned: false,
    heat: false,
    names,
    onFlights: vi.fn(),
    onSelect: vi.fn(),
    onHover: vi.fn(),
    year: null,
    filters: defaultFilters,
    filtersOpen: false,
    onFiltersOpenChange: vi.fn(),
    onFilters: vi.fn(),
  };
}
it('shows distinct visits newest first and routes with member trip codes', async () => {
  const user = userEvent.setup(),
    props = setup(trips.slice(0, 2));
  render(<FootprintList {...props} selectedKeys={[props.scope.places[0].key]} />);
  expect(screen.getByText('revisited')).toBeVisible();
  expect(screen.getAllByRole('link').map((e) => e.getAttribute('href'))).toEqual([
    '/trips/secondaa',
    '/trips/firstaaa',
  ]);
  await user.click(screen.getByRole('button', { name: 'clearPlace' }));
  expect(props.onSelect).toHaveBeenCalledWith([]);
});
it('shows the place once for a city-state and uses the only known date', () => {
  const props = setup([
    {
      ...trips[0],
      start_date: null,
      end_date: '2025-09-10',
      destination_location: resolveLocation({
        name: 'Singapore',
        display_name: 'Singapore',
        lat: 1.29,
        lon: 103.85,
        country_code: 'SG',
        picker: { osm: 'relation:1', kind: 'city' },
      }),
    },
  ]);
  const { rerender } = render(<FootprintList {...props} selectedKeys={[]} />);
  expect(screen.getAllByText('Singapore')).toHaveLength(1);
  rerender(<FootprintList {...props} selectedKeys={[props.scope.places[0].key]} />);
  expect(screen.getAllByText('Singapore')).toHaveLength(1);
  expect(screen.getByText('2025-09-10')).toBeVisible();
});
it('keeps stays in the visible sheet when the selected button is at the bottom', () => {
  const props = setup();
  const view = (selectedKeys: string[]) => (
    <div id="map-list">
      <FootprintList {...props} selectedKeys={selectedKeys} />
    </div>
  );
  const { container, rerender } = render(view([]));
  const panel = container.querySelector<HTMLElement>('#map-list')!;
  const card = panel.querySelector<HTMLElement>('[data-place]')!.parentElement!;
  panel.getBoundingClientRect = () => new DOMRect(0, 400, 360, 270);
  card.getBoundingClientRect = () => new DOMRect(0, 610, 320, 190);
  rerender(view([props.scope.places[0].key]));
  expect(panel.scrollTop).toBe(138);
  panel.scrollTop = 0;
  rerender(view([props.scope.places[0].key]));
  expect(panel.scrollTop).toBe(138);
  rerender(view([]));
  card.getBoundingClientRect = () => new DOMRect(0, 455, 320, 500);
  rerender(view([props.scope.places[0].key]));
  expect(panel.scrollTop).toBe(185);
});

it('shows the airport label once across the expanded row and preserves both visits', () => {
  const allTrips = ['成都双流机场', 'Chengdu Shuangliu International Airport'].map((name, i) => ({
    ...trips[i],
    destination_location: resolveLocation({
      name,
      display_name: name,
      lat: 30.58,
      lon: 103.95 + i * 0.01,
      country_code: 'CN',
    }),
  }));
  const props = setup(allTrips);
  const filters = { ...defaultFilters, filter: 'airports' as const };
  const { past, records } = footprints(allTrips, [], {
    today: '2026-01-01',
    locale: 'zh',
    countries: props.names,
    ...filters,
  });
  render(
    <FootprintList
      {...props}
      scope={past}
      records={records}
      filters={filters}
      selectedKeys={['past/iata:CTU']}
    />
  );
  expect(screen.getAllByText('成都雙流國際機場')).toHaveLength(1);
  expect(screen.getAllByRole('link')).toHaveLength(2);
  expect(screen.getAllByText('mainDestination')).toHaveLength(2);
});

it('focuses the whole province, lets it fold, and opens it again for a marker', async () => {
  const user = userEvent.setup();
  const props = setup(
    (
      [
        ['松本市', 36.24, 137.97],
        ['白馬村', 36.69, 137.86],
      ] as const
    ).map(([name, lat, lon], i) => ({
      ...trips[i],
      destination_location: resolveLocation({
        name,
        display_name: name,
        lat,
        lon,
        country_code: 'JP',
      }),
    }))
  );
  const keys = props.scope.places.map((p) => p.key);
  expect(keys).toHaveLength(2);
  const view = (selectedKeys: string[]) => <FootprintList {...props} selectedKeys={selectedKeys} />;
  const { container, rerender } = render(view([]));
  const province = () => container.querySelector<HTMLButtonElement>('[data-group="admin:JP-20"]')!;
  expect(province()).toHaveAttribute('aria-expanded', 'false');
  await user.click(province());
  expect(props.onSelect).toHaveBeenCalledWith(keys);
  rerender(view(keys));
  expect(container.querySelectorAll('[data-active="true"]')).toHaveLength(2);
  await user.click(province());
  expect(props.onSelect).toHaveBeenLastCalledWith([]);
  rerender(view([]));
  expect(province()).toHaveAttribute('aria-expanded', 'false');
  await user.click(screen.getByText('hideAllGroups'));
  expect(province()).toBeNull();
  await user.click(screen.getByText('showAllGroups'));
  expect(province()).toHaveAttribute('aria-expanded', 'true');
  expect(container.querySelectorAll('[data-place]')).toHaveLength(2);
  await user.click(screen.getByText('hideAllGroups'));
  rerender(view([keys[0]]));
  expect(province()).toHaveAttribute('aria-expanded', 'true');
  expect(container.querySelector('[data-active="true"]')).toHaveAttribute('data-place', keys[0]);
  await user.click(province());
  expect(props.onSelect).toHaveBeenLastCalledWith(keys);
});

it('provides a path back to unlocated trips', async () => {
  const user = userEvent.setup();
  render(<FootprintList {...setup()} selectedKeys={[]} />);
  await user.click(screen.getByText('countRules'));
  expect(screen.getByText('tripScope')).toBeVisible();
  await user.click(screen.getByText('noCoordinates'));
  expect(screen.getByText('No location').closest('a')).toHaveAttribute('href', '/trips/newagain');
});
