'use client';
import { useTranslations } from 'next-intl';
import { ChevronDown, Flame, Globe2, Images, Layers, Plane } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
  DropdownMenuItem,
} from '@/components/ui/dropdown-menu';
import type { MapMode } from './TripMapCanvas';
import MapShareDialog from './MapShareDialog';

export function MapYear({
  year,
  years,
  onChange,
}: {
  year: number | null;
  years: number[];
  onChange: (year: number | null) => void;
}) {
  const t = useTranslations('map');
  if (!years.length) return null;
  return (
    <label className="relative flex min-w-0 items-center">
      <select
        aria-label={t('year')}
        className="h-11 w-full appearance-none truncate rounded-lg bg-transparent py-1 pr-5 pl-1 text-sm font-medium hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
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
      <ChevronDown className="pointer-events-none absolute right-0 size-4 text-muted-foreground" />
    </label>
  );
}

const layers = [
  { mode: 'countries', label: 'modeCountries', icon: Globe2 },
  { mode: 'flights', label: 'modeFlights', icon: Plane },
  { mode: 'photos', label: 'modePhotos', icon: Images },
  { mode: 'heat', label: 'modeHeat', icon: Flame },
] as const;

export function MapToolbar({
  mode,
  year,
  years,
  changeMode,
  changeYear,
  extra,
}: {
  mode: MapMode;
  year: number | null;
  years: number[];
  changeMode: (mode: MapMode) => void;
  changeYear: (year: number | null) => void;
  extra?: React.ReactNode;
}) {
  const t = useTranslations('map');
  const active = layers.find((item) => item.mode === mode);
  return (
    <div className="flex min-w-0 shrink-0 items-center gap-1.5 pb-3 sm:gap-3">
      <div className="flex shrink-0 items-center rounded-xl bg-muted p-0.5">
        {(['footprints', 'planned'] as const).map((id) => (
          <Button
            key={id}
            size="sm"
            variant={mode === id ? 'default' : 'ghost'}
            className="h-10 min-w-11 rounded-[10px] px-2 text-[13px] shadow-none sm:px-4 sm:text-sm"
            onClick={() => changeMode(id)}
            aria-pressed={mode === id}
          >
            {t(id)}
          </Button>
        ))}
      </div>
      <MapYear years={years} year={year} onChange={changeYear} />
      <div className="ml-auto flex shrink-0 items-center gap-1.5 sm:gap-2">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              aria-label={t('layers')}
              size="sm"
              variant={active ? 'default' : 'outline'}
              className="size-10 gap-2 p-0 sm:w-auto sm:px-3"
            >
              {active ? <active.icon className="size-4" /> : <Layers className="size-4" />}
              <span className="hidden sm:inline">{t(active?.label ?? 'layers')}</span>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-44">
            {layers.map((item) => (
              <DropdownMenuItem key={item.mode} onSelect={() => changeMode(item.mode)}>
                <item.icon className="size-4 text-primary" />
                {t(item.label)}
              </DropdownMenuItem>
            ))}
            {extra}
          </DropdownMenuContent>
        </DropdownMenu>
        <MapShareDialog year={year} compact />
      </div>
    </div>
  );
}
