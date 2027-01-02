'use client';
import { useTranslations } from 'next-intl';
import { CalendarDays, ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';

export function MapYear({
  year,
  years,
  onChange,
  compact = false,
}: {
  year: number | null;
  years: number[];
  onChange: (year: number | null) => void;
  compact?: boolean;
}) {
  const t = useTranslations('map');
  if (!years.length) return null;
  return (
    <label className="relative flex min-w-0 items-center">
      <select
        aria-label={t('year')}
        className={cn(
          'h-11 w-full appearance-none truncate rounded-lg bg-transparent py-1 pr-5 pl-1 text-sm font-medium hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring',
          compact && 'max-[390px]:w-11 max-[390px]:px-0 max-[390px]:text-center'
        )}
        value={year ?? ''}
        onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}
      >
        <option value="">{t('allYears')}</option>
        {years.map((y) => (
          <option key={y} value={y}>
            {y}
          </option>
        ))}
      </select>
      <ChevronDown
        className={cn(
          'pointer-events-none absolute right-0 size-4 text-muted-foreground',
          compact && 'max-[390px]:hidden'
        )}
      />
      {compact && year === null && (
        <CalendarDays
          aria-hidden
          className="pointer-events-none absolute hidden size-11 rounded-lg bg-background p-3 max-[390px]:block"
        />
      )}
    </label>
  );
}
