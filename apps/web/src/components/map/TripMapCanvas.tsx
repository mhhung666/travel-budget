'use client';

import { LocateFixed } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { TripLeg } from '@/lib/places/footprints';
import type { CanonicalPlace } from '@/types/common/location';
import {
  useRef,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useState,
  useMemo,
  Suspense,
  lazy,
} from 'react';
import { MapContainer, TileLayer, Marker, Polyline, Tooltip, useMap } from 'react-leaflet';
import MarkerClusterGroup from 'react-leaflet-cluster';
import {
  DomEvent,
  LatLngBounds,
  type Map as LeafletMap,
  divIcon,
  type GridLayer,
  type LeafletEventHandlerFnMap,
  type Marker as LeafletMarker,
  type LeafletMouseEvent,
} from 'leaflet';
import { useTheme } from 'next-themes';
import 'leaflet/dist/leaflet.css';
import type { TripDestinationPoint, HeatPoint, FlightSegment } from './types';

import { mergePhotoPins, type PhotoPin } from './photos';
import { countryCodeToFlag } from './country';
import { flightPaths } from './arc';
import HeatLayer from './HeatLayer';
import {
  ATLAS_MAX_ZOOM,
  STREET_MAX_ZOOM,
  basemapFor,
  TILE_ERROR_THRESHOLD,
  TRANSPARENT_TILE,
} from './basemaps';
import { LandLayer, PlaceMarkers } from './AtlasLayers';
import { groupMapPlaces, type MapPlace } from '@travel-budget/companion';
import './atlas.css';
const CountriesLayer = lazy(() => import('./CountriesLayer'));

export type MapMode = 'footprints' | 'planned' | 'flights' | 'heat' | 'countries' | 'photos';

interface TripMapCanvasProps {
  mode?: MapMode;
  places?: MapPlace[];
  singleTrip?: boolean;
  itineraryLegs?: TripLeg[];
  localities?: CanonicalPlace[];
  hoveredPlace?: string;
  onHoverPlace?: (key?: string) => void;
  selectedKeys?: string[];
  onSelectPlaces?: (keys: string[]) => void;
  detailed?: boolean;
  onDetailUnavailable?: () => void;
  /** 旅行主要目的地；國家模式顯示點位，不畫交通線。 */
  destinations?: TripDestinationPoint[];
  /** 飛行航段（mode === 'flights' 時使用；登入限定、不進公開分享）。 */
  flightSegments?: FlightSegment[];
  /** 目前由地圖或左側清單選取的航線。 */
  selectedFlightKey?: string | null;
  /** 點擊航線時同步選取狀態。 */
  onFlightSelect?: (key: string | null) => void;
  /** 熱點資料（mode === 'heat' 時使用）。 */
  heatPoints?: HeatPoint[];
  /** 已造訪國家 alpha-2 集合（mode === 'countries' 時上色用）。 */
  visitedCountries?: Set<string>;
  /** 只出現在計畫中旅程的國碼（mode === 'countries' 時淡色標示）。 */
  plannedCountries?: Set<string>;
  /** 計畫中國家的 tooltip 後綴（已翻譯）。 */
  plannedCountryLabel?: string;
  /** 相片釘點（mode === 'photos' 時使用）。 */
  photoPins?: PhotoPin[];
  /** 點擊相片釘點（開啟該點的相片 gallery）。 */
  onPhotoPinSelect?: (pin: PhotoPin) => void;
}

/**
 * 主題感應底圖（來源與理由見 ./basemaps）。
 * 圖磚連續載入失敗就換備援來源，別讓使用者對著空白或破圖的地圖。
 */
