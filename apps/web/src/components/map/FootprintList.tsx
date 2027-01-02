'use client';

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import {
  ArrowDown,
  ChevronDown,
  ChevronRight,
  MapPin,
  Plane,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Link } from '@/i18n/navigation';
import { ROUTES } from '@/constants/routes';
import { cn } from '@/lib/utils';
import {
  areaLabel,
  label,
  regionLabel,
  tripCounts,
  type FootprintOptions,
  type FootprintScope,
  type TripGroup,
  type Observation,
  type PlaceFilter,
  type SortPlaces,
} from '@/lib/places/footprints';
import { findArea } from '@/lib/places/areaSearch';
import { FootprintDetails, kindMessage, TripLink, tripPeriod } from './FootprintDetails';
import { footprintRows, type FootprintRow } from './footprintRows';
import { ReviewQueue } from './ReviewQueue';
import { countryCodeToFlag } from './country';

export type RailFilters = Pick<FootprintOptions, 'sort' | 'filter' | 'search' | 'tripId'> & {
  region: string;
  route: boolean;
};
export const defaultFilters: RailFilters = {
  sort: 'recent',
  filter: 'all',
  search: '',
  tripId: '',
  region: '',
  route: false,
};

interface ListProps {
  scope: FootprintScope;
  records: Observation[];
  regions?: string[];
  tripGroups: TripGroup[];
  names: Intl.DisplayNames | null;
  planned: boolean;
  heat: boolean;
  year: number | null;
  filters: RailFilters;
  filtersOpen: boolean;
  onFiltersOpenChange: (open: boolean) => void;
  routePanel?: React.ReactNode;
  staysOnly?: boolean;
  onFilters: (next: RailFilters) => void;
  selectedKeys: string[];
  hovered?: string;
  onHover: (key?: string) => void;
  onSelect: (keys: string[]) => void;
  onFlights: () => void;
}

export const filterLabels = {
  cities: 'cityFilter',
  towns: 'townFilter',
  airports: 'airportFilter',
  sights: 'sightFilter',
} as const;

export function hasFilters(filters: RailFilters) {
  return !!(filters.search.trim() || filters.tripId || filters.region || filters.filter !== 'all');
}

const control =
  'min-h-11 min-w-0 w-full rounded-lg border bg-background px-2 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-ring';
