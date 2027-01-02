import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import type { ReactNode } from 'react';
import type { DivIcon } from 'leaflet';
import { PlaceMarkers } from '@/components/map/AtlasLayers';
import TripMapCanvas from '@/components/map/TripMapCanvas';
import { ATLAS_MAX_ZOOM } from '@/components/map/atlasBoxes';
const tiles: unknown[] = [];
const icons: DivIcon[] = [];
vi.mock('react-leaflet', () => ({
  MapContainer: ({ children, maxZoom }: { children?: ReactNode; maxZoom: number }) => (
    <div data-testid="map" data-zoom={maxZoom}>
      {children}
    </div>
  ),
  TileLayer: (props: unknown) => {
    tiles.push(props);
    return null;
  },
  Marker: ({ icon }: { icon: DivIcon }) => {
    icons.push(icon);
    return null;
  },
  GeoJSON: () => <div data-testid="land" />,
  Polyline: () => null,
  Tooltip: () => null,
  useMap: () => ({
    on: () => {},
    off: () => {},
    whenReady: () => {},
    getSize: () => ({ x: 360, y: 300 }),
    latLngToContainerPoint: () => ({ x: 180, y: 150 }),
    invalidateSize: () => {},
    getContainer: () => document.createElement('div'),
    getZoom: () => 2,
    getMaxZoom: () => ATLAS_MAX_ZOOM,
    fitBounds: () => {},
  }),
}));
vi.mock('react-leaflet-cluster', () => ({ default: () => null }));
vi.mock('@/components/map/HeatLayer', () => ({ default: () => null }));
vi.mock('@/components/map/CountriesLayer', () => ({ default: () => null }));
vi.mock('@/components/map/ReferenceLayer', () => ({ default: () => null }));
vi.mock('next-themes', () => ({ useTheme: () => ({ resolvedTheme: 'light' }) }));

beforeEach(() => {
  icons.length = 0;
  tiles.length = 0;
});
afterEach(cleanup);

it('keeps the pin and its label as stable click targets when a pointer highlights a place', () => {
  const places = [
    {
      key: 'hk',
      lat: 22.32,
      lon: 114.17,
      countryCode: 'HK',
      planned: false,
      tripIds: ['a'],
      name: '香港',
    },
  ];
  const { rerender } = render(<PlaceMarkers places={places} />);
  const icon = icons.at(-1)!;
  const pin = icon.createIcon();
  const dot = pin.querySelector('.atlas-dot');
  const label = pin.querySelector('.atlas-label');
  expect(label).toHaveTextContent('香港');
  rerender(<PlaceMarkers places={places} hovered="hk" />);
  expect(icons.at(-1)).toBe(icon);
  expect(pin.querySelector('.atlas-dot')).toBe(dot);
  expect(dot).toHaveClass('is-selected');
  expect(pin.querySelector('.atlas-label')).toBe(label);
  rerender(<PlaceMarkers places={places} />);
  expect(dot).not.toHaveClass('is-selected');
});

it.each(['footprints', 'planned', 'heat', 'flights', 'photos'] as const)(
  'keeps %s on local geography with the same reading scale',
  (mode) => {
    const { getByTestId } = render(<TripMapCanvas mode={mode} onSelectPlaces={vi.fn()} />);
    expect(getByTestId('land')).toBeInTheDocument();
    expect(getByTestId('map')).toHaveAttribute('data-zoom', mode === 'photos' ? '7' : '7.5');
    expect(tiles).toHaveLength(0);
  }
);
