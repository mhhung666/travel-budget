import type { LeanActivity, LeanDay } from '../itineraryRead';
import { isLegType, primaryArea, legParts, ticketEnds } from './transport';
import type { Location, PlaceRef } from '@/types/common/location';
import { sortActivities } from '../itineraryActivities';
import { dayNumberForDate, toDateOnly } from '../itineraryDayTarget';
import {
  differentTerminals,
  pickedRoutePoint,
  routeLookup,
  sameArea,
  sameFlightEndpoint,
} from './routePoints';
import type { ItineraryRoute, RouteLeg, RoutePoint, RouteIssue, RouteStay } from './routeTypes';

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
> &
  Partial<Pick<LeanActivity, '_id' | 'revision'>>;
export type RouteDay = Pick<LeanDay, 'dayNumber' | 'location'> & {
  activities?: readonly Movement[];
};
type Report = (issue: RouteIssue, ...sources: (Movement | Location | RoutePoint)[]) => void;
type Step = { day: number; leg?: RouteLeg };
type RouteOptions = {
  startDate?: Date | string | null;
  endDate?: Date | string | null;
  onIssue?: Report;
};
const label = ({ name, names }: PlaceRef) => ({ name, names });
function conflictLabel(point: RoutePoint) {
  const code = /^iata:([A-Z]{3})$/.exec(point.id)?.[1];
  return code ? { ...label(point), code } : label(point);
}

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
function ambiguousArrival({
  time,
  endTime,
  endDayOffset,
}: Pick<RouteLeg, 'time' | 'endTime' | 'endDayOffset'>) {
  return endDayOffset == null && time && endTime && endTime < time;
}

function sameScheduledFlight(a: RouteLeg, b: RouteLeg) {
  return (
    a.mode === 'flight' &&
    b.mode === 'flight' &&
    a.day === b.day &&
    !!a.service &&
    a.service === b.service &&
    !!a.time &&
    a.time === b.time &&
    !!a.endTime &&
    a.endTime === b.endTime &&
    a.endDayOffset === b.endDayOffset &&
    !ambiguousArrival(a) &&
    a.from.id.startsWith('iata:') &&
    a.to.id.startsWith('iata:') &&
    a.from.id === b.from.id &&
    a.to.id === b.to.id
  );
}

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
  const pair = ticketEnds(mode, ticket);
  const airportCodes =
    flight && ticket?.kind === 'flight' ? [ticket.fields?.from, ticket.fields?.to] : [];
  const parts = [a.locationName, a.title].filter((s): s is string => !!s).map(legParts);
  if (parts.some((p) => p.length > 2)) return { kind: 'multiple' } as const;
  const pairs = parts.filter((p) => p.length === 2);
  const lookup = (index: number, country?: string) => {
    const s = pair[index];
    return {
      ticket: s ? find(s, flight, country) : undefined,
      text: pairs.map((p) => textPoint(p[index], flight, find, country)),
    };
  };
  let departure = lookup(0),
    arrival = lookup(1);
  if (!flight) {
    const first = origin ?? departure.ticket ?? departure.text.find(Boolean);
    const last = (origin && destination) ?? arrival.ticket ?? arrival.text.find(Boolean);
    if (!first && last) departure = lookup(0, last.countryCode);
    if (!last && first) arrival = lookup(1, first.countryCode);
  }
  const { ticket: start } = departure;
  const { ticket: end } = arrival;
  // An explicit station pair in the title can refine generic city picks.
  // Never splice an origin and destination from two incomplete labels.
  const complete = pairs.some((_, i) => departure.text[i] && arrival.text[i]);
  const evidence = (text: (RoutePoint | undefined)[]) => (complete ? text : text.slice(0, 1));
  if (origin && !destination) return { kind: 'endpoints' } as const;
  // A paired pick designates both ends. A pre-existing single pin might
  // describe either terminal. Never use its position to invent a second end.
  const explicit = origin && destination;
  // For flights an airport is more precise than the city that it serves.
  // Compare every source to it, so a city between two IATA codes cannot hide a conflict.
  function endpoint(...candidates: (RoutePoint | undefined)[]) {
    const values = candidates.filter((point): point is RoutePoint => !!point);
    const first = flight
      ? (values.find((point) => point.id.startsWith('iata:')) ??
        values.find((point) => point.type === 'airport') ??
        values[0])
      : values[0]?.approximate
        ? (values.find((point) => point.id.startsWith('station:') || point.type === 'airport') ??
          values[0])
        : values[0];
    const agrees = flight ? sameFlightEndpoint : sameArea;
    return { point: first, conflict: values.find((other) => !agrees(first, other)) };
  }
  const { point: from, conflict: fromConflict } = endpoint(
    origin,
    start,
    ...evidence(departure.text)
  );
  const { point: to, conflict: toConflict } = endpoint(explicit, end, ...evidence(arrival.text));
  if (fromConflict || toConflict || (airportCodes[0] && !start) || (airportCodes[1] && !end))
    return {
      kind: 'conflict',
      from,
      to,
      alternativeFrom: fromConflict ?? (airportCodes[0] && !start ? null : undefined),
      alternativeTo: toConflict ?? (airportCodes[1] && !end ? null : undefined),
    } as const;
  if (!from || !to || from.id === to.id || (from.lat === to.lat && from.lon === to.lon))
    return { kind: 'endpoints', from, to } as const;
  return { from, to };
}

