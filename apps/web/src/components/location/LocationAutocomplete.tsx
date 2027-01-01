'use client';

import { useId, useState, useEffect } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { MapPin, Loader2, ChevronsUpDown, Check, X } from 'lucide-react';

import { locationName } from '@/lib/places/labels';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Label } from '@/components/ui/label';
import type { Location, LocationPicker } from '@/types/common/location';
import { logger } from '@/lib/logger';

// Nominatim API 回傳的地點資料
interface NominatimPlace {
  place_id: number;
  licence: string;
  osm_type: string;
  osm_id: number;
  name?: string;
  type?: string;
  category?: string;
  addresstype?: string;
  lat: string;
  lon: string;
  display_name: string;
  address: {
    city?: string;
    town?: string;
    village?: string;
    state?: string;
    'ISO3166-2-lvl4'?: string;
    country?: string;
    country_code?: string;
  };
  // namedetails=1 回傳的各語言 OSM name 標籤，如 name:en / name:ja / name:zh-Hant
  namedetails?: Record<string, string>;
  boundingbox: string[];
}

// 組件內部使用的地點格式
export type LocationOption = Location;

// 從 Nominatim namedetails 抓出各 app locale 的在地化地名。
// OSM 的中文標籤不一定齊全，繁/簡缺值時退回通用的 name:zh。
// 缺的語言不放進表，顯示端再 fallback 到 name 本身。
function buildLocalizedNames(
  namedetails: Record<string, string> | undefined
): Record<string, string> | undefined {
  if (!namedetails) return undefined;
  const names: Record<string, string> = {};
  const en = namedetails['name:en'];
  const ja = namedetails['name:ja'];
  const zhHant = namedetails['name:zh-Hant'] ?? namedetails['name:zh'];
  const zhHans = namedetails['name:zh-Hans'] ?? namedetails['name:zh'];
  if (en) names.en = en;
  if (ja) names.jp = ja;
  if (zhHant) names.zh = zhHant;
  if (zhHans) names['zh-CN'] = zhHans;
  return Object.keys(names).length > 0 ? names : undefined;
}

// 將 app 的 next-intl locale 對應到 Nominatim 的 accept-language。
// 帶上 fallback 鏈：偏好的書寫系統優先，缺值時逐步退化到 en，
// 避免 OSM 沒有對應標籤時直接掉成空白。
const LOCALE_TO_ACCEPT_LANGUAGE: Record<string, string> = {
  zh: 'zh-Hant,zh-TW,zh,en', // 繁體優先
  'zh-CN': 'zh-Hans,zh-CN,zh,en', // 簡體優先
  jp: 'ja,en',
  en: 'en',
};

function acceptLanguageFor(locale: string): string {
  return LOCALE_TO_ACCEPT_LANGUAGE[locale] ?? 'en';
}

interface LocationAutocompleteProps {
  value: LocationOption | null;
  onChange: (location: LocationOption | null) => void;
  label?: string;
  placeholder?: string;
  helperText?: string;
  error?: boolean;
  disabled?: boolean;
}

