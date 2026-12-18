import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTravelTime, journeyConnections } from '../src/travelTime.ts';
import { todayItinerary } from '../src/itinerary.ts';

const transfer = { mode: 'metro' as const, minutes: 25 };
const a = {
  id: 'a',
  title: 'Temple',
  time: '11:45',
  endTime: '13:25',
  endDayOffset: 0,
  confirmationCode: '',
};
const b = { ...a, id: 'b', title: 'Tower', time: '14:00', endTime: '15:00', travelTime: transfer };

test('duration input distinguishes a clear from invalid text', () => {
  assert.equal(parseTravelTime(' ', 'walk'), null);
  for (const value of ['0', '-1', '1.2', '2e2', '1441', '12x', '1 2'])
    assert.equal(parseTravelTime(value, 'walk'), undefined);
  assert.equal(parseTravelTime('2', 'unknown'), undefined);
  assert.deepEqual(parseTravelTime(' 1440 ', 'train'), { mode: 'train', minutes: 1440 });
});
test('time order, change of order, equal starts and insufficient time', () => {
  assert.deepEqual(journeyConnections([b, a]).get(b.id), {
    from: a.title,
    travelTime: transfer,
    departure: '13:35',
    previousDay: false,
    buffer: 10,
    overlap: 0,
  });
  assert.equal(journeyConnections([a, { ...b, time: '13:50' }]).get(b.id)?.buffer, 0);
  assert.equal(journeyConnections([a, { ...b, time: '13:35' }]).get(b.id)?.buffer, -15);
  assert.equal(journeyConnections([a, { ...b, time: a.time }]).get(b.id)?.buffer, -125);
  assert.equal(
    journeyConnections([a, { ...b, time: '09:00', endTime: '10:00' }]).get(b.id)?.from,
    undefined
  );
  assert.equal(journeyConnections([a, { ...a, id: 'c', time: '13:00' }]).get('c')?.overlap, 25);
});
test('unconfirmed, missing or inconsistent times never invent a buffer', () => {
  for (const prev of [
    { ...a, endDayOffset: null },
    { ...a, endTime: null },
    { ...a, endTime: '02:00' },
    { ...a, time: null },
  ]) {
    const link = journeyConnections([prev, b]).get('b');
    assert.equal(link?.buffer, null);
    assert.equal(link?.departure, '13:35');
  }
  const undated = journeyConnections([{ ...b, time: null }]).get('b');
  assert.equal(undated?.departure, null);
  assert.equal(undated?.buffer, null);
});
test('the first stop can follow a confirmed overnight arrival, including an earlier departure day', () => {
  const input = {
    startDate: '2026-12-30',
    endDate: '2027-01-02',
    days: [
      {
        id: 'day1',
        dayNumber: 1,
        activities: [{ ...a, time: '21:00', endTime: '00:05', endDayOffset: 1 }],
      },
      { id: 'day2', dayNumber: 2, activities: [{ ...b, time: '00:15' }] },
    ],
  };
  const row = todayItinerary(input, '2026-12-31', '00:01')!.connections.get('b');
  assert.equal(row?.departure, '23:50');
  assert.equal(row?.previousDay, true);
  assert.equal(row?.buffer, -15);
  assert.equal(
    journeyConnections([b], [{ title: 'On the way', endTime: '13:25', isEndDay: false }]).get('b')
      ?.buffer,
    null
  );
});
