'use client';
import { useRef } from 'react';
import coverage from '../../../data/admin1-coverage.json';
import { regionLabel } from '@/lib/places/footprints';
import { useTranslations } from 'next-intl';
import { Check, Flame, Globe2, Images, Layers, Map as MapIcon, Plane, Route } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuLabel,
} from '@/components/ui/dropdown-menu';
import type { MapMode } from './TripMapCanvas';
import MapShareDialog from './MapShareDialog';
import { MapYear } from './MapYear';

const layers = [
  { mode: 'countries', label: 'modeCountries', icon: Globe2 },
  { mode: 'flights', label: 'modeFlights', icon: Plane },
  { mode: 'photos', label: 'modePhotos', icon: Images },
  { mode: 'heat', label: 'modeHeat', icon: Flame },
] as const;

export function MapToolbar({
  mode,
  countryNames,
  year,
  years,
  changeMode,
  changeYear,
  detail,
  toggleDetail,
  routeActive,
  toggleRoute,
}: {
  mode: MapMode;
  countryNames: Intl.DisplayNames | null;
  year: number | null;
  years: number[];
  changeMode: (mode: MapMode) => void;
  changeYear: (year: number | null) => void;
  detail?: 'off' | 'streets' | 'unavailable';
  toggleDetail: () => void;
  routeActive: boolean;
  toggleRoute: () => void;
}) {
  const t = useTranslations('map');
  const detailLabel = t(detail === 'streets' ? 'localMap' : 'streetDetail');
  const openingRoute = useRef(false);
  const active = routeActive
    ? { icon: Route, label: 'modeRoute' as const }
    : layers.find((item) => item.mode === mode);
  return (
    <div className="flex min-w-0 shrink-0 flex-wrap items-center gap-1 pb-3 sm:gap-3">
      <div className="flex max-w-full flex-wrap items-center rounded-xl bg-muted p-0.5">
        {(['footprints', 'planned'] as const).map((id) => (
          <Button
            key={id}
            size="sm"
            variant={mode === id ? 'default' : 'ghost'}
            className="h-10 min-w-11 rounded-[10px] px-2 text-[0.8125rem] shadow-none max-[360px]:px-1 sm:px-4 sm:text-sm"
            onClick={() => changeMode(id)}
            aria-pressed={mode === id}
          >
            {t(id)}
          </Button>
        ))}
      </div>
      <MapYear years={years} year={year} onChange={changeYear} compact={!!detail} />
      <div className="ml-auto flex shrink-0 items-center gap-1 sm:gap-2">
        {detail && (
          <Button
            type="button"
            variant={detail === 'streets' ? 'default' : 'outline'}
            size="sm"
            className="size-11 p-0 min-[375px]:w-auto min-[375px]:px-2 sm:px-3"
            aria-label={detailLabel}
            title={detailLabel}
            onClick={toggleDetail}
          >
            <MapIcon className="size-4 min-[375px]:max-sm:hidden" />
            <span className="hidden min-[375px]:inline">{detailLabel}</span>
          </Button>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              aria-label={t('layers')}
              size="sm"
              variant={active ? 'default' : 'outline'}
              className="size-11 gap-2 p-0 sm:w-auto sm:px-3"
            >
              {active ? <active.icon className="size-4" /> : <Layers className="size-4" />}
              <span className="hidden sm:inline">{t(active?.label ?? 'layers')}</span>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            className="w-60 max-w-[calc(100vw-1rem)]"
            onCloseAutoFocus={(event) => {
              // The menu otherwise restores its trigger after the route rail
              // has opened, leaving the trip picker offscreen at enlarged text.
              if (!openingRoute.current) return;
              openingRoute.current = false;
              const choice = document.getElementById('map-route-trip');
              if (choice) {
                event.preventDefault();
                choice.focus();
              }
            }}
          >
            {layers.map((item) => (
              <DropdownMenuItem key={item.mode} onSelect={() => changeMode(item.mode)}>
                <item.icon className="size-4 text-primary" />
                {item.mode === 'heat' ? (
                  <span className="flex flex-wrap items-baseline gap-x-2">
                    <span>{t('cityHeat')}</span>
                    <span className="text-xs text-muted-foreground">{t(item.label)}</span>
                  </span>
                ) : (
                  t(item.label)
                )}
                {item.mode === mode && <Check aria-hidden className="ml-auto" />}
              </DropdownMenuItem>
            ))}
            <DropdownMenuItem
              onSelect={() => {
                openingRoute.current = !routeActive;
                toggleRoute();
              }}
            >
              <Route className="size-4 text-primary" />
              {t('modeRoute')}
              {routeActive && <Check aria-hidden className="ml-auto" />}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="pb-0 text-xs">{t('adminCoverage')}</DropdownMenuLabel>
            <p role="note" className="px-2 py-1.5 text-xs leading-relaxed text-muted-foreground">
              {coverage.map((code) => regionLabel(code, countryNames)).join(' · ')}
            </p>
          </DropdownMenuContent>
        </DropdownMenu>
        <MapShareDialog year={year} compact />
      </div>
      {detail === 'unavailable' && (
        <p role="status" className="w-full text-sm text-muted-foreground">
          {t('detailUnavailable')}
        </p>
      )}
    </div>
  );
}
