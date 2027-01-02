import type { LeanActivity, LeanDay } from '../itineraryRead';
import { isLegType, primaryArea, legParts } from './transport';
import type { PlaceRef } from '@/types/common/location';
import { sortActivities } from '../itineraryActivities';
import { pickedRoutePoint, routeLookup, sameArea } from './routePoints';
import type { ItineraryRoute, RouteLeg, RoutePoint, RouteIssue } from './routeTypes';

// Shared read allowlist for the member map and admin proposal checks.
export const routeTicketFields = [
  'activities.ticketDetails.kind',
  ...[
    'from',
    'to',
    'fromCity',
    'toCity',
    'fromStation',
    'toStation',
    'pickup',
    'dropoff',
    'flightNumber',
    'trainNumber',
    'status',
    'departure',
    'arrival',
    'railDeparture',
    'railArrival',
  ].map((f) => 'activities.ticketDetails.fields.' + f),
];

type Movement = Pick<
  LeanActivity,
  | 'title'
  | 'type'
  | 'fromLocation'
  | 'location'
  | 'locationName'
  | 'ticketDetails'
  | 'time'
  | 'endTime'
  | 'endDayOffset'
>;
export type RouteDay = Pick<LeanDay, 'dayNumber' | 'location'> & {
  activities?: readonly Movement[];
};
const label = ({ name, names }: PlaceRef) => ({ name, names });

export function transportMode(a: Movement) {
  if (isLegType(a.type)) return a.type;
  if (a.type === 'transport') {
    if (a.ticketDetails?.kind === 'flight') return 'flight';
    if (a.ticketDetails?.kind === 'rail' || a.ticketDetails?.kind === 'car')
      return 'ground_transport';
  }
}

function timing(a: Movement) {
  const ticket = a.ticketDetails;
  const flight = ticket?.kind === 'flight' ? ticket.fields : undefined;
  const rail = ticket?.kind === 'rail' ? ticket.fields : undefined;
  return {
    time: a.time || flight?.departure || rail?.railDeparture || undefined,
    endTime: a.endTime || flight?.arrival || rail?.railArrival || undefined,
    service: flight?.flightNumber || rail?.trainNumber,
    endDayOffset: a.endDayOffset ?? null,
  };
}

type Lookup = ReturnType<typeof routeLookup>;
function textPoint(text: string, flight: boolean, find: Lookup, country?: string) {
  // Strip service numbers and annotations only at the edges. A substring
  // match inside an unknown station/venue is not reliable location evidence.
  const clean = text
    .trim()
    .replace(
      /^(?:航班號?|高[鐵铁]|新幹線|接送|接駁|巴士|客運|搭乘|乘坐|搭機|飛機|自|從|从|Flight|Train|Bus|JR|HSR)\s*[:：]?\s*/iu,
      ''
    )
    .replace(/^[A-Z0-9]{1,3}\s*\d{1,5}[A-Z]?\s*[:：·|]?\s*/iu, '')
    .replace(
      /\s*(?:[·|]\s*)?(?:\(?[A-Z]{1,3}\s*\d{1,5}[A-Z]?\)?|(?:班機|航班|接送|接駁|巴士|高鐵|新幹線))$/iu,
      ''
    );
  return find(text, flight, country) ?? find(clean, flight, country);
}

export function resolveMovement(a: Movement, mode: RouteLeg['mode'], find: Lookup) {
  const origin = pickedRoutePoint(a.fromLocation);
  const destination = pickedRoutePoint(a.location);
  const ticket = a.ticketDetails;
  const flight = mode === 'flight';
  const pair =
    flight && ticket?.kind === 'flight'
      ? [ticket.fields?.from, ticket.fields?.to]
      : !flight && ticket?.kind === 'rail'
        ? [ticket.fields?.fromStation, ticket.fields?.toStation]
        : !flight && ticket?.kind === 'car'
          ? [ticket.fields?.pickup, ticket.fields?.dropoff]
          : [];
  const flightCities =
    flight && ticket?.kind === 'flight' ? [ticket.fields?.fromCity, ticket.fields?.toCity] : [];
  const parts = [a.locationName, a.title].filter((s): s is string => !!s).map(legParts);
  if (parts.some((p) => p.length > 2)) return { kind: 'multiple' } as const;
  const text = parts.find((p) => p.length === 2);
  const lookup = (index: number, country?: string) => {
    const s = pair[index] || flightCities[index],
      t = text?.[index];
    return {
      ticket: s ? find(s, flight, country) : undefined,
      text: t ? textPoint(t, flight, find, country) : undefined,
    };
  };
  let departure = lookup(0),
    arrival = lookup(1);
  if (!flight) {
    const first = origin ?? departure.ticket ?? departure.text;
    const last = (origin && destination) ?? arrival.ticket ?? arrival.text;
    if (!first && last) departure = lookup(0, last.countryCode);
    if (!last && first) arrival = lookup(1, first.countryCode);
  }
  const { ticket: start, text: fromText } = departure;
  const { ticket: end, text: toText } = arrival;
  if (origin && !destination) return { kind: 'endpoints' } as const;
  // A paired pick designates both ends. A pre-existing single pin might
  // describe either terminal. Never use its position to invent a second end.
  const explicit = origin && destination;
  const from = origin ?? start ?? fromText;
  const to = explicit ?? end ?? toText;
  const clashes = (a?: RoutePoint, b?: RoutePoint) =>
    a &&
    b &&
    (a.id.startsWith('iata:') && b.id.startsWith('iata:') ? a.id !== b.id : !sameArea(a, b));
  if (
    clashes(start, from) ||
    clashes(end, to) ||
    clashes(from, fromText) ||
    clashes(to, toText) ||
    (flight && ((pair[0] && !start) || (pair[1] && !end)))
  )
    return { kind: 'conflict' } as const;
  if (!from || !to || from.id === to.id || (from.lat === to.lat && from.lon === to.lon))
    return { kind: 'endpoints', from, to } as const;
  return { from, to };
}

