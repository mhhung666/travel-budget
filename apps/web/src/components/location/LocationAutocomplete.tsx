'use client';

import { useId, useRef, useState, type KeyboardEvent } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { MapPin, Loader2, ChevronsUpDown, Check, Search, X } from 'lucide-react';

import { searchLocations } from '@/actions/placeSearch.actions';
import { locationCountry, locationName, placeLabel } from '@/lib/places/labels';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Label } from '@/components/ui/label';
import { primaryArea } from '@/lib/places/transport';
import type { Location } from '@/types/common/location';
import type { SearchResults } from '@/lib/places/placeSearch';

export type LocationOption = Location;

function PlaceName({ place, locale }: { place: Location; locale: string }) {
  const name = locationName(place, locale);
  const known = place.place?.city;
  const city = known?.names?.[locale] || known?.name || place.picker?.city;
  const admin = place.place?.admin1;
  const code = locationCountry(place);
  const corrected = code && place.country_code && code !== place.country_code.toUpperCase();
  const region = admin ? placeLabel(admin, locale) : corrected ? undefined : place.picker?.region;
  const country = corrected ? code : place.country || place.place?.countryCode;
  const area = [...new Set([city, region, country].filter((x) => x && x !== name))].join(' · ');
  return (
    <span className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5 [overflow-wrap:anywhere]">
      <span className="font-medium">{name}</span>
      {area && <span className="text-xs font-semibold text-primary">{area}</span>}
    </span>
  );
}
type SearchState =
  SearchResults | 'loading' | 'searchFailed' | 'rateLimited' | 'invalidQuery' | null;

interface LocationAutocompleteProps {
  value: LocationOption | null;
  onChange: (location: LocationOption | null) => void;
  label?: string;
  placeholder?: string;
  helperText?: string;
  error?: boolean;
  disabled?: boolean;
  dayArea?: boolean;
}

