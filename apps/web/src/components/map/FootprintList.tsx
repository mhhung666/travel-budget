'use client';
import { useTranslations } from 'next-intl';
import { ChevronRight, MapPin, Plane, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Link } from '@/i18n/navigation';
import { ROUTES } from '@/constants/routes';
import type { MapPlace } from '@travel-budget/companion';
import type { TripWithMembers } from '@/types';

export default function FootprintList({
  places,
  selectedKeys,
  onSelect,
  trips,
  planned,
  onFlights,
  names,
}: {
  places: MapPlace[];
  selectedKeys: string[];
  onSelect: (keys: string[]) => void;
  trips: TripWithMembers[];
  planned: boolean;
  onFlights: () => void;
  names: Intl.DisplayNames | null;
}) {
  const t = useTranslations('map');
  const focus = places.filter((p) => selectedKeys.includes(p.key));
  const visible = focus.length ? focus : places;
  const countryCount = new Set(places.map((p) => p.countryCode).filter(Boolean)).size;
  const title =
    focus.length === 1
      ? focus[0].name || t('unnamed')
      : focus.length
        ? t('nearby', { count: focus.length })
        : t(planned ? 'plannedSummary' : 'pastSummary', {
            trips: trips.length,
            places: places.length,
          });
  return (
    <section className="flex min-w-0 flex-col gap-3 lg:max-h-full" aria-label={t('overviewTitle')}>
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <h2 className="text-lg leading-snug font-semibold wrap-anywhere" aria-live="polite">
            {title}
          </h2>
          {countryCount > 0 && (
            <p className="mt-1 text-xs text-muted-foreground">
              {focus.length === 1 && focus[0].countryCode
                ? (names?.of(focus[0].countryCode) ?? focus[0].countryCode)
                : t('regions', { count: countryCount })}
            </p>
          )}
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
      {!places.length ? (
        <div className="space-y-3">
          <Button asChild variant="outline">
            <Link href={ROUTES.TRIPS}>{t('openTrips')}</Link>
          </Button>
          <Button onClick={onFlights} variant="ghost">
            <Plane />
            {t('modeFlights')}
          </Button>
        </div>
      ) : (
        <ul className="min-h-0 divide-y divide-border/70 lg:overflow-y-auto">
          {visible.map((p) => (
            <li key={p.key}>
              <button
                type="button"
                className="flex min-h-13 w-full items-center gap-3 rounded-lg py-2 pr-1 text-left hover:bg-muted/60"
                onClick={() => onSelect([p.key])}
              >
                <span className="grid size-9 shrink-0 place-items-center rounded-full bg-primary/8 text-primary">
                  <MapPin className="size-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">
                    {p.name || t('unnamed')}
                  </span>
                  {p.countryCode && names?.of(p.countryCode) !== p.name && (
                    <span className="block truncate text-xs text-muted-foreground">
                      {names?.of(p.countryCode) ?? p.countryCode}
                    </span>
                  )}
                </span>
                {p.tripIds.length > 1 && (
                  <span className="text-xs font-medium text-primary">
                    {t('tripCount', { count: p.tripIds.length })}
                  </span>
                )}
                <ChevronRight className="size-4 text-muted-foreground" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