function BasemapLayers({ isDark, onFail }: { isDark: boolean; onFail?: () => void }) {
  const [tileErrors, setTileErrors] = useState(0);
  const fallback = tileErrors >= TILE_ERROR_THRESHOLD;
  const source = basemapFor(isDark, fallback);
  const theme = isDark ? 'dark' : 'light';
  // A burst of errors from a discarded source must not count against its successor.
  const limit = TILE_ERROR_THRESHOLD * (fallback ? 2 : 1);
  const eventHandlers: LeafletEventHandlerFnMap = {
    tileerror: () => setTileErrors((n) => (n < limit ? n + 1 : n)),
    load: ({ target }) => {
      // A phone may need only four tiles. Once the entire layer has settled,
      // don't leave an all-placeholder viewport below the error threshold.
      const layer: GridLayer = target;
      const tiles = layer.getContainer()?.querySelectorAll('img');
      if (tiles?.length && Array.from(tiles).every((image) => image.src === TRANSPARENT_TILE)) {
        setTileErrors((n) => Math.max(n, limit));
      }
    },
  };
  const unavailable = tileErrors >= 2 * TILE_ERROR_THRESHOLD;
  useEffect(() => {
    if (unavailable) onFail?.();
  }, [unavailable, onFail]);
  if (unavailable) return <LandLayer />;
  return (
    <>
      <TileLayer
        key={`base-${theme}-${fallback}`}
        url={source.base}
        attribution={source.attribution}
        errorTileUrl={TRANSPARENT_TILE}
        className={source.invert ? 'map-tiles-inverted' : undefined}
        // 圖磚走 CORS 取得，回應才不是 opaque，SW 的 CacheFirst 才存得起來（離線可用）。
        crossOrigin="anonymous"
        eventHandlers={eventHandlers}
      />
      {source.reference && (
        <TileLayer
          key={`reference-${theme}-${fallback}`}
          url={source.reference}
          errorTileUrl={TRANSPARENT_TILE}
          crossOrigin="anonymous"
          zIndex={2}
          eventHandlers={eventHandlers}
        />
      )}
    </>
  );
}

// Never give Leaflet a zero or negative drawing area during a sheet resize.
function padding(map: LeafletMap, member: boolean): [number, number] {
  const { x, y } = map.getSize();
  return [Math.min(member && x <= 440 ? 76 : 38, x / 4), Math.min(52, y / 3)];
}

// Only make an exception to the atlas ceiling when focusing a pin can
// actually separate it from a neighbour (e.g. a nearby review marker).
function separationZoom(
  map: LeafletMap,
  places: MapPlace[],
  key: string | undefined,
  limit: number
) {
  const target = key && places.find((p) => p.key === key);
  let zoom = 7;
  if (!target) return zoom;
  const origin = map.project([target.lat, target.lon], 7);
  for (const point of places) {
    if (point.key === key) continue;
    const other = map.project([point.lat, point.lon], 7);
    const gap = Math.max(Math.abs(origin.x - other.x), Math.abs(origin.y - other.y));
    if (gap <= 0 || gap >= 48) continue;
    const needed = 7 + Math.ceil(Math.log2(48 / gap));
    if (needed <= limit) zoom = Math.max(zoom, needed);
  }
  return zoom;
}

function focusPlaces(map: LeafletMap, places: MapPlace[], keys: string[], focusZoom: number) {
  const targets = places.filter((p) => keys.includes(p.key));
  if (!targets.length) return;
  map.invalidateSize({ animate: false });
  const options = {
    duration: 0.48,
    animate: !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches,
  };
  if (targets.length > 1) {
    map.flyToBounds(
      targets.map((p) => [p.lat, p.lon] as [number, number]),
      { ...options, padding: padding(map, true), maxZoom: Math.min(10, map.getMaxZoom()) }
    );
    return;
  }
  const { lat, lon } = targets[0];
  const zoom = Math.max(map.getZoom(), focusZoom);
  map.flyTo([lat, lon], Math.min(map.getMaxZoom(), zoom), options);
}

