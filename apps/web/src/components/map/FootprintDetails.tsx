'use client';

import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { ChevronRight } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { ROUTES } from '@/constants/routes';
import { mapYears } from '@/lib/mapYears';
import {
  label,
  type FootprintPin,
  type Observation,
  type ReviewItem,
  type Stay,
} from '@/lib/places/footprints';
import type { TripWithMembers } from '@/types';
import type { PlaceType } from '@/types/common/location';

export const kindMessage = {
  country: 'kindRegion',
  admin1: 'kindRegion',
  city: 'kindCity',
  town: 'kindTown',
  district: 'kindDistrict',
  airport: 'kindAirport',
  water: 'kindWater',
  attraction: 'kindAttraction',
  poi: 'kindPoi',
} as const satisfies Record<PlaceType, string>;

export function tripPeriod(trip: TripWithMembers, undated: string) {
  const years = mapYears(trip.start_date, trip.end_date);
  return String(years.length > 1 ? years[0] + '–' + years.at(-1) : (years[0] ?? undated));
}

export function TripLink({ trip }: { trip: TripWithMembers }) {
  const t = useTranslations('map');
  return (
    <Link
      className="flex min-h-11 items-center gap-2 rounded-lg py-1.5 text-left hover:text-teal-800 dark:hover:text-teal-200 focus-visible:ring-2 focus-visible:ring-ring"
      href={ROUTES.TRIP_DETAIL(trip.hash_code)}
    >
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold">{trip.name}</span>
        <span className="block text-xs text-muted-foreground">
          {trip.start_date || trip.end_date || t('undated')}
          {trip.start_date && trip.end_date && trip.start_date !== trip.end_date
            ? ' – ' + trip.end_date
            : ''}
        </span>
      </span>
      <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
    </Link>
  );
}

function stayLabel(stay: Stay, t: ReturnType<typeof useTranslations<'map'>>) {
  const days = stay.start === stay.end ? String(stay.start) : stay.start + '–' + stay.end;
  return [stay.primary && t('mainDestination'), t('placeDays', { days })]
    .filter(Boolean)
    .join(' · ');
}

