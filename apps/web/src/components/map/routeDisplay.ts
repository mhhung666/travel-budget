import { itineraryActivityTiming } from '@travel-budget/contracts';
import type { ItineraryRoute, RoutePoint, RouteLeg } from '@/lib/places/routeTypes';
import { placeLabel, placeSearchKey } from '@/lib/places/labels';
import { matchesAirport } from '@/lib/places/airportNames';
import { kindFilter, regionLabel, type FootprintOptions } from '@/lib/places/footprints';

export function routePointName(point: RoutePoint, locale: string) {
  const name = placeLabel(point, locale);
  const code = point.id.startsWith('iata:') ? point.id.slice(5) : '';
  return code && !name.includes(code) ? name + ' (' + code + ')' : name;
}

export function serviceName(leg: RouteLeg) {
  const title = leg.sameFlightTitles
    ? [...new Set([leg.title, ...leg.sameFlightTitles])].join(' · ')
    : leg.title;
  return leg.service && !title.includes(leg.service) ? title + ' · ' + leg.service : title;
}

// Only the original, still-visible pair may share an interchange.
export function transferOrigin(legs: RouteLeg[], index: number) {
  const previous = legs[index - 1];
  return previous && previous.id === legs[index]?.transferFrom ? previous.to : undefined;
}

/** Use calendar days in both the list and arrow title. Older trips can have
 * times without an explicit arrival day. Never infer an overnight journey. */
export function routeTimingLabel(
  leg: Pick<RouteLeg, 'day' | 'time' | 'endTime' | 'endDayOffset'>,
  startDate: string | undefined,
  t: (key: 'routeDay' | 'routeUnconfirmed', values?: { day: number }) => string,
  context: 'leg' | 'warning' = 'leg'
) {
  const timing = itineraryActivityTiming({
    startDate: startDate ?? null,
    dayNumber: leg.day,
    time: leg.time ?? null,
    endTime: leg.endTime ?? null,
    endDayOffset: leg.endDayOffset,
  });
  const dateLabel = (day: number, date: string | null) =>
    [day > 0 && t('routeDay', { day }), date].filter(Boolean).join(' · ');
  // The warning already includes the departure day number in its message.
  const start = context === 'warning' ? timing.startDate : dateLabel(leg.day, timing.startDate);
  const end =
    timing.endDayNumber !== null && timing.endDayNumber !== leg.day
      ? dateLabel(timing.endDayNumber, timing.endDate) || '(' + leg.endDayOffset + ')'
      : timing.needsEndDateConfirmation
        ? t('routeUnconfirmed')
        : leg.endTime && timing.endDate;
  const arrival = [end, leg.endTime].filter(Boolean).join(' ');
  const departure = [start, leg.time || (leg.endTime && '—')].filter(Boolean).join(' ');
  return arrival ? departure + ' → ' + arrival : departure;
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
    matchesAirport(p.id, query) ||
    [p.name, ...Object.values(p.names), regionLabel(p.countryCode, countries)].some(matches);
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
