import test from 'node:test';
import assert from 'node:assert/strict';
import { featuredJourney, journeyStop } from '../src/journey.ts';

const trip = { startDate: '2026-12-16', endDate: '2026-12-20', archived: false };
const today = '2026-12-18';
const select = (rows: (typeof trip)[], date = today) =>
  featuredJourney(rows, (value) => value, date);
const activity = (title: string, time: string | null) => ({
  id: title,
  title,
  time,
  confirmationCode: '',
  endTime: null,
});
const days = [
  { id: 'd1', dayNumber: 1, activities: [activity('Arrival', '15:20')] },
  {
    id: 'd3',
    dayNumber: 3,
    activities: [
      activity('Park', '16:30'),
      { ...activity('Tower', '14:00'), hasTicket: true as const },
      activity('Walk', null),
    ],
  },
];

test('the pass respects archive, inclusive day boundaries and the list tie breaker', () => {
  const next = { ...trip, startDate: '2026-12-19' };
  const current = select([{ ...trip, archived: true }, next, trip, { ...trip }])!;
  assert.equal(current.trip, trip);
  assert.equal(current.phase, 'ongoing');
  assert.equal(current.day, 3);
  assert.equal(current.days, 5);
  assert.equal(select([trip], trip.endDate)?.phase, 'ongoing');
  assert.equal(select([trip], '2026-12-27')?.phase, 'past');
  assert.equal(select([trip], '2026-12-28'), null);
  assert.equal(select([{ ...trip, startDate: '2026-02-29' }]), null);
  assert.equal(select([trip, next], '2026-12-15')?.trip, trip);
  assert.equal(select([{ ...trip, archived: true }, next])?.trip, next);
});
test('the pass opens the wallet list when the only ticket belongs to another stop', () => {
  const before = journeyStop(select([trip], '2026-12-15')!, days, '2026-12-15', '19:00')!;
  assert.equal(before.entry?.activity.title, 'Arrival');
  assert.equal(before.hasTickets, true);
  assert.equal(before.ticket, undefined);
  const current = journeyStop(select([trip])!, days, today, '14:00')!;
  assert.equal(current.hasTickets, true);
  assert.equal(current.ticket, current.entry);
  const later = journeyStop(select([trip])!, days, today, '16:00')!;
  assert.equal(later.hasTickets, false);
  assert.equal(later.ticket, undefined);
});
test('departure shows day one, today counts minutes, untimed and finished never invent times', () => {
  const now = select([trip])!;
  const first = journeyStop(select([trip], '2026-12-15')!, days, '2026-12-15', '19:00');
  assert.equal(first?.entry?.activity.title, 'Arrival');
  assert.equal(first?.wait, null);
  const stop = journeyStop(now, days, today, '13:25')!;
  assert.equal(stop.wait, 35);
  assert.equal(stop.ticket?.activity.title, 'Tower');
  assert.equal(journeyStop(now, days, today, '14:00')?.wait, 0);
  assert.equal(journeyStop(now, days, today, '17:00')?.entry?.activity.title, 'Walk');
  assert.equal(journeyStop(now, [], today, '17:00')?.finished, false);
  assert.equal(
    journeyStop(
      now,
      [{ id: 'd3', dayNumber: 3, activities: [activity('Lunch', '12:00')] }],
      today,
      '17:00'
    )?.finished,
    true
  );
  assert.equal(journeyStop(select([trip], '2026-12-21')!, days, '2026-12-21', '14:00'), null);
});
