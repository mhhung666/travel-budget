import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  budgetPace,
  personalBudgetSchema,
  matchesPersonalBudget,
  usedBudgetPercent,
} from '../src/index.ts';
const base = {
  startDate: '2024-02-28',
  endDate: '2024-03-01',
  day: '2024-02-28',
  total: 100,
  spent: 20,
};
describe('personal budget pacing', () => {
  it('includes today, clamps daily amounts to affordable cents and forecasts only during the trip', () => {
    assert.deepEqual(budgetPace(base), {
      status: 'ok',
      ratio: 0.2,
      remaining: 80,
      calendar: { duration: 3, elapsed: 1, active: true, daysLeft: 3, perDay: 26.66, forecast: 60 },
    });
    assert.deepEqual(budgetPace({ ...base, day: '2024-02-29', spent: 80 }).calendar, {
      duration: 3,
      elapsed: 2,
      active: true,
      daysLeft: 2,
      perDay: 10,
      forecast: 120,
    });
    const last = budgetPace({ ...base, day: base.endDate }).calendar!;
    assert.deepEqual([last.daysLeft, last.perDay, last.forecast], [1, 80, null]);
    const before = budgetPace({ ...base, day: '2024-02-27' }).calendar!;
    assert.deepEqual(
      [before.elapsed, before.daysLeft, before.perDay, before.forecast],
      [0, 3, 26.66, null]
    );
    const after = budgetPace({ ...base, day: '2024-03-02' }).calendar!;
    assert.deepEqual(
      [after.elapsed, after.daysLeft, after.perDay, after.forecast],
      [3, 0, null, null]
    );
  });
  it('distinguishes zero, unset, exhausted and overspent budgets, including missing dates', () => {
    for (const [spent, status] of [
      [79.99, 'ok'],
      [80, 'near'],
      [99.99, 'near'],
      [100, 'used'],
      [100.01, 'over'],
    ] as const)
      assert.equal(budgetPace({ ...base, spent }).status, status);
    const none = budgetPace({ ...base, total: null });
    assert.deepEqual(
      [none.status, none.ratio, none.remaining, none.calendar?.perDay, none.calendar?.forecast],
      ['unset', null, null, null, null]
    );
    const zero = budgetPace({ ...base, total: 0 });
    assert.deepEqual(
      [zero.status, zero.ratio, zero.remaining, zero.calendar?.perDay],
      ['over', null, -20, 0]
    );
    assert.equal(budgetPace({ ...base, total: 0, spent: 0 }).status, 'used');
    for (const startDate of [null, '2024-03-02', '2024-02-30'])
      assert.equal(budgetPace({ ...base, startDate }).calendar, null);
    assert.equal(
      budgetPace({ ...base, endDate: base.day, spent: 0.01, total: 0.03 }).calendar?.perDay,
      0.02
    );
  });
  it('keeps the displayed percentage consistent at and just below a warning', () => {
    assert.deepEqual(
      [0, 0.29, 0.79999, 0.8, 0.99999, 1, 1.2].map(usedBudgetPercent),
      [0, 29, 79, 80, 99, 100, 120]
    );
  });
  it('never shows another unit as exact or a reference from a future date', () => {
    const value = {
      ...base,
      tripId: 'a'.repeat(24),
      ledger: { baseCurrency: 'TWD', moneyScale: 2 },
      todaySpent: 10,
    };
    const display = {
      currency: 'USD',
      spent: 0.76,
      reference: { date: '2024-02-27', total: 3.12, remaining: 2.5 },
    };
    const row = personalBudgetSchema.parse({ ...value, display });
    const current = { ...base, tripId: value.tripId, currency: 'TWD', preferredCurrency: 'USD' };
    assert.equal(matchesPersonalBudget(row, current), true);
    for (const patch of [
      { day: '2024-02-29' },
      { total: null },
      { spent: 21 },
      { currency: 'JPY' },
      { preferredCurrency: 'HKD' },
      { tripId: 'b'.repeat(24) },
      { startDate: null },
      { endDate: '2024-03-03' },
    ])
      assert.equal(matchesPersonalBudget(row, { ...current, ...patch }), false);
    assert.equal(matchesPersonalBudget(undefined, current), false);
    for (const changed of [
      { ...display, currency: 'TWD' },
      { ...display, spent: 0.666 },
      { ...display, reference: { ...display.reference, date: '2024-03-01' } },
    ])
      assert.equal(personalBudgetSchema.safeParse({ ...value, display: changed }).success, false);
    assert.equal(
      personalBudgetSchema.safeParse({ ...value, display, otherBudget: 55 }).success,
      false
    );
  });
});
