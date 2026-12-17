'use client';

import { Calendar, ArrowRight, ChevronDown } from 'lucide-react';
import type { StatsPreset } from '@/lib/statsPeriod';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

interface DateRangeFilterProps {
  startDate: string;
  endDate: string;
  onStartDateChange: (value: string) => void;
  onEndDateChange: (value: string) => void;
  onYearSelect: (year: number) => void;
  preset: StatsPreset | null;
  onPresetChange: (preset: StatsPreset) => void;
  t: (key: string) => string;
}

const chipClass = (selected: boolean) =>
  cn(
    'inline-flex min-h-11 items-center justify-center rounded-lg border px-3 py-1 text-sm font-medium transition-colors',
    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
    selected
      ? 'border-primary/25 bg-primary/10 text-[var(--ticket)]'
      : 'border-transparent hover:bg-muted'
  );

export default function DateRangeFilter({
  startDate,
  endDate,
  onStartDateChange,
  onEndDateChange,
  onYearSelect,
  preset,
  onPresetChange,
  t,
}: DateRangeFilterProps) {
  const currentYear = new Date().getFullYear();
  const presets = [
    { label: t('thisMonth'), value: 'month' },
    { label: t('thisYear'), value: 'year' },
    { label: t('last30Days'), value: 'last30' },
    { label: t('allTime'), value: 'all' },
  ] as const;
  return (
    <section
      aria-label={t('dateRange')}
      className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2"
    >
      <div className="flex flex-wrap gap-1">
        {presets.map((p) => (
          <button
            type="button"
            key={p.value}
            className={chipClass(preset === p.value)}
            aria-pressed={preset === p.value}
            onClick={() => onPresetChange(p.value)}
          >
            {p.label}
          </button>
        ))}
      </div>
      <details className="group min-w-0 flex-auto basis-48 open:basis-full">
        <summary
          className={cn(
            chipClass(preset === null),
            'flex w-fit cursor-pointer list-none flex-wrap gap-2 sm:ml-auto [&::-webkit-details-marker]:hidden'
          )}
        >
          <Calendar size={16} aria-hidden />
          {t('customRange')}
          {startDate && endDate && (
            <span className="text-xs tabular-nums text-muted-foreground">
              {startDate} – {endDate}
            </span>
          )}
          <ChevronDown className="group-open:rotate-180" size={14} aria-hidden />
        </summary>
        <div className="mt-2 flex flex-wrap items-end justify-between gap-3 rounded-xl border bg-card p-3">
          <div className="flex flex-wrap gap-1">
            {[currentYear - 2, currentYear - 1, currentYear, currentYear + 1].map((year) => {
              const active =
                preset === null && startDate === year + '-01-01' && endDate === year + '-12-31';
              return (
                <button
                  key={year}
                  type="button"
                  className={chipClass(active)}
                  aria-pressed={active}
                  onClick={() => onYearSelect(year)}
                >
                  {year}
                </button>
              );
            })}
          </div>
          <div className="grid min-w-0 flex-auto grid-cols-1 items-center gap-2 sm:max-w-lg sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
            <Input
              type="date"
              aria-label={t('startDate')}
              value={startDate}
              onChange={(e) => onStartDateChange(e.target.value)}
              className="min-h-11 min-w-0 text-sm"
            />
            <ArrowRight
              size={14}
              className="hidden shrink-0 text-muted-foreground sm:block"
              aria-hidden
            />
            <Input
              type="date"
              aria-label={t('endDate')}
              value={endDate}
              onChange={(e) => onEndDateChange(e.target.value)}
              min={startDate || undefined}
              className="min-h-11 min-w-0 text-sm"
            />
          </div>
        </div>
      </details>
    </section>
  );
}