/** Initial framing, explicit reset and marker focus share one viewport. */
function FitBounds({
  coords,
  maxZoom,
  clear,
  singleTrip,
  places,
  selectedKeys,
}: {
  singleTrip: boolean;
  maxZoom: number;
  coords: [number, number][];
  places: MapPlace[];
  selectedKeys?: string[];
  clear?: (keys: string[]) => void;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const t = useTranslations('map');
  const framed = useRef(false);
  const enabled = !!clear;
  useEffect(() => {
    if (button.current) DomEvent.disableClickPropagation(button.current);
  }, [enabled]);
  const map = useMap();
  const focusZoom = separationZoom(
    map,
    places,
    selectedKeys?.[0],
    maxZoom === ATLAS_MAX_ZOOM ? 11 : maxZoom
  );
  const ceiling = Math.max(maxZoom, focusZoom);
  // MapContainer options only apply on mount. Keep the current center and
  // selection when switching maps, including when street tiles fail.
  useLayoutEffect(() => {
    const previous = map.getMaxZoom();
    if (previous === ceiling) return;
    const zoom = map.getZoom();
    if (ceiling < previous) {
      // Cancel a flyTo that could otherwise finish above the new ceiling.
      map.setView(map.getCenter(), Math.min(zoom, ceiling), { animate: false });
    }
    map.setMaxZoom(ceiling);
    // After focusing a city, open its streets directly. Keep a wider
    // overview at its existing scale until the user chooses where to zoom.
    if (ceiling === STREET_MAX_ZOOM && zoom >= 7) {
      map.setZoom(12, { animate: false });
    }
  }, [map, ceiling]);
  // 以座標字串為依賴，避免每次 render 都重框。
  const key = coords
    .map((c) => c.join(','))
    .sort()
    .join('|');
  function fit() {
    map.invalidateSize({ pan: false });
    const size = map.getSize();
    if (size.x && size.y) {
      // fitBounds with animate:false cancels the in-flight flyTo itself.
      // stop() would first schedule a zoom to the rounded intermediate scale.
      if (!coords.length)
        map.fitBounds(
          new LatLngBounds([
            [-55, -172],
            [75, 176],
          ]),
          { animate: false, maxZoom: 2 }
        );
      else
        map.fitBounds(new LatLngBounds(coords), {
          padding: padding(map, enabled),
          maxZoom: Math.min(singleTrip ? 10 : 6, maxZoom),
          animate: false,
        });
    }
    framed.current = true;
  }
  const reset = useEffectEvent(fit);
  useEffect(() => {
    map.attributionControl?.setPrefix(false);
    reset();
    const moved = () => {
      framed.current = false;
    };
    map.on('movestart', moved);
    const observer =
      typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver(() => {
            // Preserve manual pans, but keep an overview fitted when the
            // list reopens or an initially hidden container gets its size.
            if (framed.current) reset();
            else map.invalidateSize({ animate: false });
          });
    observer?.observe(map.getContainer());
    return () => {
      map.off('movestart', moved);
      observer?.disconnect();
    };
  }, [map, key, singleTrip, enabled]);
  const focus = useEffectEvent((keys: string[]) => focusPlaces(map, places, keys, focusZoom));
  useEffect(() => {
    if (selectedKeys?.length) focus(selectedKeys);
  }, [selectedKeys, key]);
  return clear ? (
    <button
      type="button"
      ref={button}
      title={t('fitMap')}
      aria-label={t('fitMap')}
      className="atlas-fit"
      onClick={() => {
        clear([]);
        fit();
      }}
    >
      <LocateFixed className="size-4" aria-hidden />
    </button>
  ) : null;
}

/** 飛行航線圖的機場點：實心小圓（用主線色），tooltip 顯示 IATA + 城市。 */
function airportIcon(color: string) {
  const size = 10;
  return divIcon({
    className: 'trip-map-pin',
    html: `<div style="
      width:${size}px;height:${size}px;
      background:${color};
      border:2px solid #fff;
      border-radius:50%;
      box-shadow:0 1px 3px rgba(0,0,0,.3);
    "></div>`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
  });
}

/** 相片卡片的尺寸（含底部尖角），tooltip offset 與 iconAnchor 共用。 */
const PHOTO_CARD = 56;
const PHOTO_TAIL = 8;

/**
 * 相片釘點：iPhone 相簿風格的縮圖卡片——白框圓角縮圖 + 左下相片數 + 底部尖角。
 * 單一釘點與 cluster 聚合共用同一款，縮放合併／散開時視覺連續。
 * 縮圖（登入限定的 presigned `_t.webp`）載入失敗時自我移除，露出底下的相機圖示墊底。
 */
function photoCardIcon(thumbUrl: string, count: number) {
  const size = PHOTO_CARD;
  const tail = PHOTO_TAIL;
  const safeUrl = thumbUrl.replace(/"/g, '&quot;');
  return divIcon({
    className: 'trip-map-photo-pin',
    html: `<div style="width:${size}px;height:${size + tail}px;filter:drop-shadow(0 2px 5px rgba(0,0,0,.45));">
      <div style="
        position:relative;
        width:${size}px;height:${size}px;
        background:#64748b;
        border:2.5px solid #fff;
        border-radius:12px;
        overflow:hidden;
        display:flex;align-items:center;justify-content:center;
      ">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2"
          stroke-linecap="round" stroke-linejoin="round">
          <path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3Z"/>
          <circle cx="12" cy="13" r="3"/>
        </svg>
        ${
          safeUrl
            ? `<img src="${safeUrl}" alt="" loading="lazy" draggable="false" onerror="this.remove()"
          style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;"/>`
            : ''
        }
        ${
          count > 1
            ? `<span style="
          position:absolute;left:5px;bottom:4px;
          color:#fff;font-size:12px;font-weight:700;line-height:1;
          text-shadow:0 1px 3px rgba(0,0,0,.9);">${count}</span>`
            : ''
        }
      </div>
      <div style="
        margin:-1px auto 0;width:0;height:0;
        border-left:${tail}px solid transparent;
        border-right:${tail}px solid transparent;
        border-top:${tail}px solid #fff;"></div>
    </div>`,
    iconSize: [size, size + tail],
    // 尖角尖端對準座標。
    iconAnchor: [size / 2, size + tail],
  });
}

/**
 * 掛在相片 Marker options 上的自訂欄位（react-leaflet 會把多餘 props spread 進
 * `L.Marker` 建構 options），讓 cluster 的 iconCreateFunction 與點擊處理直接從
 * child markers 彙總，不依賴會過期的外部 closure。
 */
interface PhotoMarkerData {
  photoPin: PhotoPin;
}

/**
 * 相片聚合圖示：取群內相片數最多的釘點縮圖當代表，數字顯示相片總數。
 * 與單點卡片同款（iPhone 相簿行為：拉遠合併成一張卡、拉近散開）。
 * cluster 型別來自 leaflet.markercluster（無型別套件），此處以結構型別最小宣告。
 */
function photoClusterIcon(cluster: { getAllChildMarkers(): LeafletMarker[] }) {
  let total = 0;
  let bestCount = -1;
  let thumb = '';
  for (const m of cluster.getAllChildMarkers()) {
    const pin = (m.options as Partial<PhotoMarkerData>).photoPin;
    if (!pin) continue;
    total += pin.photos.length;
    const t = pin.photos[0]?.thumb_url;
    if (t && pin.photos.length > bestCount) {
      bestCount = pin.photos.length;
      thumb = t;
    }
  }
  return photoCardIcon(thumb, total);
}

/**
 * 相片模式圖層：縮圖卡片釘點 + 近點聚合（50m 內的合併已在資料層 groupPhotoPins 做掉，
 * 這裡的 cluster 只處理更遠釘點在低縮放時的視覺重疊）。
 * cluster 點擊：還能放大時交給預設 zoomToBounds 繼續拉近；已在最大縮放時（過去會
 * spiderfy 散開成一堆單張卡片）改為把群內所有釘點合併成臨時釘點、直接開整組相片的
 * gallery——iPhone 相簿的行為。獨立成元件是為了 useMap 拿縮放狀態。
 */
function PhotoPinsLayer({
  pins,
  onSelect,
}: {
  pins: PhotoPin[];
  onSelect?: (pin: PhotoPin) => void;
}) {
  const map = useMap();
  const onClusterClick = (e: LeafletMouseEvent) => {
    if (map.getZoom() < map.getMaxZoom()) return; // 還能放大：交給預設 zoomToBounds
    const cluster = e.propagatedFrom as { getAllChildMarkers(): LeafletMarker[] };
    const memberPins = cluster
      .getAllChildMarkers()
      .map((m) => (m.options as Partial<PhotoMarkerData>).photoPin)
      .filter((p): p is PhotoPin => p !== undefined);
    if (memberPins.length > 0) onSelect?.(mergePhotoPins(memberPins));
  };
  return (
    <MarkerClusterGroup
      chunkedLoading
      showCoverageOnHover={false}
      maxClusterRadius={72}
      iconCreateFunction={photoClusterIcon}
      spiderfyOnMaxZoom={false}
      onClick={onClusterClick}
    >
      {pins.map((pin) => {
        const thumb = pin.photos[0]?.thumb_url ?? '';
        // key 含首張相片與張數：年份篩選改變群內容時強制重建 marker，
        // 讓掛在 options 上的 PhotoMarkerData 不會過期（react-leaflet 更新時不重寫 options）。
        return (
          <Marker
            key={`photo-${pin.id}-${pin.photos[0]?.id ?? ''}-${pin.photos.length}`}
            position={[pin.lat, pin.lon]}
            icon={photoCardIcon(thumb, pin.photos.length)}
            eventHandlers={{ click: () => onSelect?.(pin) }}
            {...({ photoPin: pin } satisfies PhotoMarkerData)}
          >
            <Tooltip direction="top" offset={[0, -(PHOTO_CARD + PHOTO_TAIL + 2)]}>
              {countryCodeToFlag(pin.countryCode)} {pin.name}
            </Tooltip>
          </Marker>
        );
      })}
    </MarkerClusterGroup>
  );
}

export default function TripMapCanvas({
  mode = 'footprints',
  places,
  singleTrip = false,
  itineraryLegs,
  selectedKeys,
  localities,
  hoveredPlace,
  onHoverPlace,
  onSelectPlaces,
  detailed = false,
  onDetailUnavailable,
  destinations = [],
  flightSegments = [],
  selectedFlightKey = null,
  onFlightSelect,
  heatPoints = [],
  visitedCountries,
  plannedCountries,
  plannedCountryLabel,
  photoPins = [],
  onPhotoPinSelect,
}: TripMapCanvasProps) {
  const { resolvedTheme } = useTheme();
  const isDark = resolvedTheme === 'dark';
  const lineColor = isDark ? '#69d5c1' : '#0a766b';
  const selectedLineColor = isDark ? '#fb923c' : '#ea580c';

  const isHeat = mode === 'heat';
  const isCountries = mode === 'countries';
  const isPhotos = mode === 'photos';
  const pins = places ?? groupMapPlaces([...destinations, ...heatPoints]);
  const isFlights = mode === 'flights';
  const streets = detailed && (isPhotos || (!!onSelectPlaces && !isCountries && !isFlights));
  const maxZoom = isPhotos ? 18 : streets ? STREET_MAX_ZOOM : onSelectPlaces ? ATLAS_MAX_ZOOM : 9;
  // 飛行模式的機場點（去重；tooltip / fit 視野用）。
  const flightAirports = (() => {
    if (!isFlights) return [];
    const map = new Map<string, FlightSegment['from']>();
    for (const s of flightSegments) {
      map.set(s.from.iata, s.from);
      map.set(s.to.iata, s.to);
    }
    return [...map.values()];
  })();
  const routes = useMemo(
    () =>
      isFlights
        ? flightSegments.map((s) => ({
            ...s,
            paths: flightPaths([s.from.lat, s.from.lon], [s.to.lat, s.to.lon]),
          }))
        : [],
    [isFlights, flightSegments]
  );
  const dayPaths = useMemo(
    () =>
      itineraryLegs?.flatMap(({ from, to }) =>
        flightPaths([from.lat, from.lon], [to.lat, to.lon])
      ) ?? [],
    [itineraryLegs]
  );
  const activeRoute = routes.find((s) => s.key === selectedFlightKey);
  const fitCoords: [number, number][] =
    isHeat && !onSelectPlaces
      ? heatPoints.map((p) => [p.lat, p.lon])
      : isPhotos
        ? photoPins.map((p) => [p.lat, p.lon])
        : isFlights
          ? (activeRoute ? [activeRoute] : routes).flatMap((route) => route.paths.flat())
          : pins.map((p) => [p.lat, p.lon]);
  const maxWeight = heatPoints.reduce((m, p) => Math.max(m, p.weight), 0);
  const heatTuples = heatPoints.map((p) => [p.lat, p.lon, p.weight] as [number, number, number]);

  return (
    <MapContainer
      key={isPhotos ? 'photos' : 'atlas'}
      center={[20, 0]}
      zoom={2}
      minZoom={0}
      maxZoom={maxZoom}
      // A queued Leaflet CSS zoom can finish after a reset, even after
      // stop(). Member selections use cancellable flyTo animations instead.
      zoomAnimation={isPhotos || !selectedKeys}
      zoomSnap={0.25}
      maxBounds={[
        [-85.05, -180],
        [85.05, 180],
      ]}
      scrollWheelZoom
      className={
        isPhotos ? 'travel-atlas h-full w-full' : 'travel-atlas atlas-regions h-full w-full'
      }
    >
      {streets ? (
        <BasemapLayers key={String(isDark)} isDark={isDark} onFail={onDetailUnavailable} />
      ) : (
        <LandLayer />
      )}
      <FitBounds
        coords={fitCoords}
        maxZoom={maxZoom}
        clear={onSelectPlaces}
        singleTrip={singleTrip}
        places={pins}
        selectedKeys={selectedKeys}
      />
      {singleTrip && dayPaths.length > 0 && (mode === 'footprints' || mode === 'planned') && (
        <Polyline
          positions={dayPaths}
          className="atlas-day-route"
          interactive={false}
          pathOptions={{
            color: isDark ? '#ffc08b' : '#a64a23',
            weight: 3.5,
            opacity: 0.9,
            dashArray: mode === 'planned' ? '7 6' : undefined,
          }}
        />
      )}

      {isHeat && <HeatLayer points={heatTuples} max={maxWeight} />}

      {isCountries && (
        <Suspense fallback={null}>
          <CountriesLayer
            visited={visitedCountries ?? new Set()}
            planned={plannedCountries}
            plannedLabel={plannedCountryLabel}
            isDark={isDark}
          />
        </Suspense>
      )}

      {/* 相片釘點：縮圖卡片，近點聚合成同款卡片（radius 涵蓋卡片寬避免重疊），點擊開啟 gallery。 */}
      {isPhotos && <PhotoPinsLayer pins={photoPins} onSelect={onPhotoPinSelect} />}

      {/* 飛行航線：預設保持低干擾，滑過或選取時才強調；往返已合併為單一路線。 */}
      {isFlights &&
        routes.map((s) => {
          const selected = selectedFlightKey === s.key;
          const baseWeight = Math.min(1.25 + Math.log2(s.count + 1) * 0.55, 3);
          const baseStyle = {
            color: selected ? selectedLineColor : lineColor,
            weight: selected ? Math.max(baseWeight + 1.25, 3) : baseWeight,
            opacity: selected ? 0.9 : 0.38,
          };
          return (
            <Polyline
              key={`flight-${s.key}`}
              positions={s.paths}
              pathOptions={baseStyle}
              eventHandlers={{
                mouseover: (event) => {
                  event.target.setStyle({
                    weight: Math.max(baseWeight + 1.25, 3),
                    opacity: 0.9,
                  });
                  event.target.bringToFront();
                },
                mouseout: (event) => event.target.setStyle(baseStyle),
                click: () => onFlightSelect?.(selected ? null : s.key),
              }}
            >
              <Tooltip sticky>
                <span className="font-mono">
                  {s.from.iata} ⇄ {s.to.iata}
                </span>
                <br />
                <span className="text-xs">
                  {s.from.name} ⇄ {s.to.name} · ×{s.count}
                </span>
              </Tooltip>
            </Polyline>
          );
        })}
      {isFlights &&
        flightAirports.map((a) => (
          <Marker key={`airport-${a.iata}`} position={[a.lat, a.lon]} icon={airportIcon(lineColor)}>
            <Tooltip direction="top" offset={[0, -8]}>
              <span className="font-mono">{a.iata}</span> · {a.name}
            </Tooltip>
          </Marker>
        ))}

      {!isFlights && !isPhotos && (!isHeat || !!onSelectPlaces) && (
        <PlaceMarkers
          places={pins}
          detailed={streets}
          localities={localities}
          hovered={hoveredPlace}
          onHover={onHoverPlace}
          selectedKeys={selectedKeys}
          onSelect={onSelectPlaces}
        />
      )}
    </MapContainer>
  );
}
