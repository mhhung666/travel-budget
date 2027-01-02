import { dayNumberForDate } from '@/lib/itineraryDayTarget';
import { itineraryRoute, type RouteDay } from '@/lib/places/itineraryRoute';
import {
  isLegType,
  legParts,
  primaryArea,
  sameEndpoint,
  transportText,
} from '@/lib/places/transport';
import type { RouteIssue } from '@/lib/places/routeTypes';
import type { Location } from '@/types/common/location';
import type { CalendarDay, DayProposal } from './itineraryProposal';
import type { PlannedDay } from './itineraryEdits';

type Movement = NonNullable<RouteDay['activities']>[number] & { _id?: { toString(): string } };
type Change = RouteDay & {
  activities: readonly Movement[];
  areaChanged?: boolean;
};
export type RouteReview = {
  routeIssues?: RouteIssue[];
  routeError?: 'INVALID_DAY_PLACE' | 'TRANSPORT_DETAILS_REQUIRED';
};

export function editedRoutes(days: PlannedDay[]): Change[] {
  return days.map(({ dayNumber, source, location, activities }) => ({
    dayNumber,
    activities,
    areaChanged: location !== undefined,
    location: location === undefined ? source?.location : location,
  }));
}

// Build the same calendar the confirmation will apply. A reschedule must
// replace the original flight, not introduce a second arrival.
export function proposedRoutes(
  start: string,
  calendar: CalendarDay[],
  days: DayProposal[],
  points: ReadonlyMap<string, Location>
): Change[] {
  const byDay = new Map(calendar.map((d) => [d.dayNumber, d]));
  return days.map((day) => {
    const dayNumber = dayNumberForDate(start, day.date);
    const current = byDay.get(dayNumber);
    const prior = current?.activities ?? [];
    const activities =
      day.kind === 'append'
        ? [
            ...prior,
            ...day.activities.map((a) => ({
              type: a.type,
              title: a.title,
              time: a.time,
              endTime: a.endTime,
              endDayOffset: a.endDayOffset,
              locationName: transportText(a.locationName ?? '', a.type),
              fromLocation: a.fromPlace && points.get(a.fromPlace.id),
              location: a.place && points.get(a.place.id),
            })),
          ]
        : prior.map((a) =>
            a._id.toString() === day.activityId.toLowerCase()
              ? { ...a, time: day.time, endTime: day.endTime, endDayOffset: day.endDayOffset }
              : a
          );
    return { dayNumber, location: current?.location, activities };
  });
}

function legError(a: Movement, old?: Movement): RouteIssue['kind'] | undefined {
  if (!isLegType(a.type) || a === old) return;
  if (
    a.time &&
    a.endTime &&
    a.endTime < a.time &&
    a.endDayOffset == null &&
    (!old || old.time !== a.time || old.endTime !== a.endTime || old.endDayOffset != null)
  )
    return 'offset';
  if (a.title !== old?.title && legParts(a.title).length > 2) return 'multiple';
  // A legacy one-pin activity can still receive a note, ticket or new time.
  if (
    old &&
    a.type === old.type &&
    a.fromLocation === old.fromLocation &&
    a.location === old.location &&
    a.locationName === old.locationName
  )
    return;
  if (a.fromLocation && a.location && !sameEndpoint(a.fromLocation, a.location)) return;
  const parts = legParts(a.locationName ?? '');
  if (parts.length > 2) return 'multiple';
  if (
    a.location ||
    a.fromLocation ||
    parts.length !== 2 ||
    !parts[0] ||
    !parts[1] ||
    parts[0].toLowerCase() === parts[1].toLowerCase()
  )
    return 'endpoints';
}

// Only new assignments and new/changed transport fields can block a write.
// Warnings about surrounding days are computed from the post-edit route.
// The public MCP response never receives these labels or activity titles.
export function reviewRoutes(calendar: CalendarDay[], changes: Change[], includeWarnings = true) {
  const byDay = new Map<number, RouteDay>(calendar.map((d) => [d.dayNumber, d]));
  const old = new Map(
    calendar.flatMap((d) =>
      (d.activities ?? []).flatMap((a) => (a._id ? [[a._id.toString(), a] as const] : []))
    )
  );
  const owners = new Map<number, number>();
  const results = new Map<number, RouteReview>();
  const extra: RouteIssue[] = [];
  for (const change of changes) {
    const day = change.dayNumber;
    const row: RouteReview = {};
    results.set(day, row);
    byDay.set(day, change);
    if (change.areaChanged && change.location && !primaryArea(change.location.place))
      row.routeError = 'INVALID_DAY_PLACE';
    for (const a of change.activities) {
      if (!isLegType(a.type)) continue;
      const previous = a._id ? old.get(a._id.toString()) : undefined;
      if (a !== previous && a.endDayOffset) owners.set(day + a.endDayOffset, day);
      const kind = legError(a, previous);
      if (kind) {
        row.routeError ??= 'TRANSPORT_DETAILS_REQUIRED';
        extra.push({ kind, day, title: a.title });
      }
    }
  }
  if (!includeWarnings) return results;
  const { issues } = itineraryRoute([...byDay.values()]);
  for (const issue of extra) {
    if (
      !issues.some((i) => i.kind === issue.kind && i.day === issue.day && i.title === issue.title)
    )
      issues.push(issue);
  }
  for (const issue of issues) {
    const row = results.get(issue.day) ?? results.get(issue.fromDay ?? owners.get(issue.day) ?? -1);
    if (row) (row.routeIssues ??= []).push(issue);
  }
  return results;
}
