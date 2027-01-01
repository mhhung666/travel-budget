'use client';

import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { ChevronRight } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { ROUTES } from '@/constants/routes';
import { mapYears } from '@/lib/mapYears';
import {
  areaLabel,
  isArrivalDay,
  label,
  passageOf,
  tripCounts,
  tripKinds,
  type FootprintPin,
  type Observation,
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
      className="flex min-h-11 items-center gap-2 rounded-lg py-1.5 text-left hover:text-primary focus-visible:ring-2 focus-visible:ring-ring"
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

export function dayLabel(t: ReturnType<typeof useTranslations<'map'>>, start: number, end = start) {
  return t('placeDays', {
    count: end - start + 1,
    days: start === end ? String(start) : start + '–' + end,
  });
}

function stayLabel(stay: Stay, t: ReturnType<typeof useTranslations<'map'>>) {
  return [stay.primary && t('mainDestination'), dayLabel(t, stay.start, stay.end)]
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
  const kinds = tripKinds(pin.records);
  const counts = tripCounts([pin]);
  const order = { visit: 0, transfer: 1, flight: 2 };
  const related = trips
    .filter((tr) => kinds.has(tr.id))
    .sort(
      (a, b) =>
        order[kinds.get(a.id)!] - order[kinds.get(b.id)!] ||
        (b.start_date ?? b.end_date ?? '').localeCompare(a.start_date ?? a.end_date ?? '')
    );
  return (
    <div className="mx-1 mb-2 rounded-xl border bg-background px-3 pb-1 [@container(max-width:18rem)]:px-[8px]">
      {pin.tripIds.length > 1 && (
        <p className="pt-2 text-xs font-medium text-primary">
          {t(pin.planned ? 'tripCount' : 'revisited', { count: pin.tripIds.length })}
        </p>
      )}
      <ul className="divide-y divide-border">
        {related.map((trip, index) => {
          const kind = kinds.get(trip.id)!;
          const divider = index > 0 && kind !== kinds.get(related[index - 1].id);
          const visits = pin.records.filter((r) => r.tripId === trip.id);
          const places = new Map(visits.map((r) => [r.place.id, r.place]));
          const timeline = records
            .filter((r) => r.tripId === trip.id && r.source === 'day')
            .sort((a, b) => a.dayNumber! - b.dayNumber!);
          return (
            <li key={trip.id} className="py-1.5">
              {divider && (
                <p className="pt-2 text-xs font-medium text-muted-foreground">
                  {t(kind === 'transfer' ? 'transferCount' : 'flightOnlyCount', {
                    count: counts[kind],
                  })}
                </p>
              )}
              <TripLink trip={trip} />
              <ul className="space-y-2 pb-1">
                {[...places.values()].map((p) => {
                  const stops = visits.filter((r) => r.place.id === p.id);
                  const stays = pin.stays.filter(
                    (s) => s.place.id === p.id && s.tripId === trip.id
                  );
                  const areas = new Set(stops.map((r) => areaLabel(r, locale)).filter(Boolean));
                  const activity = stops.some((r) => r.source === 'activity' && !passageOf(r));
                  const passages = new Map<number, 'transfer' | 'flight'>();
                  for (const stop of stops) {
                    const kind = passageOf(stop);
                    if (
                      kind &&
                      (stop.source === 'activity' || isArrivalDay(stop)) &&
                      stop.dayNumber &&
                      passages.get(stop.dayNumber) !== 'transfer'
                    ) {
                      passages.set(stop.dayNumber, kind);
                    }
                  }
                  const placeName = label(p, locale);
                  const primary = stops.some((r) => r.source === 'destination');
                  return (
                    <li key={p.id} className="space-y-1 text-xs leading-relaxed">
                      {p.id !== pin.city?.id &&
                        !pin.key.endsWith('/' + p.id) &&
                        placeName !== pin.name && (
                          <span className="flex flex-wrap items-center gap-1.5 font-medium">
                            {placeName}
                            <span className="rounded-md bg-muted px-1.5 py-0.5 text-muted-foreground">
                              {t(kindMessage[p.type])}
                            </span>
                          </span>
                        )}
                      <span className="flex flex-wrap gap-1 text-primary">
                        {[...areas].map((name) => (
                          <span key={name} className="font-medium">
                            {name}
                          </span>
                        ))}
                        {primary && !stays.some((s) => s.primary) && (
                          <span>{t('mainDestination')}</span>
                        )}
                        {stays.map((stay) => (
                          <span
                            key={stay.start}
                            className="rounded-md bg-primary/10 px-1.5 py-0.5 text-foreground"
                          >
                            {stayLabel(stay, t)}
                          </span>
                        ))}
                        {[...passages].map(([day, kind]) => (
                          <span
                            key={kind + day}
                            className="rounded-md bg-muted px-1.5 py-0.5 text-muted-foreground"
                          >
                            {t(kind === 'transfer' ? 'transferPin' : 'flightPin')} ·{' '}
                            {dayLabel(t, day)}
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
                  <ol className="mb-1 ml-1 space-y-1.5 border-l pl-3 text-xs">
                    {opened.has(trip.id) &&
                      timeline.map((r) => (
                        <li key={r.dayNumber} className="flex flex-wrap gap-x-2">
                          <span className="text-muted-foreground">{dayLabel(t, r.dayNumber!)}</span>
                          <span
                            className={places.has(r.place.id) ? 'font-semibold text-primary' : ''}
                          >
                            {label(r.place, locale)}
                          </span>
                          {r.place.level !== 'city' && (
                            <span className="text-muted-foreground">
                              {t(kindMessage[r.place.type])}
                            </span>
                          )}
                          {isArrivalDay(r) && (
                            <span className="text-muted-foreground">{t('flightPin')}</span>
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