export default function LocationAutocomplete({
  value,
  onChange,
  label,
  placeholder,
  helperText,
  error = false,
  disabled = false,
}: LocationAutocompleteProps) {
  const fieldId = useId();
  const locale = useLocale();
  const t = useTranslations('location');
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [options, setOptions] = useState<LocationOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [searchFailed, setSearchFailed] = useState(false);
  const [retry, setRetry] = useState(0);

  // 使用 Nominatim API 搜尋地點
  const searchLocations = async (
    searchQuery: string,
    signal: AbortSignal
  ): Promise<LocationOption[]> => {
    if (!searchQuery || searchQuery.length < 2) {
      return [];
    }

    const response = await fetch(
      `https://nominatim.openstreetmap.org/search?` +
        new URLSearchParams({
          q: searchQuery,
          format: 'jsonv2',
          addressdetails: '1',
          namedetails: '1', // 一併取得各語言地名，建立時存下供之後在地化顯示
          limit: '5',
          'accept-language': acceptLanguageFor(locale), // 跟著 app 當前語言
        }),
      {
        signal,
        headers: {
          'User-Agent': 'TravelBudget/1.0', // Nominatim 要求提供 User-Agent
        },
      }
    );

    if (!response.ok) {
      throw new Error('Search failed');
    }

    const data: NominatimPlace[] = await response.json();

    return data.map((place) => {
      // A feature name belongs to the picked object. address.city may be its parent.
      const names = buildLocalizedNames(place.namedetails);
      const name =
        names?.[locale] ||
        place.name ||
        place.display_name.split(',')[0] ||
        place.address.city ||
        place.display_name;
      const code = place.address['ISO3166-2-lvl4'];
      const picker: LocationPicker | undefined =
        place.osm_id && ['node', 'way', 'relation'].includes(place.osm_type)
          ? {
              osm: place.osm_type + ':' + place.osm_id,
              kind:
                place.type && place.type !== 'administrative'
                  ? place.type
                  : place.addresstype || 'poi',
              category: place.category,
              original: place.namedetails?.name || place.name,
              city: place.address.city,
              region: place.address.state,
              ...(code && /^[A-Z]{2}-[A-Z0-9]{1,5}$/.test(code) ? { regionCode: code } : {}),
            }
          : undefined;
      return {
        name,
        ...(picker ? { picker } : {}),
        names,
        display_name: place.display_name,
        lat: parseFloat(place.lat),
        lon: parseFloat(place.lon),
        country: place.address.country,
        country_code: place.address.country_code?.toUpperCase(),
      };
    });
  };

  useEffect(() => {
    if (!open) return;
    let active = true;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setOptions([]);
      setSearchFailed(false);
      if (query.length < 2) {
        setLoading(false);
        return;
      }
      setLoading(true);
      try {
        const results = await searchLocations(query, controller.signal);
        if (active) setOptions(results);
      } catch (error) {
        if (active) {
          logger.error('Location search error', error);
          setSearchFailed(true);
        }
      } finally {
        if (active) setLoading(false);
      }
    }, 500);
    return () => {
      active = false;
      clearTimeout(timer);
      controller.abort();
    };
    // searchLocations uses the current locale; cancel obsolete responses on each query.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, locale, retry, open]);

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
        <Popover open={open} onOpenChange={setOpen}>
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
              className={cn(
                'h-auto min-h-11 flex-1 min-w-0 justify-between whitespace-normal bg-background px-3 text-left font-normal',
                !value && 'text-muted-foreground',
                error && 'border-destructive focus-visible:ring-destructive'
              )}
              disabled={disabled}
            >
              <span className="min-w-0">
                {value ? locationName(value, locale) : placeholder || t('selectPlaceholder')}
              </span>
              <ChevronsUpDown className="h-4 w-4 shrink-0 opacity-50" />
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-[var(--radix-popover-trigger-width)] p-0" align="start">
            <Command shouldFilter={false}>
              <CommandInput
                className="min-w-0"
                aria-label={t('searchPlaceholder')}
                placeholder={t('searchPlaceholder')}
                value={query}
                onValueChange={(value) => {
                  setQuery(value);
                  setOptions([]);
                  setSearchFailed(false);
                  setLoading(value.length >= 2);
                }}
              />
              <CommandList>
                {loading && (
                  <div className="py-6 text-center text-sm text-muted-foreground flex items-center justify-center">
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    {t('searching')}
                  </div>
                )}

                {searchFailed && (
                  <div role="alert" className="p-3 text-sm">
                    <p>{t('searchFailed')}</p>
                    <Button
                      type="button"
                      variant="outline"
                      className="mt-2"
                      onClick={() => setRetry((n) => n + 1)}
                    >
                      {t('retry')}
                    </Button>
                  </div>
                )}
                {!loading && !searchFailed && options.length === 0 && query.length >= 2 && (
                  <CommandEmpty>{t('noResults')}</CommandEmpty>
                )}

                {!loading && options.length === 0 && query.length < 2 && (
                  <div className="py-6 text-center text-sm text-muted-foreground">
                    {t('minChars')}
                  </div>
                )}

                {!loading &&
                  options.map((option) => (
                    <CommandItem
                      key={option.picker?.osm ?? option.display_name}
                      value={`${option.name} ${option.display_name}`}
                      onSelect={() => {
                        onChange(option);
                        setOpen(false);
                        setQuery(''); // Reset query? Or keep it? Usually reset.
                      }}
                    >
                      <MapPin className="mr-2 h-4 w-4 text-muted-foreground shrink-0 mt-0.5 self-start" />
                      <div className="flex flex-col overflow-hidden">
                        <span className="truncate font-medium">{option.name}</span>
                        <span className="truncate text-xs text-muted-foreground">
                          {option.display_name}
                        </span>
                      </div>
                      {(option.picker
                        ? value?.picker?.osm === option.picker.osm
                        : value?.display_name === option.display_name) && (
                        <Check className="ml-auto h-4 w-4 opacity-100 shrink-0" />
                      )}
                    </CommandItem>
                  ))}
              </CommandList>
            </Command>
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
