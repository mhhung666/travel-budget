import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import type { ReactNode } from 'react';
import type { DivIcon } from 'leaflet';
import { PlaceMarkers } from '@/components/map/AtlasLayers';
import TripMapCanvas from '@/components/map/TripMapCanvas';
import { basemapFor, TILE_ERROR_THRESHOLD } from '@/components/map/basemaps';

/** 每個 TileLayer 的 props；tileerror 用來模擬圖磚載入失敗。 */
interface TileProps {
  url: string;
  crossOrigin?: string;
  zIndex?: number;
  eventHandlers?: { tileerror?: () => void };
}

const tiles: TileProps[] = [];
const icons: DivIcon[] = [];

vi.mock('react-leaflet', () => ({
  MapContainer: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  TileLayer: (props: TileProps) => {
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
    setView: () => {},
    fitBounds: () => {},
  }),
}));
vi.mock('react-leaflet-cluster', () => ({ default: () => null }));
vi.mock('@/components/map/HeatLayer', () => ({ default: () => null }));
vi.mock('@/components/map/CountriesLayer', () => ({ default: () => null }));
vi.mock('next-themes', () => ({ useTheme: () => ({ resolvedTheme: 'light' }) }));

beforeEach(() => {
  icons.length = 0;
  tiles.length = 0;
});
afterEach(cleanup);

/** 取出最近一次 render 推進來的圖磚層，並清空等下一輪。 */
function renderedTiles(): TileProps[] {
  const batch = [...tiles];
  tiles.length = 0;
  return batch;
}

/** 連續讓某一層的圖磚失敗到會換來源的次數，回傳最後看到的圖層。 */
function failTiles(pick: (layers: TileProps[]) => TileProps): TileProps[] {
  let layers = renderedTiles();
  for (let i = 0; i < TILE_ERROR_THRESHOLD; i++) {
    act(() => pick(layers).eventHandlers?.tileerror?.());
    const next = renderedTiles();
    if (next.length > 0) layers = next;
  }
  return layers;
}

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

it('uses only local contours until street detail is requested', () => {
  const { getByTestId, rerender } = render(<TripMapCanvas mode="flights" />);
  expect(getByTestId('land')).toBeInTheDocument();
  rerender(<TripMapCanvas mode="photos" />);
  expect(getByTestId('land')).toBeInTheDocument();
  expect(tiles).toHaveLength(0);
});

it('loads tiles with CORS so the service worker can cache them offline', () => {
  render(<TripMapCanvas mode="photos" detailed />);
  const layers = renderedTiles();
  expect(layers).toHaveLength(2);
  // opaque 回應存不進 CacheFirst，離線就沒有底圖。
  for (const layer of layers) expect(layer.crossOrigin).toBe('anonymous');
});

it('switches to the fallback source when the label layer keeps failing', () => {
  render(<TripMapCanvas mode="photos" detailed />);
  const layers = failTiles((tileLayers) => tileLayers[1]);

  expect(layers[0].url).toBe(basemapFor(false, true).base);
  // 備援只有一層，地名就在底圖上。
  expect(layers).toHaveLength(1);
});

it('switches to the fallback source when the base layer keeps failing', () => {
  render(<TripMapCanvas mode="photos" detailed />);
  const layers = failTiles((tileLayers) => tileLayers[0]);

  expect(layers[0].url).toBe(basemapFor(false, true).base);
});

it('drops back to local contours when both street sources fail', () => {
  const onDetailUnavailable = vi.fn();
  const { getByTestId } = render(
    <TripMapCanvas mode="photos" detailed onDetailUnavailable={onDetailUnavailable} />
  );
  let layers = failTiles((tileLayers) => tileLayers[0]);
  for (let i = 0; i < TILE_ERROR_THRESHOLD; i++) {
    act(() => layers[0].eventHandlers?.tileerror?.());
    layers = renderedTiles();
  }
  expect(layers).toHaveLength(0);
  expect(getByTestId('land')).toBeInTheDocument();
  expect(onDetailUnavailable).toHaveBeenCalledOnce();
});

it('keeps the primary source while failures stay occasional', () => {
  render(<TripMapCanvas mode="photos" detailed />);
  let layers = renderedTiles();
  for (let i = 0; i < TILE_ERROR_THRESHOLD - 1; i++) {
    act(() => layers[0].eventHandlers?.tileerror?.());
    const next = renderedTiles();
    if (next.length > 0) layers = next;
  }

  expect(layers[0].url).toBe(basemapFor(false).base);
  expect(layers).toHaveLength(2);
});