function connections(result: ItineraryRoute) {
  const { issues, stays, legs } = result;
  const gap = (fromDay: number, day: number, from: RoutePoint, to: RoutePoint) => {
    if (!sameArea(from, to))
      issues.push({ kind: 'missing', fromDay, day, from: label(from), to: label(to) });
  };
  const arrivals = new Map<number, RouteLeg>();

  const departures = new Map<number, RouteLeg>();
  const arrivalDay = (l: RouteLeg) => l.day + (l.endDayOffset ?? 0);
  for (const [index, leg] of legs.entries()) {
    const prev = legs[index - 1];
    const day = arrivalDay(leg);
    if (!departures.has(leg.day)) departures.set(leg.day, leg);
    if (!(leg.endDayOffset == null && leg.time && leg.endTime && leg.time > leg.endTime))
      arrivals.set(day, leg);
    if (prev && arrivalDay(prev) === leg.day) gap(leg.day, leg.day, prev.to, leg.from);
  }
  let cursor = 0,
    throughDay = 0;
  for (const [index, stay] of stays.entries()) {
    const { point, day } = stay;
    const previous = stays[index - 1];
    const arrival = arrivals.get(day);
    const departure = departures.get(day);
    if (
      arrival &&
      primaryArea(point) &&
      (arrival.to.type !== 'airport' ||
        arrival.to.cityId ||
        arrival.to.countryCode !== point.countryCode) &&
      !sameArea(arrival.to, point)
    )
      issues.push({
        kind: 'arrival',
        day,
        from: label(arrival.to),
        to: label(point),
        title: arrival.title,
      });
    if (!previous || previous.day + 1 !== day) continue;
    while (cursor < legs.length && legs[cursor].day < day)
      throughDay = Math.max(throughDay, arrivalDay(legs[cursor++]));
    if (day <= throughDay) continue;
    if (departure) gap(previous.day, day, previous.point, departure.from);
    else if (!arrival) gap(previous.day, day, previous.point, point);
  }
}

/** Only transport activities may create edges. Stays and warnings cannot
 * create flights, count visits, or supply a missing end of a journey. */
export function itineraryRoute(input: readonly RouteDay[]): ItineraryRoute {
  const result: ItineraryRoute = { legs: [], stays: [], issues: [], hasTransport: false };
  const days = [...input].sort((a, b) => a.dayNumber - b.dayNumber);
  const points: RoutePoint[] = [];
  for (const { dayNumber: day, location, activities } of days) {
    const point = pickedRoutePoint(location);
    if (point) {
      points.push(point);
      result.stays.push({ day, point });
    }
    if (location && !primaryArea(point))
      result.issues.push({
        kind: 'area',
        day,
        from: point ? label(point) : { name: location.name, names: {} },
      });
    for (const a of activities ?? []) {
      if (!transportMode(a)) continue;
      const pick = pickedRoutePoint(a.location);
      const origin = pickedRoutePoint(a.fromLocation);
      if (pick) points.push(pick);
      if (origin) points.push(origin);
    }
  }
  const find = routeLookup(points);
  for (const { dayNumber: day, activities } of days) {
    const movements = (activities ?? []).flatMap((a, index) => {
      const mode = transportMode(a);
      if (
        !mode ||
        (a.ticketDetails?.kind === 'flight' && a.ticketDetails.fields?.status === 'cancelled')
      )
        return [];
      return [{ a, mode, index, ...timing(a) }];
    });
    for (const { a, mode, index, ...times } of sortActivities(movements)) {
      result.hasTransport = true;
      const title = a.title;
      if (times.endDayOffset == null && times.time && times.endTime && times.endTime < times.time)
        result.issues.push({ kind: 'offset', day, title });
      const movement = resolveMovement(a, mode, find);
      if (movement.kind) {
        const issue: RouteIssue = { kind: movement.kind, day, title };
        if (movement.from) issue.from = label(movement.from);
        if (movement.to) issue.to = label(movement.to);
        result.issues.push(issue);
      } else {
        result.legs.push({ id: day + '-' + index, day, title, mode, ...times, ...movement });
      }
    }
  }
  connections(result);
  result.issues.sort((a, b) => a.day - b.day);
  return result;
}
