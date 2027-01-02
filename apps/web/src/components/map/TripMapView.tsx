'use client';
import {
  ChevronUp,
  ChevronDown,
  ChevronRight,
  PanelRightClose,
  PanelRightOpen,
} from 'lucide-react';
import { queryAccessChanged, queryRequiresLogin } from '@/lib/actionQuery';
import { MapSignIn } from './MapSignIn';
import { QueryStatus } from '@/components/common/QueryStatus';
import { MapSkeleton, MapCanvasSkeleton } from './MapSkeleton';
import { needsInitialPlaceholder, combineReadStates, type ReadState } from '@/lib/queryReadState';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useIsRestoring } from '@tanstack/react-query';
import dynamic from 'next/dynamic';
import { useLocale, useTranslations } from 'next-intl';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import { ArrowLeftRight, Camera, Plane, Plus, Globe2, Images } from 'lucide-react';
import { placeLabel } from '@/lib/places/labels';
import { mapYears, mapInYear } from '@/lib/mapYears';
import { useLocalDay } from '@/hooks/useLocalDay';
import {
  useTripRoute,
  useVisitedPlaces,
  useMapPhotos,
  useCollections,
  useAirports,
} from '@/hooks/queries';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { FlightRecordDialog } from '@/components/collections/DeferredDialogs';
import { RoutePanel } from './RoutePanel';
import { filterRoute } from './routeDisplay';
import { MapToolbar } from './MapToolbar';
import FootprintList, {
  defaultFilters,
  filterLabels,
  hasFilters,
  type RailFilters,
} from './FootprintList';
import { footprints, regionLabel, type FootprintScope } from '@/lib/places/footprints';
import PhotoPinDialog from './PhotoPinDialog';
import { computeMapStats } from './stats';
import { groupPhotoAreas, groupPhotoPins, type PhotoPin } from './photos';

import type { TripWithMembers } from '@/types';
import type { FlightSegment } from './types';
import type { MapMode } from './TripMapCanvas';
import { countryCodeToFlag } from './country';
import { groupFlightRoutes } from './flights';

// Leaflet 依賴 window，必須關閉 SSR。
const TripMapCanvas = dynamic(() => import('./TripMapCanvas'), {
  ssr: false,
  loading: () => <MapCanvasSkeleton />,
});

function hasPins(scope: FootprintScope) {
  return scope.places.length > 0 || scope.reviewGroups.some((group) => !!group.pin);
}