export function FootprintDetails({
  pin,
  trips,
  records,
}: {
  pin: FootprintPin;
  trips: TripWithMembers[];
  records: Observation[];
}) {
  const t = useTranslations('map');
  const locale = useLocale();
  const [opened, setOpened] = useState<Set<string>>(new Set());
  const related = trips
    .filter((tr) => pin.tripIds.includes(tr.id))
    .sort((a, b) =>
      (b.start_date ?? b.end_date ?? '').localeCompare(a.start_date ?? a.end_date ?? '')
    );
  return (
    <div className="mx-1 mb-2 rounded-xl border bg-background px-3 pb-1">
      {related.length > 1 && (
        <p className="pt-2 text-xs font-medium text-teal-800 dark:text-teal-200">
          {t(pin.planned ? 'tripCount' : 'revisited', { count: related.length })}
        </p>
      )}
      <ul className="divide-y divide-border">
        {related.map((trip) => {
          const visits = pin.records.filter((r) => r.tripId === trip.id);
          const places = new Map(visits.map((r) => [r.place.id, r.place]));
          const timeline = records
            .filter((r) => r.tripId === trip.id && r.source === 'day')
            .sort((a, b) => a.dayNumber! - b.dayNumber!);
          return (
            <li key={trip.id} className="py-1.5">
              <TripLink trip={trip} />
              <ul className="space-y-2 pb-1">
                {[...places.values()].map((p) => {
                  const stops = visits.filter((r) => r.place.id === p.id);
                  const stays = pin.stays.filter(
                    (s) => s.place.id === p.id && s.tripId === trip.id
                  );
                  const activity = stops.some((r) => r.source === 'activity');
                  const primary = stops.some((r) => r.source === 'destination');
                  return (
                    <li key={p.id} className="space-y-1 text-xs leading-relaxed">
                      {p.id !== pin.city?.id && (
                        <span className="flex flex-wrap items-center gap-1.5 font-medium">
                          {label(p, locale)}
                          <span className="rounded-md bg-muted px-1.5 py-0.5 text-muted-foreground">
                            {t(kindMessage[p.type])}
                          </span>
                        </span>
                      )}
                      <span className="flex flex-wrap gap-1 text-teal-800 dark:text-teal-200">
                        {primary && !stays.some((s) => s.primary) && (
                          <span>{t('mainDestination')}</span>
                        )}
                        {stays.map((stay) => (
                          <span
                            key={stay.start}
                            className="rounded-md bg-teal-50 dark:bg-teal-950 px-1.5 py-0.5"
                          >
                            {stayLabel(stay, t)}
                          </span>
                        ))}
                        {activity && (
                          <span className="rounded-md bg-muted px-1.5 py-0.5 text-muted-foreground">
                            {t('activityPin')}
                          </span>
                        )}
                      </span>
                    </li>
                  );
                })}
              </ul>
              {!!timeline.length && (
                <details
                  className="text-sm"
                  onToggle={(e) => {
                    const open = e.currentTarget.open;
                    setOpened((previous) => {
                      const ids = new Set(previous);
                      if (open) ids.add(trip.id);
                      else ids.delete(trip.id);
                      return ids;
                    });
                  }}
                >
                  <summary className="min-h-11 cursor-pointer content-center text-xs font-semibold text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring">
                    {t('timeline')}
                  </summary>
                  <ol className="mb-1 ml-1 space-y-1 border-l pl-3 text-xs">
                    {opened.has(trip.id) &&
                      timeline.map((r) => (
                        <li key={r.dayNumber} className="flex flex-wrap gap-x-2 py-1">
                          <span className="text-muted-foreground">
                            {t('placeDays', { days: String(r.dayNumber) })}
                          </span>
                          <span
                            className={
                              places.has(r.place.id)
                                ? 'font-semibold text-teal-800 dark:text-teal-200'
                                : ''
                            }
                          >
                            {label(r.place, locale)}
                          </span>
                          {r.place.level !== 'city' && (
                            <span className="text-muted-foreground">
                              {t(kindMessage[r.place.type])}
                            </span>
                          )}
                        </li>
                      ))}
                  </ol>
                </details>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function ReviewQueue({ items, trips }: { items: ReviewItem[]; trips: TripWithMembers[] }) {
  const t = useTranslations('map');
  return (
    <details className="rounded-xl border px-3 text-sm">
      <summary className="min-h-11 cursor-pointer content-center font-medium focus-visible:ring-2 focus-visible:ring-ring">
        {t('reviewCount', { count: items.length })}
      </summary>
      <p className="mb-2 text-xs leading-relaxed text-muted-foreground">{t('reviewHint')}</p>
      <ul className="divide-y">
        {trips.map((trip) => {
          const pending = items.filter((r) => r.tripId === trip.id);
          if (!pending.length) return null;
          return (
            <li key={trip.id} className="pb-2">
              <TripLink trip={trip} />
              <ul className="space-y-1">
                {pending.map((item, i) => (
                  <li className="text-xs leading-relaxed" key={i}>
                    <span className="font-medium">{item.name || t('unnamed')}</span>
                    <span className="block text-muted-foreground">
                      {[
                        item.source === 'destination'
                          ? t('mainDestination')
                          : item.dayNumber
                            ? t('placeDays', { days: String(item.dayNumber) })
                            : '',
                        item.source === 'activity' && t('activityPin'),
                        t(
                          item.reason === 'conflict' || item.reason === 'invalid'
                            ? 'reviewConflict'
                            : 'reviewUnknown'
                        ),
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </li>
                ))}
              </ul>
            </li>
          );
        })}
      </ul>
    </details>
  );
}