export default function LocationAutocomplete({
  value,
  onChange,
  label,
  placeholder,
  helperText,
  error = false,
  disabled = false,
  dayArea = false,
}: LocationAutocompleteProps) {
  const fieldId = useId();
  const locale = useLocale();
  const t = useTranslations('location');
  const [open, setOpen] = useState(false);
  const [catalogue, setCatalogue] = useState(dayArea);

  const [query, setQuery] = useState('');
  const [city, setCity] = useState('');
  const [result, setResult] = useState<SearchState>(null);
  const version = useRef(0);
  const queryInput = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const ready = query.trim().length >= 2 && result !== 'loading' && !disabled;
  const invalidate = () => {
    version.current++;
    setResult(null);
  };
  const reset = () => {
    invalidate();
    setQuery('');
    setCity('');
    setCatalogue(dayArea);
  };

  async function search() {
    if (!ready) return;
    const current = ++version.current;
    setResult('loading');
    try {
      const response = await searchLocations({
        query: query.trim(),
        ...(catalogue ? { catalogue: true } : city.trim() ? { city: city.trim() } : {}),
        locale,
      });
      if (current !== version.current) return;
      if (response.success) setResult(response.data);
      else if (response.code === 'RATE_LIMITED') setResult('rateLimited');
      else if (response.code === 'VALIDATION_ERROR') setResult('invalidQuery');
      else setResult('searchFailed');
    } catch {
      if (current === version.current) setResult('searchFailed');
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      void search();
    } else if (event.key === 'ArrowDown' && results.current) {
      event.preventDefault();
      results.current.querySelector('button')?.focus();
    }
  }

  return (
    <div className="grid min-w-0 grid-cols-1 gap-2 [overflow-wrap:anywhere]">
      {label && (
        <Label
          htmlFor={fieldId}
          id={`${fieldId}-label`}
          className={error ? 'text-destructive' : ''}
        >
          {label}
        </Label>
      )}

      <div className="flex min-w-0 gap-2">
        <Popover
          open={open}
          onOpenChange={(next) => {
            setOpen(next);
            if (!next) reset();
          }}
        >
          <PopoverTrigger asChild>
            <Button
              type="button"
              id={fieldId}
              aria-labelledby={label ? `${fieldId}-label` : undefined}
              aria-label={label ? undefined : placeholder || t('selectPlaceholder')}
              aria-describedby={helperText ? `${fieldId}-help` : undefined}
              aria-invalid={error}
              variant="outline"
              role="combobox"
              aria-expanded={open}
              aria-haspopup="dialog"
              className={cn(
                'h-auto min-h-11 flex-1 min-w-0 justify-between whitespace-normal bg-background px-3 text-left font-normal',
                !value && 'text-muted-foreground',
                error && 'border-destructive focus-visible:ring-destructive'
              )}
              disabled={disabled}
            >
              <span className="min-w-0">
                {value ? (
                  <PlaceName place={value} locale={locale} />
                ) : (
                  placeholder || t('selectPlaceholder')
                )}
              </span>
              <ChevronsUpDown className="h-4 w-4 shrink-0 opacity-50" />
            </Button>
          </PopoverTrigger>
          <PopoverContent
            align="start"
            aria-label={label || t('searchLocation')}
            onOpenAutoFocus={(event) => {
              if (!dayArea) return;
              event.preventDefault();
              queryInput.current?.focus();
            }}
            className="max-h-[var(--radix-popover-content-available-height)] w-[var(--radix-popover-trigger-width)] max-w-[calc(100vw-1rem)] overflow-y-auto overscroll-contain p-0 [overflow-wrap:anywhere]"
          >
            <div className="grid min-w-0 grid-cols-1 gap-2 p-3" role="search">
              {dayArea && (
                <div className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1">
                  {[true, false].map((local) => (
                    <Button
                      key={String(local)}
                      type="button"
                      variant={catalogue === local ? 'outline' : 'ghost'}
                      className="h-auto min-h-11 whitespace-normal px-2"
                      aria-pressed={catalogue === local}
                      onClick={() => {
                        if (catalogue === local) return;
                        invalidate();
                        setCatalogue(local);
                        queryInput.current?.focus();
                      }}
                    >
                      {t(local ? 'areaCatalogue' : 'mapSearch')}
                    </Button>
                  ))}
                </div>
              )}
              <Input
                ref={queryInput}
                autoComplete="off"
                enterKeyHint="search"
                aria-label={t('searchLocation')}
                placeholder={t(dayArea ? 'areaExample' : 'searchPlaceholder')}
                value={query}
                maxLength={160}
                onKeyDown={onKeyDown}
                onChange={(e) => {
                  invalidate();
                  setQuery(e.target.value);
                }}
              />
              {!catalogue && (
                <Label htmlFor={fieldId + '-city'} className="text-xs">
                  {t('cityFilter')}
                </Label>
              )}
              <div className="flex min-w-0 flex-wrap gap-2">
                {!catalogue && (
                  <Input
                    className="min-w-0 flex-1 basis-24"
                    autoComplete="off"
                    enterKeyHint="search"
                    id={fieldId + '-city'}
                    placeholder={t('cityExample')}
                    value={city}
                    maxLength={80}
                    onKeyDown={onKeyDown}
                    onChange={(e) => {
                      invalidate();
                      setCity(e.target.value);
                    }}
                  />
                )}
                <Button
                  type="button"
                  className={cn('min-h-11', catalogue && 'w-full')}
                  onClick={() => void search()}
                  disabled={!ready}
                >
                  {result === 'loading' ? (
                    <Loader2 className="size-4 animate-spin" aria-hidden />
                  ) : (
                    <Search className="size-4" aria-hidden />
                  )}
                  {result === 'searchFailed' || result === 'rateLimited' ? t('retry') : t('search')}
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">
                {t(catalogue ? 'catalogueHint' : 'privacyHint')}
              </p>
              <div role="status" aria-live="polite" className="text-sm empty:hidden">
                {!result && query.trim().length < 2 && t('minChars')}
                {result === 'loading' && t('searching')}
                {result &&
                  typeof result === 'object' &&
                  (result.places.length
                    ? t(catalogue ? 'areaMatches' : 'matches', { count: result.places.length })
                    : result.city
                      ? t('noCityResults', { city: result.city })
                      : t('noResults'))}
              </div>
              {typeof result === 'string' && result !== 'loading' && (
                <p role="alert" className="text-sm text-destructive-text">
                  {t(result)}
                </p>
              )}
            </div>
            {result && typeof result === 'object' && result.places.length > 0 && (
              <div
                ref={results}
                role="listbox"
                aria-label={t('selectPlaceholder')}
                className="divide-y border-t"
              >
                {result.places.map((option, i) => {
                  const ineligible = dayArea && !primaryArea(option.place);
                  const selected = option.place
                    ? value?.place?.id === option.place.id
                    : value?.picker?.osm
                      ? value.picker.osm === option.picker?.osm
                      : value?.display_name === option.display_name;
                  return (
                    <button
                      type="button"
                      key={option.place?.id ?? option.picker?.osm ?? option.display_name}
                      role="option"
                      aria-selected={selected}
                      aria-disabled={ineligible || undefined}
                      className="flex min-h-11 w-full items-start gap-2 px-3 py-3 text-left text-sm aria-disabled:cursor-not-allowed aria-disabled:text-muted-foreground hover:bg-accent focus-visible:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                      onKeyDown={(event) => {
                        const step =
                          event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
                        if (!step) return;
                        event.preventDefault();
                        results.current
                          ?.querySelectorAll('button')
                          [(i + step + result.places.length) % result.places.length]?.focus();
                      }}
                      onClick={() => {
                        if (ineligible) return;
                        onChange(option);
                        setOpen(false);
                        reset();
                      }}
                    >
                      <MapPin
                        aria-hidden
                        className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                      />
                      <span className="min-w-0 space-y-1">
                        <PlaceName place={option} locale={locale} />
                        {ineligible && <span className="block text-xs">{t('stayAreaOnly')}</span>}
                        {!catalogue && (
                          <span className="block text-xs leading-relaxed text-muted-foreground">
                            {option.display_name}
                          </span>
                        )}
                      </span>
                      {selected && <Check aria-hidden className="ml-auto size-4 shrink-0" />}
                    </button>
                  );
                })}
              </div>
            )}
            {!catalogue && (
              <div className="border-t px-3 py-2 text-xs text-muted-foreground">
                {typeof result === 'object' && result?.source === 'airports' ? (
                  t('airportDirectory')
                ) : (
                  <a
                    className="underline underline-offset-2"
                    href="https://www.openstreetmap.org/copyright"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    © OpenStreetMap contributors
                  </a>
                )}
              </div>
            )}
          </PopoverContent>
        </Popover>
        {value && (
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="size-11 shrink-0"
            aria-label={t('clearSelection', { name: locationName(value, locale) })}
            title={t('clearSelection', { name: locationName(value, locale) })}
            disabled={disabled}
            onClick={() => {
              onChange(null);
              document.getElementById(fieldId)?.focus();
            }}
          >
            <X aria-hidden className="size-4" />
          </Button>
        )}
      </div>

      {helperText && (
        <p
          id={`${fieldId}-help`}
          className={cn('text-[0.8rem] text-muted-foreground', error && 'text-destructive')}
        >
          {helperText}
        </p>
      )}
    </div>
  );
}