// Two airports serving a confirmed city count as a return to that city,
// but for a transfer they still need a separate ground leg.
function returnedTo(point: RoutePoint, origin: RoutePoint) {
  return (
    sameArea(point, origin) ||
    (point.type === 'airport' &&
      origin.type === 'airport' &&
      point.countryCode === origin.countryCode &&
      !!point.cityId &&
      point.cityId === origin.cityId)
  );
}

function hasArrivalActivity(leg: RouteLeg, activities?: readonly Movement[]) {
  return activities?.some((activity) => {
    if (isLegType(activity.type) || activity.type === 'transport') return false;
    if (leg.endTime && activity.time && activity.time < leg.endTime) return false;
    const point = pickedRoutePoint(activity.location);
    return point && sameArea(point, leg.to);
  });
}

function connections(
  result: ItineraryRoute,
  steps: Step[],
  activities: Map<RouteLeg, Movement>,
  days: readonly RouteDay[],
  report: Report,
  finalDay?: number
) {
  const { stays, legs } = result;
  const byDay = new Map(days.map((day) => [day.dayNumber, day.activities]));
  const arrivalDay = (l: RouteLeg) => l.day + (l.endDayOffset ?? 0);
  const gap = (before: RouteStay | RouteLeg, after: RouteStay | RouteLeg) => {
    const from = 'point' in before ? before.point : before.to;
    const to = 'point' in after ? after.point : after.from;
    const fromDay = 'point' in before ? before.day : arrivalDay(before);
    if (!sameArea(from, to))
      report(
        { kind: 'missing', fromDay, day: after.day, from: label(from), to: label(to) },
        'point' in before ? from : activities.get(before)!,
        'point' in after ? to : activities.get(after)!
      );
    else if (
      'mode' in before &&
      'mode' in after &&
      fromDay === after.day &&
      !ambiguousArrival(before) &&
      differentTerminals(from, to) &&
      (!before.endTime || !after.time || before.endTime <= after.time)
    )
      after.transferFrom = before.id;
  };
  const arrivals = new Map<number, RouteLeg>();
  const departures = new Map<number, RouteLeg>();
  // An airport transfer before the outbound flight can be the first leg.
  // Use only witnessed origins, never the user's country or a guessed home.
  const origin = legs[0];
  const outbound = legs.find((leg) => leg.mode === 'flight' && leg.day === 1);
  const home = (leg: RouteLeg, day: number) =>
    day === finalDay &&
    leg === legs.at(-1) &&
    origin.day === 1 &&
    leg !== origin &&
    (returnedTo(leg.to, origin.from) ||
      (outbound && leg !== outbound && returnedTo(leg.to, outbound.from)));
  const incomplete = new Set<number>();
  for (const [index, step] of steps.entries()) {
    const { leg } = step;
    // An unresolved activity is already identified. Don't compare its neighbours
    // as if it didn't exist or report another gap from the day's stay.
    if (!leg) {
      incomplete.add(step.day);
      arrivals.delete(step.day);
      continue;
    }
    const prev = steps[index - 1];
    const day = arrivalDay(leg);
    if (prev?.day !== leg.day) departures.set(leg.day, leg);
    // Continuing overnight means the preceding transfer is not a stay.
    if (day > leg.day) arrivals.delete(leg.day);
    if (!ambiguousArrival(leg)) arrivals.set(day, leg);
    if (prev?.leg && arrivalDay(prev.leg) === leg.day) gap(prev.leg, leg);
  }
  let cursor = 0,
    throughDay = 0;
  const overnight = new Map<number, RouteLeg>();
  for (const [index, stay] of stays.entries()) {
    const { point, day } = stay;
    const previous = stays[index - 1];
    const arrival = arrivals.get(day);
    const departure = departures.get(day);
    // A travel day may still be labelled for the city the night leg left.
    // Continue checking from the actual arrival without rewriting the stay.
    if (arrival && arrival.day < day && sameArea(arrival.from, point)) overnight.set(day, arrival);
    if (
      arrival &&
      !overnight.has(day) &&
      !home(arrival, day) &&
      primaryArea(point) &&
      (arrival.to.type !== 'airport' ||
        arrival.to.cityId ||
        arrival.to.countryCode !== point.countryCode) &&
      !sameArea(arrival.to, point) &&
      // A confirmed stop after a night flight can precede a different
      // overnight city. It explains the arrival, never an extra route leg.
      !(arrival.day !== day && hasArrivalActivity(arrival, byDay.get(day)))
    )
      report(
        {
          kind: 'arrival',
          day,
          from: label(arrival.to),
          to: label(point),
          title: arrival.title,
        },
        activities.get(arrival)!,
        point
      );
    if (!previous || previous.day + 1 !== day) continue;
    while (cursor < legs.length && legs[cursor].day < day)
      throughDay = Math.max(throughDay, arrivalDay(legs[cursor++]));
    if (day <= throughDay) continue;
    if (!departure && (arrival || incomplete.has(day))) continue;
    // A stale overnight label can disagree with a recorded arrival. Keep
    // the area warning, but don't ask for the same ride a second time.
    const last = arrivals.get(previous.day);
    if (last && sameArea(last.to, departure?.from ?? point)) continue;
    gap(overnight.get(previous.day) ?? previous, departure ?? stay);
  }
}

