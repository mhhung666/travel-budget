import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import type { ReactNode } from 'react';
import type { DivIcon } from 'leaflet';
import { PlaceMarkers } from '@/components/map/AtlasLayers';
import TripMapCanvas from '@/components/map/TripMapCanvas';
import { basemapFor, TILE_ERROR_THRESHOLD, TRANSPARENT_TILE } from '@/components/map/basemaps';

/** 每個 TileLayer 的 props；tileerror 用來模擬圖磚載入失敗。 */
interface TileProps {
  url: string;
  crossOrigin?: string;
  zIndex?: number;
  eventHandlers?: {
    tileerror?: () => void;
    load?: (event: { target: { getContainer: () => HTMLElement } }) => void;
  };
}

const tiles: TileProps[] = [];
const icons: DivIcon[] = [];
let zoom = 2;
let maxZoom = 8;
const center = { lat: 30.67, lng: 104.07 };
const setView = vi.fn((_center, z: number) => {
  zoom = z;
});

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
    getCenter: () => center,
    getZoom: () => zoom,
    getMaxZoom: () => maxZoom,
    setMaxZoom: (z: number) => {
      maxZoom = z;
    },
    setZoom: (z: number) => {
      zoom = z;
    },
    setView,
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
  zoom = 2;
  maxZoom = 8;
  setView.mockClear();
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

it.each(['footprints', 'planned', 'heat'] as const)(
  'keeps %s local until a member opts in and restores the same center',
  (mode) => {
    const select = vi.fn();
    const { rerender, getByTestId } = render(<TripMapCanvas mode={mode} onSelectPlaces={select} />);
    expect(maxZoom).toBe(8);
    expect(renderedTiles()).toHaveLength(0);
    zoom = maxZoom;
    rerender(<TripMapCanvas mode={mode} onSelectPlaces={select} detailed />);
    expect(renderedTiles().map((layer) => layer.url)).toEqual([
      basemapFor(false).base,
      basemapFor(false).reference,
    ]);
    expect(zoom).toBe(12);
    expect(maxZoom).toBe(16);
    zoom = 15;
    rerender(<TripMapCanvas mode={mode} onSelectPlaces={select} />);
    expect(getByTestId('land')).toBeInTheDocument();
    expect(setView).toHaveBeenCalledWith(center, 8, { animate: false });
    expect(maxZoom).toBe(8);
    expect(select).not.toHaveBeenCalled();
  }
);

it('never requests street tiles for public, country or flight maps', () => {
  const { rerender } = render(<TripMapCanvas detailed />);
  rerender(<TripMapCanvas mode="countries" onSelectPlaces={vi.fn()} detailed />);
  rerender(<TripMapCanvas mode="flights" detailed />);
  expect(renderedTiles()).toHaveLength(0);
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

it('only switches early if the complete visible layer is blank, ignoring late events from the old layer', () => {
  const onFail = vi.fn();
  render(<TripMapCanvas mode="photos" detailed onDetailUnavailable={onFail} />);
  const first = renderedTiles()[0];
  const container = document.createElement('div');
  const layer = { target: { getContainer: () => container } };
  const image = new Image();
  image.src = TRANSPARENT_TILE;
  container.append(image);
  const visible = new Image();
  visible.src = 'fixture.png';
  container.append(visible);
  act(() => first.eventHandlers?.load?.(layer));
  expect(renderedTiles()).toHaveLength(0);
  visible.src = TRANSPARENT_TILE;
  act(() => first.eventHandlers?.load?.(layer));
  const fallback = renderedTiles()[0];
  expect(fallback.url).toBe(basemapFor(false, true).base);
  act(() => first.eventHandlers?.load?.(layer));
  expect(onFail).not.toHaveBeenCalled();
  act(() => fallback.eventHandlers?.load?.(layer));
  expect(onFail).toHaveBeenCalledOnce();
});
