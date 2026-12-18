import { dateSchema } from './primitives.ts';
import { todayItinerary, type TodayEntry } from './itinerary.ts';

type Dates = { startDate: string | null; endDate: string | null; archived: boolean };
export type Journey<T> = {
  trip: T;
  phase: 'upcoming' | 'ongoing' | 'past';
  startDate: string;
  endDate: string;
  days: number;
  day: number;
};

// Complete, literal calendar days only. Preserve the list's tie breaker.
// A week after returning, leave the recap on the trip itself.
export function featuredJourney<T>(rows: readonly T[], dates: (row: T) => Dates, today: string) {
  if (!dateSchema.safeParse(today).success) return null;
  let next: Journey<T> | null = null;
  let recent: Journey<T> | null = null;
  const distance = (later: string, earlier: string) =>
    (Date.parse(later) - Date.parse(earlier)) / 86_400_000;
  for (const trip of rows) {
    const { archived, startDate, endDate } = dates(trip);
    if (
      archived ||
      !startDate ||
      !endDate ||
      endDate < startDate ||
      !dateSchema.safeParse(startDate).success ||
      !dateSchema.safeParse(endDate).success
    )
      continue;
    const row = {
      trip,
      startDate,
      endDate,
      days: 1 + distance(endDate, startDate),
      day: 1 + distance(today, startDate),
    };
    if (today < startDate) {
      if (!next || startDate < next.startDate) next = { ...row, phase: 'upcoming' };
    } else if (today > endDate) {
      if (distance(today, endDate) <= 7 && (!recent || endDate > recent.endDate))
        recent = { ...row, phase: 'past' };
    } else return { ...row, phase: 'ongoing' } as const;
  }
  return next ?? recent;
}

function minutes(time: string) {
  return Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
}

export function journeyStop<T extends TodayEntry['activity']>(
  journey: Journey<unknown>,
  days: readonly { id: string; dayNumber: number; activities: readonly T[] }[],
  date: string,
  time: string
) {
  const { startDate, endDate, phase } = journey;
  if (phase === 'past') return null;
  const before = phase === 'upcoming';
  const view = todayItinerary(
    { startDate, endDate, days },
    before ? startDate : date,
    before ? '00:00' : time
  );
  if (!view) return null;
  const entry = view.next ?? view.active ?? view.untimed;
  const wait =
    !before && view.next?.activity.time ? minutes(view.next.activity.time) - minutes(time) : null;
  return {
    entry,
    connection: entry ? view.connections.get(entry.activity.id) : undefined,
    wait,
    // Never present a different stop's booking under this stop's name.
    ticket: entry && view.tickets.includes(entry) ? entry : undefined,
    hasTickets: view.tickets.length > 0,
    finished: !entry && view.schedule.length > 0,
  };
}