// Keep the year and layer controls available even if the active layer cannot load.
function MapLayout({
  toolbar,
  query,
  loadingLayer,
  children,
}: {
  toolbar: React.ReactNode;
  query: ReadState;
  loadingLayer: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="container mx-auto flex min-h-[calc(100dvh-8.625rem-max(env(safe-area-inset-top),var(--offline-inset,0px))-env(safe-area-inset-bottom))] flex-col px-3 pt-2 pb-1 sm:px-5 sm:pt-4 md:min-h-[calc(100dvh-6.125rem-max(env(safe-area-inset-top),var(--offline-inset,0px)))] lg:pb-4">
      {toolbar}
      {loadingLayer ? (
        <MapSkeleton step="loadingLayer" />
      ) : (
        <QueryStatus query={query}>{children}</QueryStatus>
      )}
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
  const online = useOnlineStatus();
  const restoring = useIsRestoring();
  const [opened, setOpened] = useState(false);
  // Restored queries can already have data while both reads are idle. Wait
  // through the list and its dependent layer before showing the first totals.
  // Once visible, keep the map and its interactive state on background reads.
  const openingOnline = !opened && online;
  const waitingForTrips = loading || (openingOnline && (restoring || refreshingTrips));
  // null = 全部年份；否則只看與該年（1/1–12/31）重疊的旅程。
  const [selectedYear, setSelectedYear] = useState<number | null>(null);
  const [requested, setRequested] = useState<MapMode | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [selectedLeg, setSelectedLeg] = useState<{ id: string }>();
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [filters, setFilters] = useState<RailFilters>(defaultFilters);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [hovered, setHovered] = useState<string>();
  const [sheet, setSheet] = useState(true);
  const listPanel = useRef<HTMLDivElement>(null);
  const chooseMode = (next: MapMode | null) => {
    if (listPanel.current) listPanel.current.scrollTop = 0;
    setFiltersOpen(false);
    setSelectedKeys([]);
    setSelectedLeg(undefined);
    setSelectedFlightKey(null);
    setRequested(next);
    setHovered(undefined);
    setSheet(true);
    if (next === 'countries' || next === 'flights' || next === 'photos') setFilters(defaultFilters);
    else
      setFilters({
        ...filters,
        tripId: (next === 'planned') === showingPlans ? filters.tripId : '',
        route: false,
      });
    setCollapsed(false);
  };
  const [selectedFlightKey, setSelectedFlightKey] = useState<string | null>(null);
  const [flightDialogOpen, setFlightDialogOpen] = useState(false);

  // 行程日地點同時用於足跡、國家與行程日分布。
  // 目的地與行程地點用同一個「今天」判斷計畫中（伺服器收到的也是這個值）。
  const { day: today } = useLocalDay();
  // A server action queued behind a stalled list would start in the old
  // document during a manual reload. Disabled queries still serve cached data.
  const canLoadLayer = !waitingForTrips && !refreshingTrips;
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
  const loadingLayer =
    needsInitialPlaceholder(query, online) || (openingOnline && query.isFetching);
  const denied = layers.some(queryAccessChanged);
  // 開啟中的相片釘點（gallery 對話框）。
  const [activePin, setActivePin] = useState<PhotoPin | null>(null);
  if (activePin && (denied || activePin.photos.some((photo) => !tripIds.has(photo.trip_id)))) {
    setActivePin(null);
  }
  const photoPins = useMemo<PhotoPin[]>(
    () => groupPhotoPins(mapPhotos.map((p) => ({ ...p, name: placeLabel(p, locale) }))),
    [mapPhotos, locale]
  );
  // 地圖維持精細釘點；側欄另外按地名／鄰近區域彙整，避免同一城市出現許多碎片列。
  const photoAreas = useMemo(() => groupPhotoAreas(photoPins), [photoPins]);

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

  const countryNames = useMemo(() => {
    const intlLocale =
      locale === 'jp' ? 'ja-JP' : locale === 'zh' ? 'zh-TW' : locale === 'zh-CN' ? 'zh-CN' : 'en';
    try {
      return new Intl.DisplayNames([intlLocale], { type: 'region', style: 'short' });
    } catch {
      return null;
    }
  }, [locale]);

  const model = useMemo(
    () =>
      footprints(filteredTrips, visited, { ...filters, today, locale, countries: countryNames }),
    [filteredTrips, visited, filters, today, locale, countryNames]
  );
  const {
    past,
    plans,
    tripGroups,
    countryPins,
    visitedCountries,
    plannedCountries,
    countries: rankedCountries,
  } = model;
  // Include the original coordinates of pending picks when choosing an
  // initial tab. A manual tab selection always wins, even on an empty map.
  const defaultMode =
    (!hasPins(past) && hasPins(plans)) || (!past.trips.length && plans.trips.length)
      ? 'planned'
      : 'footprints';
  const groupFor = (id: string) =>
    id ? tripGroups.find((group) => group.trips.some((trip) => trip.id === id)) : undefined;
  const selectedGroup = groupFor(filters.tripId);
  if (filters.tripId && !selectedGroup && !waitingForTrips && !refreshingTrips) {
    setFilters({ ...filters, tripId: '' });
    setSelectedLeg(undefined);
    setSelectedKeys([]);
  }
  // A selected trip follows its actual dates, even if they changed during
  // a refresh or midnight passed while this view stayed open.
  const mode: MapMode = !selectedGroup
    ? (requested ?? defaultMode)
    : selectedGroup.planned
      ? 'planned'
      : requested === 'heat'
        ? 'heat'
        : 'footprints';
  const isOverview = mode === 'footprints' || mode === 'planned' || mode === 'heat';
  const showingPlans = mode === 'planned';
  const scope = showingPlans ? plans : past;
  const places = scope.places;
  const pins = useMemo(
    () => [...places, ...scope.reviewGroups.flatMap((g) => (g.pin ? [g.pin] : []))],
    [places, scope.reviewGroups]
  );
  const routeTrip =
    filters.route && isOverview && mode !== 'heat' && !denied
      ? selectedGroup?.trips.find((t) => t.id === filters.tripId)
      : undefined;
  const routeRead = useTripRoute(routeTrip?.id ?? '');
  const routeData = routeTrip && !queryAccessChanged(routeRead) ? routeRead.data : undefined;
  const dailyRoute = useMemo(
    () =>
      routeData && routeTrip
        ? filterRoute(routeData, filters, routeTrip.name, countryNames)
        : undefined,
    [routeData, routeTrip, filters, countryNames]
  );
  const staysOnly = !!routeData && !routeData.hasTransport && !!routeData.stays.length;
  const selectLeg = (id?: string) => {
    setSelectedKeys([]);
    setHovered(undefined);
    setSelectedLeg(id ? { id } : undefined);
    setCollapsed(false);
    setSheet(true);
  };
  const heatPoints = useMemo(() => past.places.filter((p) => p.weight > 0), [past]);
  const distanceKm = useMemo(
    () => computeMapStats(0, [], [], flightSegments).distanceKm,
    [flightSegments]
  );
  const localities = useMemo(
    () => [
      ...new Map(
        (isOverview ? places : countryPins).flatMap((p) =>
          p.records
            .filter((r) => r.place.level === 'locality')
            .map((r) => [r.place.id, r.place] as const)
        )
      ).values(),
    ],
    [isOverview, places, countryPins]
  );
  const openPlaces = (keys: string[]) => {
    setSelectedLeg(undefined);
    if (!keys.length) {
      setSelectedKeys([]);
      setHovered(undefined);
      return;
    }
    const targets = (isOverview ? pins : countryPins).filter((p) => keys.includes(p.key));
    const chosen = targets[0];
    if (!chosen) return;
    if (mode === 'countries') chooseMode(chosen.planned ? 'planned' : 'footprints');
    // A cluster in Countries can span both tabs. Select only the rows that
    // actually exist in the tab we are opening.
    setSelectedKeys(targets.filter((p) => p.planned === chosen.planned).map((p) => p.key));
    setHovered(undefined);
    setCollapsed(false);
    setSheet(true);
  };
  const modeMeta = {
    flights: {
      icon: Plane,
      title: t('flightTitle', { count: flightSegments.length }),
      description: t('flightDescription'),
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
    Exclude<MapMode, 'footprints' | 'planned' | 'heat'>,
    { icon: typeof Plane; title: string; description: string }
  >;
  const activeMeta = isOverview ? null : modeMeta[mode];
  const ActiveModeIcon = activeMeta?.icon;
  // The sheet title stays visible when selecting a marker scrolls its summary away.
  const sheetTitle =
    activeMeta?.title ??
    t(filters.filter === 'all' ? 'overviewTitle' : filterLabels[filters.filter]);
  const filtering = isOverview && (hasFilters(filters) || selectedYear !== null);

  // Warm the same chunk as next/dynamic while waiting for the data. Keep the
  // canvas unmounted so no layer, tile or photo requests start speculatively.
  const waitingForData = waitingForTrips || loadingLayer;
  useEffect(() => {
    if (!waitingForData) return;
    void import('./TripMapCanvas').catch(() => {
      // A missed warm-up is retried by next/dynamic when the canvas mounts.
    });
  }, [waitingForData]);

  if (layers.some(queryRequiresLogin)) return <MapSignIn />;
  if (denied) return <QueryStatus query={{ ...query, data: undefined }} />;
  if (waitingForTrips)
    return <MapSkeleton step={query.data === undefined ? 'loadingData' : 'loadingTrips'} />;

  if (error) {
    return <div className="container mx-auto px-4 py-10 text-center text-destructive">{error}</div>;
  }

  if (!opened && !loadingLayer && query.data !== undefined) setOpened(true);
  return (
    <MapLayout
      query={query}
      loadingLayer={loadingLayer}
      toolbar={
        <MapToolbar
          countryNames={countryNames}
          mode={mode}
          year={selectedYear}
          years={years}
          routeActive={filters.route}
          staysOnly={staysOnly}
          toggleRoute={() => {
            // Routes use the same footprint/plan pins and respect active filters.
            const next = !isOverview ? defaultMode : showingPlans ? 'planned' : 'footprints';
            chooseMode(next);
            setFilters({ ...filters, route: !filters.route });
          }}
          changeMode={chooseMode}
          changeYear={(year) => {
            if (listPanel.current) listPanel.current.scrollTop = 0;
            setSelectedYear(year);
            setFiltersOpen(false);
            setFilters(defaultFilters);
            setHovered(undefined);
            setSheet(true);
            setSelectedKeys([]);
            if (mode === 'footprints' || mode === 'planned') setRequested(null);
            setSelectedLeg(undefined);
            setSelectedFlightKey(null);
            setActivePin(null);
          }}
        />
      }
    >
      {/* A definite flex basis keeps a long list from sizing the map. Allow
          the page to grow when enlarged text wraps the toolbar. */}
      <div
        className={
          'grid min-h-0 flex-[1_0_max(360px,20rem)] gap-2 lg:min-h-[380px] lg:gap-4 lg:grid-rows-1 ' +
          (sheet
            ? 'max-lg:grid-rows-[minmax(186px,48%)_minmax(0,1fr)] '
            : 'max-lg:grid-rows-[minmax(186px,1fr)_auto] ') +
          (collapsed
            ? 'lg:grid-cols-1 lg:[&>aside]:hidden'
            : 'lg:grid-cols-[minmax(0,1fr)_316px] xl:grid-cols-[minmax(0,1fr)_340px]')
        }
      >
        <aside className="order-2 flex min-h-0 min-w-0 flex-col overflow-hidden rounded-t-2xl border bg-card shadow-sm [container-type:inline-size] [overflow-wrap:anywhere] lg:rounded-2xl">
          <button
            type="button"
            aria-expanded={sheet}
            aria-controls="map-list"
            onClick={() => setSheet(!sheet)}
            className="flex min-h-11 shrink-0 items-center justify-between gap-2 border-b px-[min(1rem,4vw)] text-left text-sm font-semibold focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring lg:hidden"
          >
            <span>{filtering ? t('filtering') + ' · ' + sheetTitle : sheetTitle}</span>
            <span
              aria-hidden
              className="h-1 w-10 rounded-full bg-muted-foreground/40 [@container(max-width:18rem)]:hidden"
            />
            <span className="flex items-center gap-1 text-xs text-muted-foreground">
              <span className="[@container(max-width:18rem)]:sr-only">
                {t(sheet ? 'hideList' : 'showList')}
              </span>
              {sheet ? <ChevronDown className="size-4" /> : <ChevronUp className="size-4" />}
            </span>
          </button>
          <div
            ref={listPanel}
            id="map-list"
            className={
              'min-h-0 flex-1 overflow-y-auto overscroll-contain [overflow-anchor:none] ' +
              (sheet ? '' : 'max-lg:hidden')
            }
          >
            {activeMeta && ActiveModeIcon ? (
              <>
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
                            {distanceKm.toLocaleString(locale === 'jp' ? 'ja' : locale)} km
                          </span>
                        )}
                        {mode === 'countries' && plannedCountries.size > 0 && (
                          <span className="ml-2 text-sm font-medium text-muted-foreground">
                            {t('statPlannedCountries', { count: plannedCountries.size })}
                          </span>
                        )}
                      </h2>
                      <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                        {activeMeta.description}
                      </p>
                    </div>
                  </div>
                </div>

                <div className="p-3">
                  {mode === 'countries' ? (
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
                                  <span className="shrink-0 text-xl">
                                    {countryCodeToFlag(c.code)}
                                  </span>
                                  <span className="min-w-0">
                                    <span className="block truncate font-medium">
                                      {regionLabel(c.code, countryNames)}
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
                              {c.returnTrips > 0 && (
                                <button
                                  type="button"
                                  className="flex min-h-11 w-full items-center justify-between gap-2 rounded-lg px-2.5 text-left text-xs font-medium text-primary hover:bg-muted"
                                  onClick={() => openPlaces(c.returnKeys)}
                                >
                                  <span className="sr-only">
                                    {regionLabel(c.code, countryNames)}
                                  </span>
                                  <span className="ml-8 border-b border-dashed">
                                    {t('plannedTrips', { count: c.returnTrips })}
                                  </span>
                                  <ChevronRight className="size-4 shrink-0" aria-hidden />
                                </button>
                              )}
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
                                  setSelectedFlightKey((current) =>
                                    current === s.key ? null : s.key
                                  )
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
              </>
            ) : (
              <FootprintList
                scope={scope}
                records={model.records}
                regions={model.regions}
                tripGroups={tripGroups}
                names={countryNames}
                planned={showingPlans}
                heat={mode === 'heat'}
                year={selectedYear}
                filters={filters}
                filtersOpen={filtersOpen}
                onFiltersOpenChange={setFiltersOpen}
                staysOnly={staysOnly}
                routePanel={
                  <RoutePanel
                    key={filters.tripId}
                    tripId={filters.tripId}
                    route={dailyRoute}
                    selection={selectedLeg}
                    onSelect={selectLeg}
                    error={routeRead.isError || !routeTrip}
                    offline={!online}
                    retry={() => void routeRead.refetch()}
                    filtered={
                      !!(filters.search.trim() || filters.filter !== 'all' || filters.region)
                    }
                  />
                }
                onFilters={(next) => {
                  setSelectedLeg(undefined);
                  setSelectedKeys([]);
                  setHovered(undefined);
                  setFilters(next);
                  const nextGroup = next.tripId !== filters.tripId && groupFor(next.tripId);
                  if (nextGroup && nextGroup.planned !== showingPlans) setFiltersOpen(false);
                  setRequested(mode);
                }}
                hovered={hovered}
                onHover={setHovered}
                selectedKeys={selectedKeys}
                onSelect={(keys) => {
                  setSelectedLeg(undefined);
                  setSelectedKeys(keys);
                }}
                onFlights={() => chooseMode('flights')}
              />
            )}
          </div>
        </aside>
        <div className="relative order-1 h-full min-h-0 min-w-0 overflow-hidden rounded-2xl border bg-muted transition-none">
          <TripMapCanvas
            mode={mode}
            places={isOverview ? pins : mode === 'countries' ? countryPins : []}
            selectedKeys={selectedKeys}
            localities={localities}
            singleTrip={isOverview && !!filters.tripId}
            dailyRoute={dailyRoute}
            selectedLeg={selectedLeg?.id}
            onLegSelect={selectLeg}
            hoveredPlace={hovered}
            onHoverPlace={isOverview ? setHovered : undefined}
            onSelectPlaces={isOverview || mode === 'countries' ? openPlaces : undefined}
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
