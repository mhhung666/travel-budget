import type { ItineraryRoute, RoutePoint, RouteLeg } from '@/lib/places/routeTypes';
import { placeLabel, placeSearchKey } from '@/lib/places/labels';
import { kindFilter, regionLabel, type FootprintOptions } from '@/lib/places/footprints';

export function routePointName(point: RoutePoint, locale: string) {
  const name = placeLabel(point, locale);
  const code = point.id.startsWith('iata:') ? point.id.slice(5) : '';
  return code && !name.includes(code) ? name + ' (' + code + ')' : name;
}

export function serviceName(leg: RouteLeg) {
  return leg.service && !leg.title.includes(leg.service)
    ? leg.title + ' · ' + leg.service
    : leg.title;
}

// Apply filters to each real leg. Never stitch the neighbours of a hidden link.
export function filterRoute(
  route: ItineraryRoute,
  filters: Pick<FootprintOptions, 'filter' | 'region' | 'search'>,
  tripName: string,
  countries: Intl.DisplayNames | null
) {
  const { region, filter } = filters;
  const query = placeSearchKey(filters.search);
  if (!query && !region && filter === 'all') return route;
  const allowed = (p: RoutePoint) =>
    (!region || region === p.countryCode) && (filter === 'all' || filter === kindFilter(p.type));
  const matches = (s: string) => placeSearchKey(s).includes(query);
  const wholeTrip = !query || matches(tripName);
  const named = (p: RoutePoint) =>
    wholeTrip ||
    [
      p.name,
      ...Object.values(p.names),
      regionLabel(p.countryCode, countries),
      p.id.startsWith('iata:') ? p.id.slice(5) : '',
    ].some(matches);
  return {
    ...route,
    stays: route.stays.filter(({ point }) => allowed(point) && named(point)),
    legs: route.legs.filter(
      (l) =>
        allowed(l.from) &&
        allowed(l.to) &&
        (named(l.from) || named(l.to) || matches(serviceName(l)))
    ),
    issues: [],
  };
}
