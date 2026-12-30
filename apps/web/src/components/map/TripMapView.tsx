'use client';
import { Map as MapIcon, PanelRightClose, PanelRightOpen } from 'lucide-react';
import { queryAccessChanged, queryRequiresLogin } from '@/lib/actionQuery';
import { MapSignIn } from './MapSignIn';
import { QueryStatus } from '@/components/common/QueryStatus';
import { MapSkeleton, MapCanvasSkeleton } from './MapSkeleton';
import { needsInitialPlaceholder, combineReadStates, type ReadState } from '@/lib/queryReadState';

import { useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import { useLocale, useTranslations } from 'next-intl';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import { ArrowLeftRight, Camera, Plane, Plus, Flame, Globe2, Images } from 'lucide-react';
import { pickLocalizedName } from '@/lib/utils';
import { mapYears, mapInYear } from '@/lib/mapYears';
import { dateFromLocalDateKey, isPlannedTrip, localDateKey } from '@/lib/tripStatus';
import { useVisitedPlaces, useMapPhotos, useCollections, useAirports } from '@/hooks/queries';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { FlightRecordDialog } from '@/components/collections/DeferredDialogs';
import { MapToolbar } from './MapToolbar';
import FootprintList from './FootprintList';
import { placeHints } from './placeHints';
import {
  groupMapPlaces,
  mapPlaceKey,
  validCoordinate,
  countryBreakdown,
} from '@travel-budget/companion';
import PhotoPinDialog from './PhotoPinDialog';
import { computeMapStats, plannedCountrySet, visitedCountrySet } from './stats';
import { groupPhotoAreas, groupPhotoPins, type PhotoPin } from './photos';
import type { Location } from '@/types';
import type { TripWithMembers } from '@/types';
import type { GeoPoint, TripDestinationPoint, HeatPoint, FlightSegment } from './types';
import type { MapMode } from './TripMapCanvas';
import { countryCodeToFlag } from './country';
import { groupFlightRoutes } from './flights';

// Leaflet 依賴 window，必須關閉 SSR。
const TripMapCanvas = dynamic(() => import('./TripMapCanvas'), {
  ssr: false,
  loading: () => <MapCanvasSkeleton />,
});

// Keep the year and layer controls available even if the active layer cannot load.
function MapLayout({
  toolbar,
  query,
  children,
}: {
  toolbar: React.ReactNode;
  query: ReadState;
  children: React.ReactNode;
}) {
  const online = useOnlineStatus();
  return (
    <div className="container mx-auto px-3 pt-2 pb-8 sm:px-5 sm:pt-4 lg:flex lg:h-[calc(100dvh-6rem)] lg:min-h-[480px] lg:flex-col lg:overflow-hidden lg:pb-4">
      {toolbar}
      <QueryStatus query={query}>{children}</QueryStatus>
      {needsInitialPlaceholder(query, online) && <MapSkeleton step="loadingLayer" />}
    </div>
  );
}

interface TripMapViewProps {
  trips: TripWithMembers[];
  loading: boolean;
  refreshingTrips?: boolean;
  error: string;
}

export default function TripMapView({ trips, loading, refreshingTrips, error }: TripMapViewProps) {
  const t = useTranslations('map');
  const tCollections = useTranslations('collections');
  const locale = useLocale();
  // null = 全部年份；否則只看與該年（1/1–12/31）重疊的旅程。
  const [selectedYear, setSelectedYear] = useState<number | null>(null);
  const [requested, setRequested] = useState<MapMode | null>(null);
  const [detail, setDetail] = useState<'off' | 'streets' | 'unavailable'>('off');
  const [collapsed, setCollapsed] = useState(false);
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const chooseMode = (next: MapMode | null) => {
    setDetail('off');
    setSelectedKeys([]);
    setSelectedFlightKey(null);
    setRequested(next);
    setCollapsed(false);
  };
  const [selectedFlightKey, setSelectedFlightKey] = useState<string | null>(null);
  const [flightDialogOpen, setFlightDialogOpen] = useState(false);

  // 行程日地點同時用於足跡、國家與行程日分布。
  // 目的地與行程地點用同一個「今天」判斷計畫中（伺服器收到的也是這個值）。
  const today = localDateKey();
  // A server action queued behind a stalled list would start in the old
  // document during a manual reload. Disabled queries still serve cached data.
  const canLoadLayer = !loading && !refreshingTrips;
  const visitedQuery = useVisitedPlaces(
    canLoadLayer && requested !== 'photos' && requested !== 'flights',
    selectedYear,
    today
  );
  const { data: visited = [] } = visitedQuery;
  // 相片釘點：只在相片模式才查（含 $lookup 關聯行程日，較重）。年份篩選連動。
  const photosQuery = useMapPhotos(canLoadLayer && requested === 'photos', selectedYear);
  // The list and layers can refresh independently. Never keep a removed
  // trip's points, thumbnails or an already-open photo group on screen.
  const tripIds = useMemo(() => new Set(trips.map((trip) => trip.id)), [trips]);
  const mapPhotos = useMemo(
    () => photosQuery.data?.filter((photo) => tripIds.has(photo.trip_id)) ?? [],
    [photosQuery.data, tripIds]
  );
  // 飛行航線（旅行成就）：紀錄＋機場目錄都只在飛行模式才抓；登入限定、不進公開分享。
  const collectionsQuery = useCollections(canLoadLayer && requested === 'flights');
  const { data: collections } = collectionsQuery;
  const airportsQuery = useAirports(requested === 'flights');
  const { data: airports } = airportsQuery;
  const layers =
    requested === 'photos'
      ? [photosQuery]
      : requested === 'flights'
        ? [collectionsQuery, airportsQuery]
        : [visitedQuery];
  const query = combineReadStates(layers);
  const denied = layers.some(queryAccessChanged);
  // 開啟中的相片釘點（gallery 對話框）。
  const [activePin, setActivePin] = useState<PhotoPin | null>(null);
  if (activePin && (denied || activePin.photos.some((photo) => !tripIds.has(photo.trip_id)))) {
    setActivePin(null);
  }
  const photoPins = useMemo<PhotoPin[]>(
    () =>
      groupPhotoPins(
        mapPhotos.map((p) => ({ ...p, name: pickLocalizedName(p.names, locale, p.name) }))
      ),
    [mapPhotos, locale]
  );
  // 地圖維持精細釘點；側欄另外按地名／鄰近區域彙整，避免同一城市出現許多碎片列。
  const photoAreas = useMemo(() => groupPhotoAreas(photoPins), [photoPins]);

  const visitsPoints = useMemo<HeatPoint[]>(
    () =>
      visited
        // The weight and label belong to the whole group. A partial match
        // cannot tell us the remaining members' share of either.
        .filter((p) => p.tripIds?.length && p.tripIds.every((id) => tripIds.has(id)))
        .filter(validCoordinate)
        .map((p) => ({
          lat: p.lat,
          lon: p.lon,
          weight: p.weight,
          tripIds: p.tripIds,
          dayNumbers: p.dayNumbers,
          name: pickLocalizedName(p.names, locale, p.name),
          countryCode: p.countryCode,
          planned: p.planned,
        })),
    [visited, tripIds, locale]
  );
  const heatPoints = useMemo(() => visitsPoints.filter((p) => !p.planned), [visitsPoints]);
  // 行程日分布依紀錄筆數排序。
  const rankedPlaces = useMemo(
    () => [...heatPoints].sort((a, b) => b.weight - a.weight),
    [heatPoints]
  );

  // 旅行只提供主要目的地點位；實際航線一律由 FlightRecord 提供。
  const destinations = useMemo<TripDestinationPoint[]>(() => {
    const toPoint = (loc: Location | null | undefined, fallbackName: string): GeoPoint | null => {
      if (!loc || !validCoordinate(loc)) return null;
      return {
        name: pickLocalizedName(loc.names, locale, loc.name || fallbackName),
        lat: loc.lat,
        lon: loc.lon,
        countryCode: loc.country_code,
      };
    };

    return trips
      .map((tr): TripDestinationPoint | null => {
        const point = toPoint(tr.destination_location, tr.name);
        return point
          ? {
              ...point,
              id: tr.id,
              tripName: tr.name,
              startDate: tr.start_date,
              endDate: tr.end_date,
              planned: isPlannedTrip(
                tr.start_date,
                tr.end_date,
                dateFromLocalDateKey(today) ?? undefined
              ),
            }
          : null;
      })
      .filter((destination): destination is TripDestinationPoint => destination !== null)
      .sort((a, b) => {
        const ta = a.startDate ? new Date(a.startDate).getTime() : Infinity;
        const tb = b.startDate ? new Date(b.startDate).getTime() : Infinity;
        return ta - tb;
      });
  }, [trips, locale, today]);

  // 飛行航線：往返紀錄依機場配對合併，避免同一路線重疊；年份篩選連動。
  const flightSegments = useMemo<FlightSegment[]>(() => {
    if (!collections || !airports) return [];
    return groupFlightRoutes(collections.flights, airports, selectedYear);
  }, [collections, airports, selectedYear]);

  // 旅程涉及的年份（依起訖日），新到舊；當作快速篩選的選項。
  // 飛行模式載入成就資料後，把飛行紀錄的年份也併入（歷史回填可能早於任何旅程）。
  const years = useMemo<number[]>(() => {
    const set = new Set<number>();
    for (const trip of trips) {
      for (const year of mapYears(trip.start_date, trip.end_date)) set.add(year);
    }
    for (const f of collections?.flights ?? []) {
      const y = Number(f.date.slice(0, 4));
      if (Number.isFinite(y) && y > 0) set.add(y);
    }
    return Array.from(set).sort((a, b) => b - a);
  }, [trips, collections]);

  const filteredTrips = useMemo(() => {
    return trips.filter((trip) => mapInYear(trip.start_date, trip.end_date, selectedYear));
  }, [trips, selectedYear]);

  const filteredTripIds = useMemo(
    () => new Set(filteredTrips.map((trip) => trip.id)),
    [filteredTrips]
  );
  const filteredDestinations = useMemo(
    () => destinations.filter((destination) => filteredTripIds.has(destination.id)),
    [destinations, filteredTripIds]
  );

  const allPlaces = useMemo(
    () =>
      groupMapPlaces([
        ...filteredDestinations.map((d) => ({ ...d, tripIds: [d.id] })),
        ...visitsPoints,
      ]),
    [filteredDestinations, visitsPoints]
  );
  const hints = useMemo(
    () => placeHints(allPlaces, filteredDestinations, visitsPoints, filteredTrips, locale, t),
    [allPlaces, filteredDestinations, visitsPoints, filteredTrips, locale, t]
  );
  const plannedCount = filteredTrips.filter((tr) =>
    isPlannedTrip(tr.start_date, tr.end_date, dateFromLocalDateKey(today) ?? undefined)
  ).length;
  const mode: MapMode =
    requested ??
    ((allPlaces.length && allPlaces.every((p) => p.planned)) ||
    (!allPlaces.length && plannedCount > 0 && plannedCount === filteredTrips.length)
      ? 'planned'
      : 'footprints');
  const isOverview = mode === 'footprints' || mode === 'planned';
  const showingPlans = mode === 'planned';
  const places = allPlaces.filter((p) => p.planned === showingPlans);
  const shownTrips = filteredTrips.filter(
    (tr) =>
      isPlannedTrip(tr.start_date, tr.end_date, dateFromLocalDateKey(today) ?? undefined) ===
      showingPlans
  );
  // 飛行里程只來自實際 FlightRecord 航段，不再以旅行目的地推測交通距離。
  const stats = useMemo(
    () => computeMapStats(filteredTrips.length, filteredDestinations, visitsPoints, flightSegments),
    [filteredTrips.length, filteredDestinations, visitsPoints, flightSegments]
  );
  const visitedCountries = useMemo(
    () => visitedCountrySet(filteredDestinations, visitsPoints),
    [filteredDestinations, visitsPoints]
  );

  const plannedCountries = useMemo(
    () => plannedCountrySet(filteredDestinations, visitsPoints),
    [filteredDestinations, visitsPoints]
  );

  const rankedCountries = useMemo(
    () => countryBreakdown(allPlaces, heatPoints, plannedCountries),
    [allPlaces, heatPoints, plannedCountries]
  );
  const openPlaces = (keys: string[]) => {
    const chosen = allPlaces.filter((p) => keys.includes(p.key));
    if (!chosen.length) return;
    if (mode === 'countries' && chosen.length > 1) {
      // Keep the country view until one place is chosen, including countryGroup clusters.
      setSelectedKeys(keys);
      setCollapsed(false);
      return;
    }
    chooseMode(chosen[0].planned ? 'planned' : 'footprints');
    setSelectedKeys(keys);
  };
  const focusedCountryPlaces =
    mode === 'countries' ? allPlaces.filter((p) => selectedKeys.includes(p.key)) : [];
  const countryGroup = focusedCountryPlaces.length > 1;

  const countryNames = useMemo(() => {
    const intlLocale =
      locale === 'jp' ? 'ja-JP' : locale === 'zh' ? 'zh-TW' : locale === 'zh-CN' ? 'zh-CN' : 'en';
    try {
      return new Intl.DisplayNames([intlLocale], { type: 'region' });
    } catch {
      return null;
    }
  }, [locale]);

  const modeMeta = {
    flights: {
      icon: Plane,
      title: t('flightTitle', { count: flightSegments.length }),
      description: t('flightDescription'),
    },
    heat: {
      icon: Flame,
      title: t('heatTitle', { count: rankedPlaces.length }),
      description: t('heatDescription'),
    },
    countries: {
      icon: Globe2,
      title: t('countryTitle', { count: visitedCountries.size }),
      description: t('countryDescription'),
    },
    photos: {
      icon: Images,
      title: t('photoTitle', { count: mapPhotos.length }),
      description: t('photoDescription', { spots: photoPins.length }),
    },
  } satisfies Record<
    Exclude<MapMode, 'footprints' | 'planned'>,
    { icon: typeof Plane; title: string; description: string }
  >;
  const activeMeta = isOverview ? null : modeMeta[mode];
  const ActiveModeIcon = activeMeta?.icon;

  // Warm the same chunk as next/dynamic while waiting for the data. Keep the
  // canvas unmounted so no layer, tile or photo requests start speculatively.
  const waitingForData =
    loading || (query.data === undefined && (refreshingTrips || query.isFetching));
  useEffect(() => {
    if (!waitingForData) return;
    void import('./TripMapCanvas').catch(() => {
      // A missed warm-up is retried by next/dynamic when the canvas mounts.
    });
  }, [waitingForData]);

  if (layers.some(queryRequiresLogin)) return <MapSignIn />;
  if (denied) return <QueryStatus query={{ ...query, data: undefined }} />;
  if (loading)
    return <MapSkeleton step={query.data === undefined ? 'loadingData' : 'loadingTrips'} />;

  if (error) {
    return <div className="container mx-auto px-4 py-10 text-center text-destructive">{error}</div>;
  }

  return (
    <MapLayout
      query={query}
      toolbar={
        <MapToolbar
          mode={mode}
          year={selectedYear}
          years={years}
          changeMode={chooseMode}
          changeYear={(year) => {
            setSelectedYear(year);
            setSelectedKeys([]);
            if (isOverview) setRequested(null);
            setSelectedFlightKey(null);
            setActivePin(null);
          }}
        />
      }
    >
      <div
        className={
          'grid gap-3 lg:min-h-0 lg:flex-1 lg:gap-4 ' +
          (collapsed
            ? 'lg:grid-cols-1 lg:[&>aside]:hidden'
            : 'lg:grid-cols-[minmax(0,1fr)_316px] xl:grid-cols-[minmax(0,1fr)_340px]')
        }
      >
        {activeMeta && ActiveModeIcon && !countryGroup ? (
          <aside className="order-2 min-w-0 overflow-hidden rounded-xl border border-border bg-card lg:flex lg:min-h-0 lg:flex-col">
            <div className="border-b border-border px-4 py-3">
              <div className="flex items-start gap-2.5">
                <span className="mt-0.5 rounded-md bg-primary/10 p-1.5 text-primary">
                  <ActiveModeIcon className="h-4 w-4" />
                </span>
                <div className="min-w-0">
                  <h2 className="font-semibold">
                    {activeMeta.title}
                    {mode === 'flights' && flightSegments.length > 0 && (
                      <span className="ml-2 text-sm font-medium text-primary">
                        {stats.distanceKm.toLocaleString(locale === 'jp' ? 'ja' : locale)} km
                      </span>
                    )}
                    {mode === 'countries' && stats.plannedCountries > 0 && (
                      <span className="ml-2 text-sm font-medium text-muted-foreground">
                        {t('statPlannedCountries', { count: stats.plannedCountries })}
                      </span>
                    )}
                  </h2>
                  <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                    {activeMeta.description}
                  </p>
                </div>
              </div>
            </div>

            <div className="p-3 lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
              {mode === 'heat' ? (
                <>
                  {rankedPlaces.length === 0 ? (
                    <p className="rounded-lg bg-muted/40 p-3 text-sm text-muted-foreground">
                      {t('heatEmpty')}
                    </p>
                  ) : (
                    <ol className="space-y-2">
                      {rankedPlaces.map((p, index) => {
                        const key = mapPlaceKey(p);
                        const hint = hints.get(key);
                        return (
                          <li key={`${p.lat},${p.lon}`}>
                            <button
                              type="button"
                              onClick={() => openPlaces([key])}
                              className="flex w-full items-center justify-between gap-3 rounded-lg p-2.5 text-left transition-colors hover:bg-muted"
                            >
                              <span className="flex min-w-0 items-center gap-2.5 text-sm">
                                <span className="w-5 shrink-0 text-center text-xs font-medium text-muted-foreground">
                                  {index + 1}
                                </span>
                                <span className="shrink-0 text-base">
                                  {countryCodeToFlag(p.countryCode)}
                                </span>
                                <span className="min-w-0">
                                  <span className="block truncate font-medium">{p.name}</span>
                                  {hint && (
                                    <span className="block text-xs wrap-anywhere text-muted-foreground">
                                      {hint}
                                    </span>
                                  )}
                                </span>
                              </span>
                              <Badge variant="secondary" className="shrink-0">
                                {t('heatVisits', { count: p.weight })}
                              </Badge>
                            </button>
                          </li>
                        );
                      })}
                    </ol>
                  )}
                </>
              ) : mode === 'countries' ? (
                <>
                  {rankedCountries.length === 0 ? (
                    <p className="rounded-lg bg-muted/40 p-3 text-sm text-muted-foreground">
                      {t('noCountries')}
                    </p>
                  ) : (
                    <ol className="space-y-2">
                      {rankedCountries.map((c) => (
                        <li key={c.code}>
                          <button
                            type="button"
                            onClick={() => openPlaces(c.keys)}
                            className="flex w-full items-center justify-between gap-3 rounded-lg p-2.5 text-left transition-colors hover:bg-muted"
                          >
                            <span className="flex min-w-0 items-center gap-2.5 text-sm">
                              <span className="shrink-0 text-xl">{countryCodeToFlag(c.code)}</span>
                              <span className="min-w-0">
                                <span className="block truncate font-medium">
                                  {countryNames?.of(c.code) ?? c.code}
                                </span>
                                <span className="block text-xs text-muted-foreground">
                                  {c.code}
                                  {c.visits > 0 && ` · ${t('heatVisits', { count: c.visits })}`}
                                </span>
                              </span>
                            </span>
                            {c.planned ? (
                              <Badge variant="outline" className="shrink-0 border-dashed">
                                {t('countryPlanned')}
                              </Badge>
                            ) : (
                              c.keys.length > 0 && (
                                <Badge variant="secondary" className="shrink-0">
                                  {t('countryCities', { count: c.keys.length })}
                                </Badge>
                              )
                            )}
                          </button>
                        </li>
                      ))}
                    </ol>
                  )}
                </>
              ) : requested === 'flights' ? (
                <>
                  {flightSegments.length === 0 ? (
                    <div className="space-y-3 rounded-lg bg-muted/40 p-3">
                      <p className="text-sm text-muted-foreground">{t('flightEmpty')}</p>
                      <Button size="sm" onClick={() => setFlightDialogOpen(true)}>
                        <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />
                        {tCollections('flights.addFlight')}
                      </Button>
                    </div>
                  ) : (
                    <ol className="space-y-2">
                      {flightSegments.map((s) => (
                        <li key={s.key}>
                          <button
                            type="button"
                            aria-pressed={selectedFlightKey === s.key}
                            onClick={() =>
                              setSelectedFlightKey((current) => (current === s.key ? null : s.key))
                            }
                            className={`flex w-full items-center justify-between gap-3 rounded-lg p-2.5 text-left transition-colors ${
                              selectedFlightKey === s.key
                                ? 'bg-primary/10 ring-1 ring-primary/30'
                                : 'bg-muted/40 hover:bg-muted/70'
                            }`}
                          >
                            <span className="flex min-w-0 items-center gap-2.5 text-sm">
                              <Plane className="h-4 w-4 shrink-0 text-primary" />
                              <span className="min-w-0">
                                <span className="block font-medium">
                                  <span className="font-mono">{s.from.iata}</span>
                                  <ArrowLeftRight className="mx-1 inline h-3 w-3" />
                                  <span className="font-mono">{s.to.iata}</span>
                                </span>
                                <span className="block truncate text-xs text-muted-foreground">
                                  {s.from.name} ⇄ {s.to.name}
                                </span>
                              </span>
                            </span>
                            <Badge variant="secondary" className="shrink-0">
                              ×{s.count}
                            </Badge>
                          </button>
                        </li>
                      ))}
                    </ol>
                  )}
                </>
              ) : requested === 'photos' ? (
                <>
                  {photoPins.length === 0 ? (
                    <p className="rounded-lg bg-muted/40 p-3 text-sm text-muted-foreground">
                      {t('photoEmpty')}
                    </p>
                  ) : (
                    <ol className="space-y-2">
                      {photoAreas.map((area) => {
                        // 無法取得地名的地區，退最新一張的拍攝日期當辨識標籤。
                        const takenAt = area.photos[0]?.taken_at;
                        const label =
                          area.name ||
                          (takenAt ? new Date(takenAt).toLocaleDateString(locale) : '—');
                        const thumbs = area.photos.slice(0, 3);
                        return (
                          <li key={area.id}>
                            <button
                              type="button"
                              onClick={() => setActivePin(area)}
                              className="flex w-full items-center justify-between gap-3 rounded-lg bg-muted/40 p-2 text-left transition-colors hover:bg-muted"
                            >
                              <span className="flex min-w-0 items-center gap-2.5 text-sm">
                                <span className="relative h-11 w-[3.75rem] shrink-0">
                                  {thumbs.map((photo, index) => (
                                    // eslint-disable-next-line @next/next/no-img-element -- presigned R2 縮圖不走 next/image
                                    <img
                                      key={photo.id}
                                      src={photo.thumb_url}
                                      alt=""
                                      loading="lazy"
                                      className="absolute top-0.5 h-10 w-10 rounded-md border-2 border-card object-cover shadow-sm"
                                      style={{
                                        left: `${index * 10}px`,
                                        zIndex: thumbs.length - index,
                                      }}
                                    />
                                  ))}
                                </span>
                                <span className="min-w-0">
                                  <span className="block truncate font-medium">
                                    {countryCodeToFlag(area.countryCode)} {label}
                                  </span>
                                  <span className="block text-xs text-muted-foreground">
                                    {t('photoSpotCount', { count: area.spotCount })}
                                  </span>
                                </span>
                              </span>
                              <Badge variant="secondary" className="shrink-0 gap-1">
                                <Camera className="h-3 w-3" />
                                {area.photos.length}
                              </Badge>
                            </button>
                          </li>
                        );
                      })}
                    </ol>
                  )}
                </>
              ) : null}
            </div>
          </aside>
        ) : (
          <aside className="order-2 min-w-0 rounded-xl bg-card px-2 py-2 lg:min-h-0 lg:border lg:p-4">
            <FootprintList
              places={countryGroup ? allPlaces : places}
              hints={hints}
              trips={shownTrips}
              totalTrips={filteredTrips.length}
              year={selectedYear}
              planned={showingPlans}
              countryGroup={countryGroup}
              selectedKeys={selectedKeys}
              onSelect={
                countryGroup
                  ? (keys) => (keys.length ? openPlaces(keys) : setSelectedKeys([]))
                  : setSelectedKeys
              }
              names={countryNames}
              onFlights={() => chooseMode('flights')}
            />
          </aside>
        )}
        <div className="relative order-1 h-[clamp(310px,49svh,540px)] min-w-0 overflow-hidden rounded-2xl border bg-muted lg:h-full">
          <TripMapCanvas
            mode={mode}
            placeHints={hints}
            destinations={filteredDestinations}
            places={
              isOverview
                ? places
                : mode === 'countries'
                  ? countryGroup
                    ? focusedCountryPlaces
                    : allPlaces
                  : undefined
            }
            selectedPlace={isOverview && selectedKeys.length === 1 ? selectedKeys[0] : undefined}
            onSelectPlaces={
              isOverview
                ? (keys) => {
                    setSelectedKeys(keys);
                    setCollapsed(false);
                  }
                : mode === 'countries'
                  ? openPlaces
                  : undefined
            }
            detailed={mode === 'photos' && detail === 'streets'}
            onDetailUnavailable={() => setDetail('unavailable')}
            flightSegments={flightSegments}
            selectedFlightKey={selectedFlightKey}
            onFlightSelect={(key) => {
              setSelectedFlightKey(key);
              setCollapsed(false);
            }}
            heatPoints={heatPoints}
            visitedCountries={visitedCountries}
            plannedCountries={plannedCountries}
            plannedCountryLabel={t('countryPlanned')}
            photoPins={photoPins}
            onPhotoPinSelect={setActivePin}
          />
          <Button
            className="absolute top-3 right-3 hidden rounded-xl lg:inline-flex"
            variant="outline"
            size="icon"
            aria-expanded={!collapsed}
            aria-label={t(collapsed ? 'showList' : 'hideList')}
            onClick={() => setCollapsed(!collapsed)}
          >
            {collapsed ? <PanelRightOpen /> : <PanelRightClose />}
          </Button>
          {mode === 'photos' && photoPins.length > 0 && (
            <div className="absolute top-3 right-3 flex max-w-[65%] flex-col items-end gap-1 lg:right-16">
              <Button
                variant="outline"
                size="sm"
                className="h-10 rounded-xl bg-card"
                aria-pressed={detail === 'streets'}
                onClick={() => setDetail(detail === 'streets' ? 'off' : 'streets')}
              >
                <MapIcon />
                {t(detail === 'streets' ? 'localMap' : 'streetDetail')}
              </Button>
              {detail === 'unavailable' && (
                <p role="status" className="rounded-lg bg-card px-2 py-1 text-xs shadow-sm">
                  {t('detailUnavailable')}
                </p>
              )}
            </div>
          )}
          {isOverview && !places.length && (
            <div className="pointer-events-none absolute inset-0 grid grid-cols-1 place-items-center p-3 sm:p-8">
              <p className="rounded-xl border bg-card/95 p-3 text-center text-sm shadow-sm [overflow-wrap:anywhere]">
                {t(shownTrips.length ? 'missingLocation' : 'noPlaces')}
              </p>
            </div>
          )}
        </div>
      </div>

      <PhotoPinDialog pin={activePin} onOpenChange={(open) => !open && setActivePin(null)} />
      {/* 飛行空白提示的直接入口：與旅行成就頁同一個表單，存檔後成就資料失效重抓，航線隨即出現。 */}
      <FlightRecordDialog
        open={flightDialogOpen}
        onOpenChange={setFlightDialogOpen}
        editing={null}
      />
    </MapLayout>
  );
}
