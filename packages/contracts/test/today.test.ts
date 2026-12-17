import test from 'node:test';
import assert from 'node:assert/strict';
import { todayItinerary, remainingTripBudget } from '../src/itinerary.ts';

const activity = (
  id: string,
  time: string | null,
  endDayOffset: number | null = null,
  endTime: string | null = null
) => ({
  id,
  time,
  title: id,
  endTime,
  endDayOffset,
  confirmationCode: '',
});
const days = [
  {
    id: 'yesterday',
    dayNumber: 1,
    activities: [
      { ...activity('night', '23:00', 1, '10:00'), confirmationCode: 'A1' },
      activity('unknown', '23:00', null, '10:00'),
      activity('negative', '23:00', -1, '10:00'),
    ],
  },
  {
    id: 'today',
    dayNumber: 2,
    activities: [
      activity('anytime', null),
      { ...activity('train', '11:30'), hasTicket: true as const },
      { ...activity('museum', '08:00'), confirmationCode: 'past' },
      activity('lunch', '11:30'),
      activity('walk', '09:30', 0, '10:15'),
    ],
  },
  {
    id: 'future',
    dayNumber: 3,
    activities: [{ ...activity('later', '07:00'), confirmationCode: 'A2' }],
  },
  {
    id: 'outside',
    dayNumber: 4,
    activities: [{ ...activity('outside', null), confirmationCode: 'A3' }],
  },
];
const trip = { startDate: '2028-02-28', endDate: '2028-03-01', days };
test('today uses stable time order, one source for continuations and only current/upcoming bookings', () => {
  const view = todayItinerary(trip, '2028-02-29', '09:50')!;
  assert.equal(view.dayNumber, 2);
  assert.equal(view.dayId, 'today');
  assert.deepEqual(
    view.schedule.map((x) => x.activity.id),
    ['night', 'museum', 'walk', 'train', 'lunch', 'anytime']
  );
  assert.deepEqual(
    view.tickets.map((x) => x.activity.id),
    ['night', 'train', 'later']
  );
  assert.equal(view.active?.dayId, 'yesterday');
  assert.equal(view.active?.continuation, true);
  assert.equal(view.next?.activity.id, 'train');
  assert.equal(view.untimed?.activity.id, 'anytime');
  assert.equal(todayItinerary(trip, '2028-02-29', '10:01')?.active?.activity.id, 'walk');
  assert.equal(todayItinerary(trip, '2028-02-29', '11:30')?.next?.activity.id, 'train');
  const late = todayItinerary(trip, '2028-02-29', '23:59')!;
  assert.equal(late.next, undefined);
  assert.equal(late.active, undefined);
  assert.deepEqual(
    late.tickets.map((x) => x.activity.id),
    ['later']
  );
  assert.equal(todayItinerary(trip, '2028-03-01', '00:00')?.next?.activity.id, 'later');
});
test('missing dates, outside dates, DST, day gaps and an empty itinerary do not invent activities', () => {
  for (const date of ['2028-02-27', '2028-03-02'])
    assert.equal(todayItinerary(trip, date, '10:00'), null);
  assert.equal(todayItinerary({ ...trip, startDate: null }, '2028-02-29', '12:00'), null);
  assert.equal(todayItinerary({ ...trip, endDate: null }, '2028-02-29', '12:00'), null);
  const skipped = todayItinerary({ ...trip, days: [days[0], days[2]] }, '2028-02-29', '09:00')!;
  assert.equal(skipped.dayId, undefined);
  assert.deepEqual(skipped.schedule, []);
  assert.equal(skipped.tickets.length, 1);
  const dst = todayItinerary(
    { startDate: '2026-03-07', endDate: '2026-03-09', days: [] },
    '2026-03-09',
    '00:00'
  )!;
  assert.equal(dst.dayNumber, 3);
  assert.equal(dst.schedule.length, 0);
});
test('budget is personal and computed to cents even if zero, missing or exceeded', () => {
  assert.equal(remainingTripBudget(null, 40), null);
  assert.equal(remainingTripBudget(0, 0.01), -0.01);
  assert.equal(remainingTripBudget(0.3, 0.1), 0.2);
});
