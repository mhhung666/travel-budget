import { test } from 'node:test';
import assert from 'node:assert/strict';
import { demoJourney, demoReducer, initialDemo } from '../src/demo.ts';

test('route responds to travel time without moving the booked activity', () => {
  const metro = demoJourney(initialDemo, 'a', 'b');
  const walk = demoJourney(demoReducer(initialDemo, 'walk'), 'a', 'b');
  assert.equal(metro.time, walk.time);
  assert.equal(metro.connection?.departure, '13:35');
  assert.equal(metro.connection?.buffer, 10);
  assert.equal(walk.connection?.departure, '13:20');
  assert.equal(walk.connection?.buffer, -5);
  assert.equal(metro.code, walk.code);
});
test('revisiting the choice replaces the preview and never counts a sample twice', () => {
  const expense = demoReducer(demoReducer(initialDemo, 'next'), 'next');
  const summary = demoReducer(expense, 'next');
  const two = demoJourney(summary, 'a', 'b');
  assert.deepEqual(
    [two.amount, two.share, two.today, two.remaining, two.before, two.perDay],
    [4200, 2100, 3300, 15900, 6000, 5300]
  );
  const updated = demoReducer(demoReducer(demoReducer(summary, 'back'), 'solo'), 'next');
  const solo = demoJourney(updated, 'a', 'b');
  assert.deepEqual(
    [solo.share, solo.today, solo.remaining, solo.perDay],
    [4200, 5400, 13800, 4600]
  );
  assert.deepEqual(demoReducer(updated, 'next'), updated);
  assert.deepEqual(demoReducer(updated, 'reset'), { step: 0, mode: 'metro', split: 'two' });
  assert.equal(demoReducer(summary, 'solo'), summary);
  assert.equal(demoReducer(initialDemo, 'back').step, 0);
});