function Filters({
  filters,
  filtersOpen: open,
  onFiltersOpenChange: setOpen,
  onFilters,
  tripGroups,
  names,
  records,
  regions,
  routePanel,
  staysOnly,
  heat,
}: Pick<
  ListProps,
  | 'filters'
  | 'filtersOpen'
  | 'onFiltersOpenChange'
  | 'onFilters'
  | 'tripGroups'
  | 'names'
  | 'records'
  | 'regions'
  | 'routePanel'
  | 'staysOnly'
  | 'heat'
>) {
  const locale = useLocale();
  const countries = (regions ?? [...new Set(records.map((r) => r.place.countryCode))])
    .map((code) => ({ code, name: regionLabel(code, names) }))
    .sort((a, b) => a.name.localeCompare(b.name, locale === 'jp' ? 'ja' : locale));
  const t = useTranslations('map');
  const toggle = useRef<HTMLButtonElement>(null);
  const patch = (change: Partial<RailFilters>) => onFilters({ ...filters, ...change });
  const active = hasFilters(filters) || filters.sort !== 'recent';
  const tripChoice = useRef<HTMLSelectElement>(null);
  const hasTrips = tripGroups.some((group) => group.trips.length);
  useLayoutEffect(() => {
    if (!filters.route) return;
    const frame = requestAnimationFrame(() => {
      const choice = tripChoice.current;
      if (choice) revealDetails(choice.parentElement);
    });
    return () => cancelAnimationFrame(frame);
  }, [filters.route]);
  const selectTrip = (
    <select
      id={filters.route ? 'map-route-trip' : undefined}
      ref={tripChoice}
      aria-label={t('chooseTrip')}
      value={filters.tripId}
      onChange={(e) => patch({ tripId: e.target.value })}
      className={control}
    >
      <option value="">{t(filters.route ? 'routeChooseTrip' : 'allTrips')}</option>
      {tripGroups.map(({ planned, trips }) =>
        trips.length ? (
          <optgroup
            key={String(planned)}
            label={t(planned ? 'plannedTrips' : 'startedTrips', { count: trips.length })}
          >
            {trips.map((trip) => (
              <option key={trip.id} value={trip.id}>
                {tripPeriod(trip, t('undated'))} · {trip.name}
              </option>
            ))}
          </optgroup>
        ) : null
      )}
    </select>
  );
  return (
    <div className="space-y-2">
      {!heat && (filters.tripId || filters.route) && (
        <div className="rounded-lg border px-2 text-sm">
          <label className="flex min-h-11 cursor-pointer items-center gap-2">
            <input
              type="checkbox"
              className="size-4 accent-primary"
              checked={filters.route}
              onChange={(e) => patch({ route: e.target.checked })}
            />
            {t(staysOnly ? 'showStayOrder' : 'routeToggle')}
          </label>
          {filters.route && (
            <div className="space-y-1.5 pb-2">
              {hasTrips && selectTrip}
              {!filters.tripId ? (
                <p role="status" className="text-xs leading-relaxed text-muted-foreground">
                  {t(!hasTrips ? 'noRouteTrips' : 'routeHelp')}
                </p>
              ) : (
                routePanel
              )}
            </div>
          )}
        </div>
      )}
      <div className="flex items-center gap-1.5">
        <label className="relative min-w-0 flex-1">
          <Search
            aria-hidden
            className="pointer-events-none absolute top-3.5 left-3 size-4 text-muted-foreground"
          />
          <input
            className={cn(control, 'pl-9 text-base placeholder:text-muted-foreground lg:text-sm')}
            type="search"
            aria-label={t('searchPlaces')}
            placeholder={t('searchPlacesExample')}
            value={filters.search}
            onChange={(event) => patch({ search: event.target.value })}
          />
        </label>
        <Button
          type="button"
          ref={toggle}
          variant={active ? 'default' : 'outline'}
          className="size-11 shrink-0"
          aria-expanded={open}
          aria-label={t('sortPlaces') + ' · ' + t('chooseTrip') + ' · ' + t('placeType')}
          onClick={() => setOpen(!open)}
        >
          <SlidersHorizontal aria-hidden />
        </Button>
      </div>
      {open && (
        <div className="space-y-2">
          {!filters.route && selectTrip}
          <select
            aria-label={t('chooseRegion')}
            value={filters.region}
            onChange={(e) => patch({ region: e.target.value })}
            className={control}
          >
            <option value="">{t('anyRegion')}</option>
            {countries.map(({ code, name }) => (
              <option key={code} value={code}>
                {name}
              </option>
            ))}
          </select>
          <div className="grid grid-cols-2 gap-1.5">
            <select
              className={control}
              aria-label={t('sortPlaces')}
              value={filters.sort}
              onChange={(e) => patch({ sort: e.target.value as SortPlaces })}
            >
              <option value="recent">{t('recent')}</option>
              <option value="days">{t('days')}</option>
              <option value="name">{t('nameOrder')}</option>
            </select>
            <select
              className={control}
              aria-label={t('placeType')}
              value={filters.filter}
              onChange={(e) => patch({ filter: e.target.value as PlaceFilter })}
            >
              <option value="all">{t('allKinds')}</option>
              <option value="cities">{t('cityFilter')}</option>
              <option value="towns">{t('townFilter')}</option>
              <option value="airports">{t('airportFilter')}</option>
              <option value="sights">{t('sightFilter')}</option>
            </select>
          </div>
        </div>
      )}
      {active && (
        <button
          className="flex min-h-10 w-full items-center justify-between gap-2 rounded-lg bg-primary/10 px-2 text-left text-xs text-foreground"
          type="button"
          aria-label={t('resetFilters')}
          onClick={() => {
            setOpen(false);
            onFilters(defaultFilters);
            toggle.current?.focus();
          }}
        >
          <span className="min-w-0 truncate">
            {[
              tripGroups.flatMap((group) => group.trips).find((trip) => trip.id === filters.tripId)
                ?.name,
              filters.region && regionLabel(filters.region, names),
              filters.filter !== 'all' && t(filterLabels[filters.filter]),
              filters.search.trim(),
              filters.sort !== 'recent' && t(filters.sort === 'days' ? 'days' : 'nameOrder'),
            ]
              .filter(Boolean)
              .join(' · ')}
          </span>
          <X className="size-4 shrink-0" aria-hidden />
        </button>
      )}
    </div>
  );
}
// Scroll just the list. Scrolling the button into view can leave its newly
// expanded stays below the sheet or push the map itself off the screen.
function revealDetails(block?: HTMLElement | null) {
  const panel = block?.closest<HTMLElement>('#map-list');
  if (!block || !panel) return;
  const frame = panel.getBoundingClientRect();
  const item = block.getBoundingClientRect();
  const top = item.top - frame.top - 8;
  const bottom = item.bottom - frame.bottom + 8;
  if (top < 0) panel.scrollTop += top;
  else if (bottom > 0) panel.scrollTop += Math.min(top, bottom);
}

