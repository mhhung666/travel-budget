import type { TicketFields } from '@travel-budget/contracts';
import type { Location, PlaceType } from '@/types/common/location';

// Towns and villages with their own municipal identity (e.g. Hakuba) are
// overnight areas. Neighbourhoods and individual venues belong on activities.
export function primaryArea(place?: { type: PlaceType }) {
  return place?.type === 'city' || place?.type === 'town';
}

export function isLegType(type?: string): type is 'flight' | 'ground_transport' {
  return type === 'flight' || type === 'ground_transport';
}

export function sameEndpoint(a?: Location | null, b?: Location | null) {
  if (!a || !b) return false;
  return (
    (a.lat === b.lat && a.lon === b.lon) ||
    (!!a.place && a.place.id === b.place?.id) ||
    (!!a.picker && a.picker.osm === b.picker?.osm)
  );
}

const separator = /(?:[-=]>|[→➜⇒⟶➡✈]\uFE0F?|[–—]|\s-\s|\bto\b|前往|飛往|飞往|往|至|到)/iu;
export function legParts(text: string) {
  return text
    .normalize('NFKC')
    .replace(/^\s*✈\uFE0F?\s*/u, '')
    .replace(/\b([A-Z]{3})-(?=[A-Z]{3}\b)/gi, '$1→')
    .split(separator)
    .map((s) => s.trim());
}

// Only normalize explicit pairs. Single, historical venue labels must
// never be expanded with a guessed city or treated as confirmed points.
export function transportText(text: string, type: string) {
  if (!isLegType(type)) return text;
  const parts = legParts(text);
  if (parts.length !== 2 || parts.some((p) => !p)) return text;
  return parts
    .map((p) => (type === 'flight' && /^[a-zA-Z]{3}$/.test(p) ? p.toUpperCase() : p))
    .join(' → ');
}

type Ticket = { kind: string; fields: TicketFields };
export type TransportInput = {
  type: string;
  title: string;
  location?: Location | null;
  fromLocation?: Location | null;
  locationName?: string;
  ticketDetails?: Ticket | null;
  time?: string | null;
  endTime?: string | null;
  endDayOffset?: number | null;
};

export function ticketEnds(mode: 'flight' | 'ground_transport', ticket?: Ticket | null) {
  const f = ticket?.fields;
  if (mode === 'flight' && ticket?.kind === 'flight')
    return [f?.from || f?.fromCity, f?.to || f?.toCity];
  if (mode === 'ground_transport') {
    if (ticket?.kind === 'rail') return [f?.fromStation, f?.toStation];
    if (ticket?.kind === 'car') return [f?.pickup, f?.dropoff];
  }
  return [];
}

function samePick(a?: Location | null, b?: Location | null) {
  return (!a && !b) || a === b || sameEndpoint(a, b);
}

// Keep existing incomplete data editable. New legs, route changes and
// newly ambiguous end times must be fixed at the point of entry.
export function transportProblem(
  a: TransportInput,
  old?: TransportInput
): 'endpoints' | 'multiple' | 'offset' | undefined {
  if (!isLegType(a.type) || a === old) return;
  if (
    a.time &&
    a.endTime &&
    a.endTime < a.time &&
    a.endDayOffset == null &&
    (!old ||
      a.type !== old.type ||
      old.time !== a.time ||
      old.endTime !== a.endTime ||
      old.endDayOffset != null)
  )
    return 'offset';
  if (a.title !== old?.title && legParts(a.title).length > 2) return 'multiple';
  const text = a.locationName?.trim() ?? '';
  const ends = ticketEnds(a.type, a.ticketDetails);
  if (
    old &&
    a.type === old.type &&
    samePick(a.fromLocation, old.fromLocation) &&
    samePick(a.location, old.location) &&
    text === (old.locationName?.trim() ?? '')
  ) {
    const previous = ticketEnds(a.type, old.ticketDetails);
    if (previous[0] === ends[0] && previous[1] === ends[1]) return;
  }
  if (a.fromLocation || a.location) {
    if (a.fromLocation && a.location && !text && !sameEndpoint(a.fromLocation, a.location)) return;
    return 'endpoints';
  }
  const parts = text ? legParts(text) : ends;
  if (parts.length > 2) return 'multiple';
  if (
    !parts[0]?.trim() ||
    !parts[1]?.trim() ||
    parts[0].trim().toLowerCase() === parts[1].trim().toLowerCase()
  )
    return 'endpoints';
}
