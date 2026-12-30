'use client';

import { useId, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Search, SlidersHorizontal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { defaultTripView, type TripView } from '@/lib/tripListOrder';

export function TripListControls({
  value,
  onChange,
  count,
}: {
  value: TripView;
  onChange: (view: TripView) => void;
  count: number | null;
}) {
  const t = useTranslations('trips');
  const [expanded, setExpanded] = useState(false);
  const controlsId = useId();
  const search = useRef<HTMLInputElement>(null);
  const filtered = value.phase !== 'all' || value.sort !== 'default';
  const select =
    'mt-1 block h-12 w-full rounded-lg border border-input bg-background px-2 text-base text-foreground md:text-sm';

  return (
    <div className="trip-list-controls mb-4 space-y-2">
      <div className="trip-search flex gap-2">
        <div className="relative min-w-0 flex-1">
          <Search
            aria-hidden
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            type="search"
            ref={search}
            aria-label={t('searchTrips')}
            placeholder={t('searchPlaceholder')}
            className="h-full min-h-12 rounded-xl pl-9"
            value={value.search}
            onChange={(e) => onChange({ ...value, search: e.target.value })}
          />
        </div>
        <Button
          type="button"
          variant={filtered ? 'secondary' : 'outline'}
          aria-expanded={expanded}
          aria-controls={controlsId}
          onClick={() => setExpanded(!expanded)}
          className="h-auto min-h-12 max-w-[50%] gap-2 rounded-xl px-3 whitespace-normal"
        >
          <SlidersHorizontal aria-hidden className="size-4 shrink-0" />
          {t('sortAndFilter')}
        </Button>
      </div>
      <div id={controlsId} hidden={!expanded}>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,10rem),1fr))] gap-2 rounded-xl border bg-card p-3 text-sm">
          <label className="min-w-0">
            {t('sortTrips')}
            <select
              className={select}
              value={value.sort}
              onChange={(e) => onChange({ ...value, sort: e.target.value as TripView['sort'] })}
            >
              {(['default', 'earliest', 'latest'] as const).map((option) => (
                <option key={option} value={option}>
                  {t('order.' + option)}
                </option>
              ))}
            </select>
          </label>
          <label className="min-w-0">
            {t('tripPhase')}
            <select
              className={select}
              value={value.phase}
              onChange={(e) => onChange({ ...value, phase: e.target.value as TripView['phase'] })}
            >
              <option value="all">{t('allPhases')}</option>
              {(['ongoing', 'upcoming', 'past', 'unscheduled'] as const).map((option) => (
                <option key={option} value={option}>
                  {t('card.phase.' + option)}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>
      {(filtered || value.search.trim()) && (
        <div className="flex flex-wrap items-center justify-between gap-x-2 text-sm">
          <p role="status" aria-busy={count === null} className="text-muted-foreground">
            {[
              count !== null && (count ? t('matches', { count }) : t('noMatchingTrips')),
              value.phase !== 'all' && t('card.phase.' + value.phase),
              value.sort !== 'default' && t('order.' + value.sort),
            ]
              .filter(Boolean)
              .join(' · ')}
            {count === null && (
              <span className="animate-[defer-placeholder_0s_300ms_backwards]">
                {filtered && ' · '}
                {t('checkingMatches')}
              </span>
            )}
          </p>
          <Button
            type="button"
            variant="ghost"
            className="min-h-12 px-2 text-primary"
            onClick={() => {
              onChange(defaultTripView);
              search.current?.focus();
            }}
          >
            {t('resetTripView')}
          </Button>
        </div>
      )}
    </div>
  );
}