/** Only transport activities may create edges. Stays and warnings cannot
 * create flights, count visits, or supply a missing end of a journey. */
export function itineraryRoute(
  input: readonly RouteDay[],
  options: RouteOptions = {}
): ItineraryRoute {
  const result: ItineraryRoute = { legs: [], stays: [], issues: [], hasTransport: false };
  const sources = new Map<RouteLeg, Movement>();
  const steps: Step[] = [];
  const report: Report = (issue, ...evidence) => {
    options.onIssue?.(issue, ...evidence);
    result.issues.push(issue);
  };
  const days = [...input].sort((a, b) => a.dayNumber - b.dayNumber);
  const points: RoutePoint[] = [];
  for (const { dayNumber: day, location, activities } of days) {
    const point = pickedRoutePoint(location);
    if (point) {
      points.push(point);
      result.stays.push({ day, point });
    }
    if (location && !primaryArea(point))
      report(
        {
          kind: 'area',
          day,
          from: point ? label(point) : { name: location.name, names: {} },
        },
        location
      );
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
      if (ambiguousArrival(times)) report({ kind: 'offset', day, title }, a);
      const movement = resolveMovement(a, mode, find);
      if (movement.kind) {
        steps.push({ day });
        const issue: RouteIssue = { kind: movement.kind, day, title };
        const describe = movement.kind === 'conflict' ? conflictLabel : label;
        if (movement.from) issue.from = describe(movement.from);
        if (movement.to) issue.to = describe(movement.to);
        if (movement.kind === 'conflict') {
          const { time, endTime, endDayOffset } = times;
          issue.pendingLeg = { index: result.legs.length, mode, time, endTime, endDayOffset };
          const { alternativeFrom, alternativeTo } = movement;
          if (alternativeFrom !== undefined)
            issue.alternativeFrom = alternativeFrom && conflictLabel(alternativeFrom);
          if (alternativeTo !== undefined)
            issue.alternativeTo = alternativeTo && conflictLabel(alternativeTo);
        }
        report(issue, a);
      } else {
        const leg: RouteLeg = { id: day + '-' + index, day, title, mode, ...times, ...movement };
        const previous = steps.at(-1)?.leg;
        if (previous && sameScheduledFlight(previous, leg)) {
          (previous.sameFlightTitles ??= []).push(title);
          continue;
        }
        steps.push({ day, leg });
        sources.set(leg, a);
        result.legs.push(leg);
      }
    }
  }
  // A sparse calendar's last entry is not necessarily the end of the trip.
  const start = toDateOnly(options.startDate),
    end = toDateOnly(options.endDate);
  if (start) result.startDate = start;
  const finalDay = start && end && end >= start ? dayNumberForDate(start, end) : undefined;
  connections(result, steps, sources, days, report, finalDay);
  result.issues.sort((a, b) => a.day - b.day);
  return result;
}
