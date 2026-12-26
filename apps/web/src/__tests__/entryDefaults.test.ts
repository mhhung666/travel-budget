import { beforeEach, expect, it, vi } from 'vitest';
import { expenseDefaults, lastTripCurrency, rememberTripCurrency } from '@/lib/entryDefaults';

const settings = {
  default_currency: 'TWD',
  currencies: [
    { code: 'TWD', rate: null },
    { code: 'JPY', rate: 0.2 },
  ],
};
const initial = { category: 'other', currency: 'TWD' };
beforeEach(() => localStorage.clear());

it('remembers only supported codes for an account, trip, ledger and configured default', () => {
  const chosen = {
    category: 'tickets',
    currency: 'JPY',
    description: 'Secret',
    exchange_rate: '0.201',
  };
  const defaults = expenseDefaults('amy', 'tokyo', 'TWD', settings);
  defaults.save(chosen);
  expect(defaults.read()).toEqual({ category: 'tickets', currency: 'JPY' });
  expect(JSON.stringify(localStorage)).not.toMatch(/Secret|0.201/);
  expect(expenseDefaults('ben', 'tokyo', 'TWD', settings).read()).toEqual(initial);
  expect(expenseDefaults('amy', 'osaka', 'TWD', settings).read()).toEqual(initial);
  expect(expenseDefaults('amy', 'tokyo', 'USD', settings).read()).toEqual(initial);
  expect(expenseDefaults('amy', 'tokyo', 'TWD', null).read()).toEqual({
    category: 'tickets',
    currency: 'TWD',
  });
  expect(
    expenseDefaults('amy', 'tokyo', 'TWD', { ...settings, default_currency: 'EUR' }).read().currency
  ).toBe('EUR');
  const key = localStorage.key(0)!;
  localStorage.setItem(key, 'TWD:XYZ:internal');
  expect(defaults.read()).toEqual(initial);
});

it('storage denial cannot prevent opening or saving a trip or an expense', () => {
  const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw Error('blocked');
  });
  const put = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw Error('blocked');
  });
  try {
    const defaults = expenseDefaults('amy', 'tokyo', 'TWD', settings);
    defaults.save(initial);
    expect(defaults.read()).toEqual(initial);
    rememberTripCurrency('amy', 'JPY');
    expect(lastTripCurrency('amy', ['JPY', 'TWD'])).toBe('TWD');
  } finally {
    get.mockRestore();
    put.mockRestore();
  }
});
