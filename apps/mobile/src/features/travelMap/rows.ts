import type { MapTrip } from '@travel-budget/contracts';
import type { MapPlace } from '@travel-budget/companion';
import regions from '@/i18n/mapRegions.json';
import { formatIcuMessage } from '@/i18n/icu';
import { mapMessages } from '@/i18n/mapMessages';
import type { AppLocale } from '@/i18n/messages';
import { visits, type mapModel } from './model';

export interface MapRow {
  key: string;
  title: string;
  detail?: string;
  badge?: string;
  target: { id: string } | { places: string[] };
}

// Column order matches scripts/generate-map-labels.mjs.
const countryColumns = { zh: 0, 'zh-CN': 1, en: 2, jp: 3 } satisfies Record<AppLocale, number>;
const countryLabels: Record<string, string[]> = regions;

export function mapRows(
  data: ReturnType<typeof mapModel>,
  selection: MapPlace[],
  locale: AppLocale
) {
  const t = mapMessages[locale],
    name = (code?: string) =>
      code ? (countryLabels[code]?.[countryColumns[locale]] ?? code) : undefined;
  const placeCountry = (place: MapPlace) => {
    const country = name(place.countryCode);
    return country === place.name ? undefined : country;
  };
  const label = (pattern: string, count: number) => formatIcuMessage(locale, pattern, { count });
  const { pins, shown, missing, countries, layer } = data;
  const tripRow = (trip: MapTrip): MapRow => ({
    key: trip.id,
    title: trip.name || t.unnamed,
    detail: trip.startDate
      ? [
          trip.startDate,
          ...(trip.endDate && trip.endDate !== trip.startDate ? [trip.endDate] : []),
        ].join(' – ')
      : trip.endDate || t.undated,
    target: { id: trip.id },
  });
  const placeRow = (p: MapPlace): MapRow => ({
    key: p.key,
    title: p.name || t.unnamed,
    detail: placeCountry(p),
    badge:
      layer === 'density'
        ? label(t.heatVisits, data.weight(p))
        : p.planned && layer === 'countries'
          ? t.countryPlanned
          : p.tripIds.length > 1
            ? label(t.tripCount, p.tripIds.length)
            : undefined,
    target: { places: [p.key] },
  });
  let title: string, detail: string | undefined, rows: MapRow[];
  if (selection.length === 1) {
    const place = selection[0];
    const related = visits(shown, place);
    title = place.name || t.unnamed;
    detail = [
      placeCountry(place),
      label(!place.planned && related.length > 1 ? t.revisited : t.tripCount, related.length),
    ]
      .filter(Boolean)
      .join(' · ');
    rows = related.map(tripRow);
  } else if (selection.length) {
    const code = selection[0].countryCode;
    const country =
      layer === 'countries' && code && selection.every((p) => p.countryCode === code)
        ? name(code)
        : undefined;
    title = country || label(t.nearby, selection.length);
    detail = country ? label(t.countryCities, selection.length) : undefined;
    rows = selection.map(placeRow);
  } else if (layer === 'countries') {
    title = t.country;
    detail = countries.length ? undefined : t.noCountries;
    rows = countries.map((c) => ({
      key: c.code,
      title: name(c.code) ?? c.code,
      detail: c.visits ? label(t.heatVisits, c.visits) : undefined,
      badge: c.planned ? t.countryPlanned : label(t.countryCities, c.keys.length),
      target: { places: c.keys },
    }));
  } else if (layer === 'density') {
    title = t.selectedDays;
    detail = pins.length ? undefined : t.heatEmpty;
    rows = pins.map(placeRow);
  } else {
    title = formatIcuMessage(locale, layer === 'planned' ? t.plannedSummary : t.pastSummary, {
      trips: shown.length,
      places: pins.length,
    });
    const countryCount = new Set(pins.map((p) => p.countryCode).filter(Boolean)).size;
    detail = !pins.length
      ? shown.length
        ? t.missingLocation
        : t.noPlaces
      : countryCount
        ? label(t.regions, countryCount)
        : undefined;
    rows = pins.map(placeRow);
    for (const trip of missing) rows.push(tripRow(trip));
  }
  return {
    title,
    detail,
    rows,
    missingHeading:
      selection.length === 0 &&
      pins.length > 0 &&
      missing.length > 0 &&
      (layer === 'planned' || layer === 'footprints')
        ? label(t.noCoordinates, missing.length)
        : null,
  };
}
