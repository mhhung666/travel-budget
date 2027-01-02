import { locales, type Locale } from '@/i18n/routing';
import type { Location } from '@/types/common/location';
import { airportPoint } from '../airports';
import { namedAirport } from './airportNames';
import { placeSearchKey } from './labels';
import { resolveLocation } from './resolve';

type Airport = NonNullable<ReturnType<typeof namedAirport>>;

// Use the same airfield reference point as a ticket. A landmark's rejection
// bounds are never coordinates. An unresolvable entry cannot create a pick.
function airportLocation(port: Airport, locale: Locale) {
  const point = airportPoint(port.id.slice(5));
  if (!point?.countryCode) return;
  const name = port.names[locale];
  const location = resolveLocation({
    name,
    names: port.names,
    display_name: [name + ' (' + point.iata + ')', point.city, point.countryCode]
      .filter(Boolean)
      .join(', '),
    country_code: point.countryCode,
    lat: point.lat,
    lon: point.lon,
  });
  if (location?.place?.id === port.id && location.place.countryCode === point.countryCode)
    return { ...location, place: location.place };
}

export function searchAirports(query: string, locale: Locale) {
  const exact = namedAirport(query);
  const osaka = ['大阪機場', '大阪空港', 'osakaairport'].includes(placeSearchKey(query));
  if (!exact && !osaka) return;
  const ports = exact ? [exact] : [namedAirport('KIX'), namedAirport('ITM')];
  return ports.flatMap((port) => (port && airportLocation(port, locale)) ?? []);
}

// A server-issued selection without an OSM picker must still be a current,
// exact directory result. Rebuild it rather than trusting stored metadata.
export function selectedAirport(raw: Location) {
  const port = namedAirport(raw.name);
  if (!port) return;
  const locale = locales.find((l) => port.names[l] === raw.name);
  const pick = locale && airportLocation(port, locale);
  if (
    pick &&
    pick.lat === raw.lat &&
    pick.lon === raw.lon &&
    pick.country_code === raw.country_code &&
    pick.display_name === raw.display_name
  )
    return pick;
}
