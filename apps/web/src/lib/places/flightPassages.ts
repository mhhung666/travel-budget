import { airportPoint } from '../airports';
import { haversineKm } from '../geo';
import type { CanonicalPlace } from '@/types/common/location';

export type Passage = 'transfer' | 'flight';

export type FlightEvidence = {
  flight?: boolean;
  cancelled?: boolean;
  transfer?: boolean;
  from?: string | null;
  to?: string | null;
  route?: string[] | null;
  departure?: string | null;
  arrival?: string | null;
  endDayOffset?: number | null;
};
type DayPick = FlightEvidence & {
  source: 'day' | 'activity';
  result?: { place?: CanonicalPlace };
};

// Only extract two airport codes and flags from older activities. Neither the
// title nor booking details belong in the member map aggregation result.
const title = {
  $cond: [{ $eq: [{ $type: '$$activity.title' }, 'string'] }, '$$activity.title', ''],
};
const ticket = { $eq: ['$$activity.ticketDetails.kind', 'flight'] };
const canInfer = {
  $not: [
    {
      $in: [
        '$$activity.type',
        ['accommodation', 'sightseeing', 'food', 'shopping', 'ground_transport'],
      ],
    },
  ],
};
const route = /\b([A-Z]{3})\s*(?:→|➡|⇒|⟶|->|[-–—]|✈️?|to|TO|往|至|到|飛|去)\s*([A-Z]{3})\b/;
const airportDeparture =
  /(?:機場|机场|空港)\s*(?:出發|出发|出境|起飛|起飞|報到|报到|登機|登机|出発)|\bairport departure\b/;
const transfer =
  /轉機|转机|乗り?継ぎ?|\b(?:layover|flight connection|connecting flight|airport transit)\b/;
// Only project an airport ID from a paired pick, never the origin address.
// An unpaired pin can refer to either end of a legacy flight.
function pairedCode(field: 'location' | 'fromLocation') {
  const id = '$$activity.' + field + '.place.id';
  return {
    $cond: [
      {
        $and: [
          { $eq: ['$$activity.type', 'flight'] },
          { $eq: [{ $type: '$$activity.fromLocation' }, 'object'] },
          {
            $regexMatch: {
              input: { $cond: [{ $eq: [{ $type: id }, 'string'] }, id, ''] },
              regex: '^iata:[A-Z]{3}$',
            },
          },
        ],
      },
      { $substrBytes: [id, 5, 3] },
      null,
    ],
  };
}
const textPair = {
  $cond: [
    {
      $and: [
        { $eq: ['$$activity.type', 'flight'] },
        { $eq: [{ $type: '$$activity.locationName' }, 'string'] },
      ],
    },
    { $regexFind: { input: '$$activity.locationName', regex: '^' + route.source + '$' } },
    null,
  ],
};
export const flightProjection = {
  flight: {
    $or: [
      { $eq: ['$$activity.type', 'flight'] },
      ticket,
      {
        $and: [
          canInfer,
          { $regexMatch: { input: title, regex: airportDeparture.source, options: 'i' } },
        ],
      },
    ],
  },
  cancelled: { $and: [ticket, { $eq: ['$$activity.ticketDetails.fields.status', 'cancelled'] }] },
  from: {
    $ifNull: [
      { $cond: [ticket, '$$activity.ticketDetails.fields.from', null] },
      pairedCode('fromLocation'),
    ],
  },
  to: {
    $ifNull: [
      { $cond: [ticket, '$$activity.ticketDetails.fields.to', null] },
      pairedCode('location'),
    ],
  },
  departure: { $ifNull: ['$$activity.ticketDetails.fields.departure', '$$activity.time'] },
  arrival: { $ifNull: ['$$activity.ticketDetails.fields.arrival', '$$activity.endTime'] },
  endDayOffset: '$$activity.endDayOffset',
  route: {
    $let: {
      vars: {
        pair: { $ifNull: [textPair, { $regexFind: { input: title, regex: route.source } }] },
      },
      in: { $cond: [canInfer, '$$pair.captures', null] },
    },
  },
  transfer: {
    $and: [canInfer, { $regexMatch: { input: title, regex: transfer.source, options: 'i' } }],
  },
};

function leg(evidence: FlightEvidence) {
  if (evidence.cancelled) return;
  const { from, to, route } = evidence;
  if ((from && typeof from !== 'string') || (to && typeof to !== 'string')) return;
  // A partial ticket can corroborate a legacy title, but never splice two
  // contradictory routes together.
  const matched = (!from || from === route?.[0]) && (!to || to === route?.[1]);
  const a = airportPoint(from || (matched ? route?.[0] : undefined));
  const b = airportPoint(to || (matched ? route?.[1] : undefined));
  if (a && b && a.iata !== b.iata) return { from: a, to: b, evidence };
}

