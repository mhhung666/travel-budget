'use client';
import { useTranslations } from 'next-intl';
import { ChevronRight, MapPin, Plane, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Link } from '@/i18n/navigation';
import { ROUTES } from '@/constants/routes';
import type { MapPlace } from '@travel-budget/companion';
import type { TripWithMembers } from '@/types';
import type { PlaceHint } from './placeHints';

export function PlaceHintText({ hint }: { hint: PlaceHint }) {
  return (
    <span className="block w-full text-xs leading-relaxed text-muted-foreground">
      {hint.detail && <span className="block font-medium text-primary">{hint.detail}</span>}
      {hint.trips}
    </span>
  );
}

export default function FootprintList({
  places,
  hints,
  selectedKeys,
  onSelect,
  trips,
  totalTrips,
  year = null,
  planned,
  countryGroup = false,
  onFlights,
  names,
}: {
  places: MapPlace[];
  hints?: ReadonlyMap<string, PlaceHint>;
  selectedKeys: string[];
  onSelect: (keys: string[]) => void;
  trips: TripWithMembers[];
  totalTrips: number;
  year?: number | null;
  planned: boolean;
  countryGroup?: boolean;
  onFlights: () => void;
  names: Intl.DisplayNames | null;
}) {
  const t = useTranslations('map');
  const focus = places.filter((p) => selectedKeys.includes(p.key));
  const visible = focus.length ? focus : places;
  const focusedDetail = focus.length === 1 && hints?.get(focus[0].key)?.detail;
  const linked = new Set(places.flatMap((p) => p.tripIds));
  const missing = trips.filter((trip) => !linked.has(trip.id));
  const related =
    focus.length === 1
      ? trips
          .filter((trip) => focus[0].tripIds.includes(trip.id))
          .sort((a, b) => (b.start_date ?? '').localeCompare(a.start_date ?? ''))
      : [];
  const tripLink = (trip: TripWithMembers) => (
    <li key={trip.id}>
      <Link
        className="flex min-h-14 items-center gap-2 rounded-lg px-1 py-2 text-left hover:bg-muted/60"
        href={ROUTES.TRIP_DETAIL(trip.hash_code)}
      >
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold">{trip.name}</span>
          <span className="block text-xs text-muted-foreground">
            {trip.start_date || trip.end_date || t('undated')}
            {trip.start_date && trip.end_date && trip.end_date !== trip.start_date
              ? ' – ' + trip.end_date
              : ''}
          </span>
        </span>
        <ChevronRight className="size-4 text-muted-foreground" />
      </Link>
    </li>
  );
  const countryFor = (place: MapPlace) => {
    const code = place.countryCode;
    const country = code ? (names?.of(code) ?? code) : undefined;
    return country === place.name ? undefined : country;
  };
  const countries = new Set(visible.map((p) => p.countryCode).filter(Boolean));
  const countryCount = countries.size;
  const sameCountry =
    countryGroup && focus.length > 1 && countryCount === 1 && focus.every((p) => !!p.countryCode)
      ? focus[0].countryCode
      : undefined;
  const title =
    focus.length === 1
      ? focus[0].name || t('unnamed')
      : focus.length
        ? sameCountry
          ? (names?.of(sameCountry) ?? sameCountry)
          : t('nearby', { count: focus.length })
        : t(planned ? 'plannedSummary' : 'pastSummary', {
            trips: trips.length,
            places: places.length,
          });
  const detail =
    focus.length === 1
      ? countryFor(focus[0])
      : sameCountry
        ? t('countryCities', { count: focus.length })
        : countryCount
          ? t('regions', { count: countryCount })
          : undefined;
  return (
    <section
      className="min-w-0 space-y-3 [overflow-wrap:anywhere] lg:max-h-full lg:overflow-y-auto"
      aria-label={t('overviewTitle')}
    >
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1" aria-live="polite" aria-atomic="true">
          {!focus.length && totalTrips > 0 && (
            <div className="mb-1 text-xs leading-relaxed text-muted-foreground">
              <p>{t('tripScope', { count: totalTrips })}</p>
              <p>{year === null ? t('tripDatesAll') : t('tripDatesYear', { year })}</p>
            </div>
          )}
          <h2 className="text-lg leading-snug font-semibold">{title}</h2>
          {detail && <p className="mt-1 text-xs text-muted-foreground">{detail}</p>}
          {!focus.length && places.length > 0 && (
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              {t('placeCountHint')}
            </p>
          )}
          {focusedDetail && <p className="mt-1 text-sm">{focusedDetail}</p>}
        </div>
        {focus.length > 0 && (
          <Button
            size="icon"
            variant="ghost"
            aria-label={t('clearPlace')}
            onClick={() => onSelect([])}
          >
            <X />
          </Button>
        )}
      </div>
      {focus.length === 1 ? (
        <div>
          <p className="mb-1 text-xs font-medium text-primary">
            {related.length
              ? t(related.length > 1 && !planned ? 'revisited' : 'tripCount', {
                  count: related.length,
                })
              : t('unlinked')}
          </p>
          <ul className="divide-y divide-border/70">{related.map(tripLink)}</ul>
        </div>
      ) : !places.length ? (
        <div className="space-y-3">
          <ul className="divide-y divide-border/70">{missing.map(tripLink)}</ul>
          <Button asChild variant="outline">
            <Link href={ROUTES.TRIPS}>{t('openTrips')}</Link>
          </Button>
          <Button onClick={onFlights} variant="ghost">
            <Plane />
            {t('modeFlights')}
          </Button>
        </div>
      ) : (
        <ul className="divide-y divide-border/70">
          {visible.map((p) => {
            const country = countryFor(p);
            const hint = hints?.get(p.key);
            return (
              <li key={p.key}>
                <button
                  type="button"
                  className="flex min-h-13 w-full items-center gap-3 rounded-lg py-2 pr-1 text-left hover:bg-muted/60"
                  onClick={() => onSelect([p.key])}
                >
                  <span className="grid size-9 max-h-11 max-w-11 shrink-0 place-items-center rounded-full bg-primary/8 text-primary">
                    <MapPin className="size-4" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className={hint ? 'flex flex-wrap items-baseline gap-x-2' : 'block'}>
                      <span className="block truncate text-sm font-medium">
                        {p.name || t('unnamed')}
                      </span>
                      {country && (
                        <span className="block truncate text-xs text-muted-foreground">
                          {country}
                        </span>
                      )}
                    </span>
                    {hint && <PlaceHintText hint={hint} />}
                  </span>
                  {countryGroup && p.planned && (
                    <span className="text-xs text-muted-foreground">{t('countryPlanned')}</span>
                  )}
                  {p.tripIds.length > 1 && (
                    <span className="text-xs font-medium text-primary">
                      {t('tripCount', { count: p.tripIds.length })}
                    </span>
                  )}
                  <ChevronRight className="size-4 text-muted-foreground" />
                </button>
              </li>
            );
          })}
          {!focus.length && missing.length > 0 && (
            <li>
              <details className="py-2">
                <summary className="cursor-pointer py-1 text-xs text-muted-foreground">
                  {t('noCoordinates', { count: missing.length })}
                </summary>
                <ul>{missing.map(tripLink)}</ul>
              </details>
            </li>
          )}
        </ul>
      )}
    </section>
  );
}