export default function FootprintList(props: ListProps) {
  const {
    scope,
    records,
    names,
    planned,
    heat,
    year,
    tripGroups,
    selectedKeys,
    onSelect,
    onHover,
    hovered,
    filters,
    onFlights,
  } = props;
  const { places, trips, review, missing, days, cities, stays } = scope;
  const pendingOnly = !places.length && review.length > 0;
  const locale = useLocale();
  const t = useTranslations('map');
  const list = useRef<HTMLElement>(null);
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const [opened, setOpened] = useState<Set<string>>(new Set());
  const otherAreas = t('otherAreas');
  const groups = useMemo(
    () => footprintRows(places, { sort: filters.sort, locale, countries: names }, otherAreas),
    [places, filters.sort, locale, names, otherAreas]
  );
  useLayoutEffect(() => {
    // A second click on the same marker must reveal it again after scrolling
    // the rail away or hiding the sheet. Only selection actions replace the array.
    if (!selectedKeys.length) return;
    const row = list.current?.querySelector<HTMLElement>('[data-active="true"]');
    const block = row?.parentElement;
    if (!block) return;
    revealDetails(block);
    // WebKit can clamp scrollTop to the old range in the same layout pass
    // that unhides the sheet and expands a previously collapsed country.
    const frame = requestAnimationFrame(() => revealDetails(block));
    return () => cancelAnimationFrame(frame);
  }, [selectedKeys]);
  useEffect(() => {
    const panel = list.current;
    if (!panel) return;
    // A native details toggle does not bubble. Wait for the timeline to mount
    // its days before measuring, and keep the map stationary.
    function onToggle(event: Event) {
      const block = event.target;
      if (block instanceof HTMLDetailsElement && block.open) {
        requestAnimationFrame(() => {
          if (!block.open) return;
          // Selecting a pin or route opens the enclosing details. Reveal the
          // selected row, or scrolling the whole list hides later movements.
          const active = block.querySelector<HTMLElement>('[data-active="true"]');
          // A mixed cluster already revealed its first confirmed row.
          if (
            active &&
            block.id === 'map-review' &&
            panel?.querySelector('[data-active="true"]') !== active
          )
            return;
          revealDetails(active?.parentElement ?? block);
        });
      }
    }
    panel.addEventListener('toggle', onToggle, true);
    return () => panel.removeEventListener('toggle', onToggle, true);
  }, []);
  function count({ pins, weight }: FootprintRow) {
    const { visit, transfer, flight } = tripCounts(pins);
    return [
      visit && weight && t('groupCount', { trips: visit, days: weight }),
      visit && !weight && t('tripCount', { count: visit }),
      !visit && weight && t('heatVisits', { count: weight }),
      transfer && t('transferCount', { count: transfer }),
      flight && t('flightOnlyCount', { count: flight }),
    ]
      .filter(Boolean)
      .join(' · ');
  }
  const filtered = hasFilters(filters);
  const emptyArea = !trips.length && findArea(filters.search);
  const visitedRegions = groups.filter((row) => row.pins.some((pin) => pin.tripIds.length)).length;
  const passagesOnly = !!places.length && !visitedRegions;
  const activityPlaces = useMemo(() => {
    if (filters.filter !== 'all' || !filters.search.trim()) return 0;
    // A regional pin can contain several venues, each visited on multiple trips.
    const ids = new Set<string>();
    for (const pin of places) {
      for (const record of pin.records) {
        if (record.source !== 'activity') return 0;
        ids.add(record.place.id);
      }
    }
    return ids.size;
  }, [places, filters.filter, filters.search]);
  const showMatches = filters.filter !== 'all' || passagesOnly || activityPlaces > 0;
  function summary() {
    if (pendingOnly) return t(planned ? 'pendingPlans' : 'pendingPast', { trips: trips.length });
    if (showMatches) {
      const counts = { trips: trips.length, places: activityPlaces || places.length };
      return filters.filter === 'airports'
        ? t(planned ? 'plannedAirports' : 'pastAirports', counts)
        : t(planned ? 'plannedMatches' : 'pastMatches', counts);
    }
    return t(planned ? 'plannedSummary' : 'pastSummary', { trips: trips.length, cities, stays });
  }
  function buttonForPin(row: FootprintRow, flag: boolean) {
    const {
      pins: [pin],
      name: title,
      region,
    } = row;
    const selected = selectedKeys.includes(pin.key);
    const open = selected && selectedKeys.length === 1;
    const children =
      open || filters.filter !== 'all'
        ? []
        : [
            ...new Set(
              pin.records
                .flatMap((r) => [areaLabel(r, locale), label(r.place, locale)])
                .filter((name) => name && name !== pin.name)
            ),
          ];
    const showType =
      filters.filter !== 'airports' && (pin.level === 'poi' || pin.level === 'locality');
    const areas =
      filters.filter !== 'all' && !open
        ? [...new Set(pin.records.map((r) => areaLabel(r, locale)).filter(Boolean))].join(' · ')
        : '';

    return (
      <div key={pin.key} className="min-w-0">
        <button
          type="button"
          data-place={pin.key}
          data-active={selected}
          className={cn(
            'flex min-h-12 w-full items-center gap-2 rounded-xl px-2 py-2 text-left transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring',
            flag && 'bg-muted/60',
            hovered === pin.key && 'bg-accent ring-1 ring-primary',
            selected && 'bg-primary/10 text-foreground'
          )}
          aria-expanded={open}
          onMouseEnter={() => onHover(pin.key)}
          onMouseLeave={() => onHover()}
          onFocus={() => onHover(pin.key)}
          onBlur={() => onHover()}
          onClick={() => onSelect(open ? [] : [pin.key])}
        >
          {!flag ? (
            <MapPin
              aria-hidden
              className="size-4 shrink-0 text-primary [@container(max-width:18rem)]:hidden"
            />
          ) : (
            <span aria-hidden>{countryCodeToFlag(pin.countryCode)}</span>
          )}
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold">
              {title}
              {region && (
                <span className="ml-1.5 text-xs font-normal text-muted-foreground">{region}</span>
              )}
            </span>
            {children.length > 0 && (
              <span className="block text-xs leading-relaxed text-muted-foreground">
                {t('groupContains', { places: children.slice(0, 4).join(' · ') })}
                {children.length > 4 && ' +' + (children.length - 4)}
              </span>
            )}
            <span className="block text-xs leading-relaxed text-muted-foreground">
              {[
                showType ? t(kindMessage[pin.records[0].place.type]) : null,
                areas,
                count(row),
                pin.tripIds.length > 0 &&
                  pin.stays.length > 1 &&
                  t('stayCount', { count: pin.stays.length }),
              ]
                .filter(Boolean)
                .join(' · ')}
            </span>
          </span>
          <ChevronRight
            className={cn('size-4 shrink-0 text-muted-foreground', open && 'rotate-90')}
            aria-hidden
          />
        </button>
        {open && <FootprintDetails pin={pin} trips={trips} records={records} />}
      </div>
    );
  }
  function renderRow(row: FootprintRow, flag = false): React.ReactNode {
    const { key: id, name: title, pins: rows, children } = row;
    if (!children) return buttonForPin(row, flag);
    const active = rows.some((p) => selectedKeys.includes(p.key));
    const show =
      active || (flag ? !closed.has(id) : opened.has(id) || (!closed.has(id) && filtered));
    const preview =
      flag || show
        ? ''
        : rows
            .filter((r) => r.level === 'city')
            .map((r) => r.name)
            .join(' · ');
    return (
      <div key={id} className="min-w-0">
        <button
          type="button"
          data-group={id}
          className={cn(
            'flex min-h-11 w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring',
            flag ? 'bg-muted/65 font-semibold' : 'font-medium',
            !flag && active && 'bg-primary/10 text-primary',
            !show && rows.some((row) => row.key === hovered) && 'bg-accent ring-1 ring-primary'
          )}
          aria-expanded={show}
          onClick={() => {
            const focus =
              !flag &&
              !(
                rows.length === selectedKeys.length &&
                rows.every((p) => selectedKeys.includes(p.key))
              );
            if (focus) onSelect(rows.map((pin) => pin.key));
            else if (active) onSelect([]);
            const collapse = show && !focus;
            const next = new Set(closed);
            if (collapse) next.add(id);
            else next.delete(id);
            setClosed(next);
            if (!flag) {
              const expanded = new Set(opened);
              if (collapse) expanded.delete(id);
              else expanded.add(id);
              setOpened(expanded);
            }
          }}
        >
          {flag && <span aria-hidden>{countryCodeToFlag(rows[0].countryCode)}</span>}
          <span className="min-w-0 flex-1 text-sm">
            {title}
            {preview && (
              <span className="block truncate text-xs text-muted-foreground">{preview}</span>
            )}
          </span>
          <span className="max-w-[58%] text-right text-xs leading-relaxed text-muted-foreground">
            {count(row)}
          </span>
          <ChevronDown
            className={cn('size-4 shrink-0 text-muted-foreground', !show && '-rotate-90')}
            aria-hidden
          />
        </button>
        {show && (
          <div className="ml-2 space-y-0.5 border-l pl-1.5 [@container(max-width:18rem)]:ml-0 [@container(max-width:18rem)]:pl-[6px]">
            {children.map((child) => renderRow(child))}
          </div>
        )}
      </div>
    );
  }
  const folded =
    groups.length > 0 && groups.every(({ key }) => closed.has(key)) && !selectedKeys.length;
  return (
    <section
      ref={list}
      className="min-w-0 space-y-2.5 p-3 [overflow-wrap:anywhere] lg:p-4 [@container(max-width:18rem)]:p-[10px]"
      aria-label={t('overviewTitle')}
    >
      <div aria-live="polite" aria-atomic="true" className="space-y-1.5">
        {(filtered || year !== null) && (
          <p className="hidden flex-wrap items-center gap-1.5 text-xs font-medium lg:flex">
            <span className="rounded-md bg-primary/15 px-2 py-1 text-foreground">
              {t('filtering')}
            </span>
            {[year, filters.filter !== 'all' && t(filterLabels[filters.filter])]
              .filter(Boolean)
              .join(' · ')}
          </p>
        )}
        <h2 className="text-base leading-snug font-semibold tracking-tight">{summary()}</h2>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
          {(pendingOnly || !showMatches || days > 0) && (
            <span className="rounded-md bg-primary/10 px-2 py-1 font-medium text-foreground">
              {pendingOnly
                ? t('pendingDays', { count: review.filter((r) => r.source === 'day').length })
                : t('heatVisits', { count: days })}
            </span>
          )}
          <span className="text-muted-foreground">
            {pendingOnly
              ? t('pendingPins', { count: scope.reviewGroups.filter((g) => g.pin).length })
              : showMatches
                ? t('matchingRegions', { count: groups.length })
                : t('regions', { count: visitedRegions })}
          </span>
          {!pendingOnly && review.length > 0 && (
            <button
              type="button"
              className="inline-flex min-h-10 items-center gap-1 rounded-md px-1 font-medium text-primary hover:underline"
              aria-controls="map-review"
              onClick={() => {
                const queue = list.current?.querySelector<HTMLDetailsElement>('#map-review');
                if (!queue) return;
                queue.open = true;
                queue.querySelector('summary')?.focus({ preventScroll: true });
                revealDetails(queue);
              }}
            >
              {t('reviewJump', { count: review.length })}
              <ArrowDown aria-hidden className="size-3.5" />
            </button>
          )}
        </div>
      </div>
      {scope.airportGaps.map(({ code, total, matched, missing }) => (
        <p key={code} className="text-xs leading-relaxed text-muted-foreground">
          {t('airportGap', { region: regionLabel(code, names), total, matched, missing })}
        </p>
      ))}
      {passagesOnly && filters.filter !== 'airports' && (
        <p className="text-xs leading-relaxed text-muted-foreground">{t('passageHint')}</p>
      )}
      {heat && (
        <p className="text-xs leading-relaxed text-muted-foreground">
          {t(days ? 'heatRule' : review.length ? 'heatPending' : 'heatEmpty')}
        </p>
      )}
      <Filters {...props} />
      <div className="flex flex-wrap items-start justify-between gap-x-1 text-xs">
        <details className="min-w-0 flex-1 text-muted-foreground open:basis-full">
          <summary className="min-h-10 cursor-pointer content-center font-medium focus-visible:ring-2 focus-visible:ring-ring">
            {t('countRules')}
          </summary>
          <div className="space-y-1 rounded-lg bg-muted/50 px-3 py-2 leading-relaxed">
            {filters.filter === 'airports' && <p>{t('airportFilterHint')}</p>}
            <p>{t('placeCountHint')}</p>
            {(!passagesOnly || filters.filter === 'airports') && <p>{t('passageHint')}</p>}
            <p>
              {t(filtered ? 'filteredTripScope' : 'tripScope', {
                count: tripGroups.reduce((n, group) => n + group.matches, 0),
              })}
            </p>
            <p className="font-medium text-foreground">
              {tripGroups
                .map((group) =>
                  t(group.planned ? 'plannedTrips' : 'startedTrips', { count: group.matches })
                )
                .join(' · ')}
            </p>
            <p>{year === null ? t('tripDatesAll') : t('tripDatesYear', { year })}</p>
          </div>
        </details>
        {selectedKeys.length > 0 ? (
          <button
            className="min-h-10 rounded-lg px-1 font-medium text-primary"
            type="button"
            onClick={() => onSelect([])}
          >
            {t('clearPlace')}
          </button>
        ) : (
          !!groups.length && (
            <button
              type="button"
              className="min-h-10 rounded-lg px-1 font-medium text-primary"
              onClick={() => {
                const provinces = groups.flatMap((group) =>
                  (group.children ?? []).filter((child) => child.children).map((child) => child.key)
                );
                setClosed(new Set(folded ? [] : [...groups.map(({ key }) => key), ...provinces]));
                setOpened(new Set(folded ? provinces : []));
              }}
            >
              {t(folded ? 'showAllGroups' : 'hideAllGroups')}
            </button>
          )
        )}
      </div>
      {selectedKeys.length > 1 && (
        <p className="text-xs font-medium text-primary">
          {t('nearby', { count: selectedKeys.length })}
        </p>
      )}
      <div className="space-y-2">{groups.map((row) => renderRow(row, true))}</div>
      {!trips.length && (
        <p className="py-2 text-sm text-muted-foreground">
          {emptyArea
            ? t('noAreaResults', { name: label(emptyArea, locale) })
            : t(filtered ? 'noResults' : 'noPlaces')}
        </p>
      )}
      {!!review.length && (
        <ReviewQueue
          groups={scope.reviewGroups}
          count={review.length}
          trips={trips}
          selectedKeys={selectedKeys}
          onSelect={onSelect}
          onHover={onHover}
          hovered={hovered}
        />
      )}
      {!!missing.length && (
        <details open={!places.length} className="text-sm">
          <summary className="min-h-11 cursor-pointer content-center font-medium text-muted-foreground">
            {t('noCoordinates', { count: missing.length })}
          </summary>
          <ul>
            {missing.map((trip) => (
              <li key={trip.id}>
                <TripLink trip={trip} />
              </li>
            ))}
          </ul>
        </details>
      )}
      {!places.length && !review.length && !filtered && (
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline">
            <Link href={ROUTES.TRIPS}>{t('openTrips')}</Link>
          </Button>
          <Button type="button" variant="outline" onClick={onFlights}>
            <Plane aria-hidden />
            {t('modeFlights')}
          </Button>
        </div>
      )}
    </section>
  );
}