type Leg = NonNullable<ReturnType<typeof leg>>;

function connects(inbound: Leg, outbound: Leg) {
  const a = inbound.evidence,
    b = outbound.evidence;
  // Compare times at the hub when available. An earlier departure from
  // the origin alone cannot prove that the first flight arrived in time.
  const arrival = a.arrival ?? a.departure;
  return (
    inbound.to.iata === outbound.from.iata &&
    inbound.from.iata !== outbound.to.iata &&
    !a.endDayOffset &&
    (!arrival || !b.departure || arrival < b.departure)
  );
}

function atHub(place: CanonicalPlace, hub: Leg['to']) {
  if (place.id.startsWith('iata:')) return place.id === 'iata:' + hub.iata;
  // Older flight pins often point at the city instead of the terminal.
  // A connection at HKG must never turn the TPE endpoint into a transfer.
  return (
    place.countryCode === hub.countryCode &&
    haversineKm([place.lat, place.lon], [hub.lat, hub.lon]) <= (place.type === 'airport' ? 8 : 60)
  );
}

// Only suppress a city explicitly corroborated by the last airport. Nearby
// cities can share an airport, and a flight's own pin may be at the origin.
function arrivalOnly(place: CanonicalPlace, last: Leg, pins: DayPick[], legs: (Leg | undefined)[]) {
  const { to, evidence } = last;
  if (evidence.endDayOffset || (place.level !== 'city' && place.level !== 'admin1')) return false;
  // With no end date, a clock that goes backwards could mean an overnight flight.
  if (
    evidence.endDayOffset == null &&
    evidence.arrival &&
    evidence.departure &&
    evidence.arrival < evidence.departure
  )
    return false;
  // The airport catalogue can qualify a city with its district, e.g. Taichung (Qingshui).
  const city = to.city?.split(' (')[0].trim().toLowerCase();
  const name = place.names.en?.trim().toLowerCase();
  if (!city || !atHub(place, to) || (name !== city && name !== city + ' city')) return false;

  return pins.every((pin, i) => {
    if (pin.source === 'day' || pin.cancelled || pin.transfer || legs[i]) return true;
    const stop = pin.result?.place;
    if (stop?.type === 'airport') return true;
    if (pin.flight) return false; // An unknown onward leg makes the endpoint uncertain.
    if (stop) return stop.id !== place.id && stop.city?.id !== place.id && !atHub(stop, to);
    // Preserve an untimed or post-arrival activity even if it lacks a pin.
    return !!(
      !pin.endDayOffset &&
      pin.departure &&
      evidence.departure &&
      pin.departure < evidence.departure &&
      (!pin.arrival || pin.arrival <= evidence.departure)
    );
  });
}

/** One itinerary day only. Partners may lack a location. They can explain an
 * existing pin but must never manufacture a new one. */
export function dayPassages(pins: DayPick[], finalDay: boolean) {
  const legs = pins.map(leg);
  const flights = legs.filter((l): l is Leg => !!l);
  const arrivals = new Set<Leg>(),
    departures = new Set<Leg>();
  for (const inbound of flights) {
    for (const outbound of flights) {
      if (!connects(inbound, outbound)) continue;
      arrivals.add(inbound);
      departures.add(outbound);
    }
  }
  const endpoints = finalDay ? flights.filter((leg) => !arrivals.has(leg)) : [];
  return (position: number, place: CanonicalPlace): Passage | undefined => {
    const pin = pins[position];
    const current = legs[position];
    if (pin.cancelled) return 'flight';
    if (
      pin.source === 'day' &&
      endpoints.length === 1 &&
      arrivalOnly(place, endpoints[0], pins, legs)
    )
      return 'flight';
    // An airport chosen for the day may be the only pin on either leg.
    if (current && (arrivals.has(current) || departures.has(current))) {
      if (arrivals.has(current) && atHub(place, current.to)) return 'transfer';
      if (departures.has(current) && atHub(place, current.from)) return 'transfer';
      return 'flight';
    }
    if (!current && place.type === 'airport') {
      for (const inbound of arrivals) {
        if (atHub(place, inbound.to)) return 'transfer';
      }
    }
    if (pin.transfer) return 'transfer';
    if (pin.flight || current || place.type === 'airport') return 'flight';
  };
}
