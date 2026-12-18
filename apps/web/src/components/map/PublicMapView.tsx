'use client';

import { useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import { useLocale, useTranslations } from 'next-intl';
import { MapPin, Loader2 } from 'lucide-react';
import { pickLocalizedName } from '@/lib/utils';
import { ROUTES } from '@/constants/routes';
import { Button } from '@/components/ui/button';
import LanguageSwitcher from '@/components/layout/LanguageSwitcher';
import type { PublicFootprints } from '@/lib/publicFootprints';
import { MapYear } from './MapYear';
import MapStatsBar from './MapStatsBar';
import { computeMapStats, visitedCountrySet } from './stats';
import type { TripDestinationPoint } from './types';

// Leaflet 依賴 window，必須關閉 SSR。
const TripMapCanvas = dynamic(() => import('./TripMapCanvas'), {
  ssr: false,
  loading: () => (
    <div className="flex h-full w-full items-center justify-center rounded-lg bg-muted">
      <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
    </div>
  ),
});

type PublicMode = 'footprints' | 'countries' | 'heat';

export default function PublicMapView({ code }: { code: string }) {
  const [attempt, retry] = useState(0);
  // Changing links must immediately discard the previous response and selected year.
  return <MapRequest key={code + ':' + attempt} code={code} retry={() => retry((n) => n + 1)} />;
}

function MapRequest({ code, retry }: { code: string; retry: () => void }) {
  const t = useTranslations('map.public');
  const common = useTranslations('common');
  const [data, setData] = useState<PublicFootprints | 'loading' | 'notFound' | 'error'>('loading');
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      try {
        // Older service workers may still have a response for the bare URL.
        const fresh = crypto.randomUUID?.() ?? String(Date.now());
        const res = await fetch(`${ROUTES.API.PUBLIC_MAP(code)}?_fresh=${fresh}`, {
          cache: 'no-store',
          signal,
        });
        if (!res.ok) {
          if (!signal.aborted) setData(res.status === 404 ? 'notFound' : 'error');
          return;
        }
        const payload: PublicFootprints = await res.json();
        if (!signal.aborted) setData(payload);
      } catch {
        if (!signal.aborted) setData('error');
      }
    }
    void load();
    return () => controller.abort();
  }, [code]);

  if (typeof data !== 'string') return <SharedFootprints data={data} />;
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-3 bg-background px-4 text-center text-muted-foreground">
      {data === 'loading' ? (
        <Loader2 className="size-8 animate-spin" />
      ) : (
        <>
          <MapPin className="size-10" />
          <p>{data === 'notFound' ? t('notFound') : common('queryLoadFailed')}</p>
          {data === 'error' && (
            <Button onClick={retry} variant="outline">
              {common('retry')}
            </Button>
          )}
        </>
      )}
    </div>
  );
}

function SharedFootprints({ data }: { data: PublicFootprints }) {
  const t = useTranslations('map');
  const locale = useLocale();
  const { destinations, heat, totals, tripCounts, regional, years } = data;
  const [requested, setMode] = useState<PublicMode>('footprints');
  const [year, setYear] = useState<number | null>(null);
  const mapDestinations = useMemo<TripDestinationPoint[]>(
    () =>
      destinations
        .filter((destination) => year === null || destination.years.includes(year))
        .map(({ id, point }) => ({
          id,
          tripName: '',
          startDate: null,
          endDate: null,
          name: pickLocalizedName(point.names, locale, point.name),
          lat: point.lat,
          lon: point.lon,
          countryCode: point.countryCode,
        })),
    [destinations, year, locale]
  );
  const heatPoints = useMemo(
    () => (year === null ? totals : heat.filter((p) => p.year === year)),
    [totals, heat, year]
  );
  const trips = year === null ? tripCounts.total : (tripCounts.byYear[year] ?? 0);
  const stats = useMemo(
    () => computeMapStats(trips, mapDestinations, heatPoints),
    [trips, mapDestinations, heatPoints]
  );
  const visitedCountries = useMemo(
    () => visitedCountrySet(mapDestinations, heatPoints),
    [mapDestinations, heatPoints]
  );
  const layers = [
    { id: 'footprints', label: regional ? 'footprints' : 'public.overview', available: true },
    { id: 'countries', label: 'modeCountries', available: visitedCountries.size > 0 },
    { id: 'heat', label: 'modeHeat', available: heatPoints.length > 0 },
  ] as const;
  const modes = layers.filter((item) => item.available);
  const mode = modes.some((item) => item.id === requested) ? requested : 'footprints';
  const singleYear = regional && years.length === 1;
  return (
    <div className="flex h-dvh min-h-[360px] flex-col bg-background">
      <header className="shrink-0 border-b border-border">
        <div className="container mx-auto flex flex-col gap-2 px-3 py-3 sm:px-5">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h1 className="text-lg font-semibold">
                {singleYear && <span className="mr-2 text-primary">{years[0]}</span>}
                {t('public.title')}
              </h1>
              {regional && <p className="text-xs text-muted-foreground">{t('public.regional')}</p>}
            </div>
            <LanguageSwitcher />
          </div>
          {(modes.length > 1 || (!singleYear && years.length > 0)) && (
            <div className="flex items-center gap-2">
              {modes.length > 1 && (
                <div className="flex shrink-0 items-center rounded-xl bg-muted p-0.5">
                  {modes.map(({ id, label }) => (
                    <Button
                      key={id}
                      variant={mode === id ? 'default' : 'ghost'}
                      size="sm"
                      className="h-10 min-w-11 rounded-[10px] px-2 text-[13px] shadow-none sm:px-4 sm:text-sm"
                      aria-pressed={mode === id}
                      onClick={() => setMode(id)}
                    >
                      {t(label)}
                    </Button>
                  ))}
                </div>
              )}
              {!singleYear && <MapYear years={years} year={year} onChange={setYear} />}
            </div>
          )}
        </div>
      </header>
      <div className="container mx-auto flex min-h-0 flex-1 flex-col gap-3 px-3 py-3 sm:px-5">
        {stats.cities === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 text-center text-muted-foreground">
            <MapPin className="size-10" />
            <p>{t('public.empty')}</p>
          </div>
        ) : (
          <>
            <div className="min-h-0 flex-1 overflow-hidden rounded-2xl border">
              <TripMapCanvas
                mode={mode}
                destinations={mapDestinations}
                heatPoints={heatPoints}
                visitedCountries={visitedCountries}
              />
            </div>
            {regional ? (
              <p className="text-center text-sm font-medium" aria-live="polite">
                {[
                  t('share.cardTrips', { count: trips }),
                  t('share.cardRegions', { count: stats.cities }),
                  ...(stats.countries ? [t('regions', { count: stats.countries })] : []),
                ].join(' · ')}
              </p>
            ) : (
              <MapStatsBar stats={stats} showDistance={false} />
            )}
          </>
        )}
      </div>
    </div>
  );
}
