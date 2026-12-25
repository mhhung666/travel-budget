import { afterEach, expect, it, vi } from 'vitest';
import type { Itinerary, ItineraryActivity } from '@travel-budget/contracts';
import { canCountDown, clockText, upcoming } from './plan';

afterEach(() => {
  vi.unstubAllEnvs();
});
const day = '2026-05-16';
const at = (time: string) => new Date(day + 'T' + time + ':00');
const stop = (id: string, time: string | null, minutes?: number): ItineraryActivity => ({
  id,
  title: 'private name',
  type: 'sightseeing',
  confirmationCode: 'PRIVATE',
  location: null,
  locationName: 'home',
  note: 'private note',
  time,
  endTime: null,
  travelTime: minutes ? { mode: 'metro', minutes } : undefined,
});
function itinerary(activities: ItineraryActivity[], date = day): Itinerary {
  return {
    tripId: '1'.repeat(24),
    startDate: date,
    endDate: date,
    days: [
      {
        id: '2'.repeat(24),
        dayNumber: 1,
        date,
        outsideTripRange: false,
        title: 'day',
        content: 'note',
        location: null,
        activities,
      },
    ],
  };
}
it('schedules by departure or start, never exports itinerary strings and deduplicates a shared reminder', () => {
  const items = itinerary([
    stop('solo', '17:00'),
    stop('next', '14:00', 25),
    stop('same', '13:35'),
    stop('none', null),
    stop('late', '12:12'),
  ]);
  const { entries } = upcoming(items, at('12:00'), 15);
  expect(entries).toEqual([
    { start: +at('12:12'), alert: null, departure: null },
    { start: +at('13:35'), alert: +at('13:20'), departure: null },
    { start: +at('14:00'), alert: null, departure: +at('13:35') },
    { start: +at('17:00'), alert: +at('16:45'), departure: null },
  ]);
  expect(upcoming(items, at('14:00'), null).entries).toEqual([
    { start: +at('17:00'), departure: null, alert: null },
  ]);
  expect(upcoming(items, new Date('2026-05-17T00:00:00'), 30).entries).toEqual([]);
});
it('a flight uses only the planned local start, transfer and selected lead, without a check-in buffer', () => {
  const flight: ItineraryActivity = {
    ...stop('flight', '10:45', 60),
    type: 'flight',
    hasTicket: true,
  };
  const schedule = itinerary([flight]);
  const preview = upcoming(schedule, at('07:00'), 15);
  expect(preview.entries).toEqual([
    { start: +at('10:45'), departure: +at('09:45'), alert: +at('09:30') },
  ]);
  expect(upcoming(schedule, at('07:00'), null).entries[0].alert).toBeNull();
  expect(JSON.stringify(preview)).not.toMatch(/flight|PRIVATE|private/);
});
it('uses device time even when the same departure is viewed from another time zone', () => {
  const flight: ItineraryActivity = { ...stop('flight', '10:45', 60), type: 'flight' };
  const schedule = itinerary([flight]);
  vi.stubEnv('TZ', 'Asia/Taipei');
  const taipei = upcoming(schedule, at('07:00'), 15).entries[0].alert!;
  vi.stubEnv('TZ', 'Asia/Tokyo');
  const tokyo = upcoming(schedule, at('07:00'), 15).entries[0].alert!;
  expect(taipei - tokyo).toBe(60 * 60 * 1000);
});
it('does not turn yesterday’s transfer into a start alert or schedule a past lead', () => {
  const preview = upcoming(
    itinerary([stop('a', '00:20', 45), stop('b', '01:30', 20)]),
    at('00:03'),
    15
  );
  expect(preview.invalid).toBe(true);
  expect(preview.entries[0]).toEqual({ start: +at('00:20'), departure: null, alert: null });
  expect(clockText(preview.entries[1].alert!)).toBe('00:55');
  expect(canCountDown(preview.entries[0], at('00:20'))).toBe(false);
});
it('limits one installation to twelve upcoming stops and one bounded countdown', () => {
  const items = Array.from({ length: 13 }, (_, i) => stop(String(i), String(i + 10) + ':00'));
  const data = upcoming(itinerary(items), at('02:00'), 15);
  expect(data.entries).toHaveLength(12);
  expect(data.limited).toBe(true);
  expect(canCountDown(data.entries[0], at('02:00'))).toBe(true);
  expect(canCountDown(data.entries[0], at('01:59'))).toBe(false);
  expect(canCountDown(undefined, at('01:59'))).toBe(false);
});
it.each([
  ['2026-03-08', '02:15'],
  ['2026-11-01', '01:30'],
])('skips missing or repeated wall times on %s', (date, time) => {
  vi.stubEnv('TZ', 'America/New_York');
  const result = upcoming(
    itinerary([stop('a', time), stop('b', '04:30')], date),
    new Date(date + 'T00:10:00'),
    5
  );
  expect(result.invalid).toBe(true);
  expect(result.entries).toHaveLength(1);
  expect(clockText(result.entries[0].start)).toBe('04:30');
});
