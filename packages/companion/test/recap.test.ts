import { test } from 'node:test';
import assert from 'node:assert/strict';
import { journeyRecap } from '../src/recap.ts';

const mine = { userId: 'me', totalPaid: 120, totalOwed: 100.01, balance: 10.01 };
const settlement = {
  ledger: { baseCurrency: 'EUR' },
  balances: [mine, { ...mine, userId: 'other', balance: -10.01 }],
  totalExpenses: 200.02,
  payments: [{}],
};
const input = {
  userId: 'me',
  today: '2028-03-02',
  startDate: '2028-02-28',
  endDate: '2028-03-01',
  currency: 'EUR',
  personalBudget: 100,
  mySpent: 100.01,
  expenseCount: 7,
  settlement,
  transfers: [{ fromId: 'other', toId: 'me' }],
};

test('uses the server balance after payments, keeps true personal cost and includes leap day', () => {
  assert.deepEqual(journeyRecap(input), {
    status: 'receive',
    days: 3,
    expenseCount: 7,
    average: 33.34,
    remaining: -0.01,
    share: 100.01,
    paid: 120,
    total: 200.02,
    balance: 10.01,
    mine: 1,
    transfers: 1,
    payments: 1,
  });
  assert.equal(journeyRecap({ ...input, personalBudget: 0 })?.remaining, -100.01);
  assert.equal(journeyRecap({ ...input, personalBudget: null })?.remaining, null);
  assert.equal(journeyRecap({ ...input, startDate: null })?.average, null);
  assert.equal(journeyRecap({ ...input, userId: 'other' })?.status, 'pay');
});

test('zero personal balance never implies group settlement, even without suggestions', () => {
  const me = { ...mine, balance: 0 };
  const recap = {
    ...input,
    transfers: [],
    settlement: { ...settlement, balances: [me, { ...me, userId: 'other', balance: 0.01 }] },
  };
  assert.equal(journeyRecap(recap)?.status, 'others');
  const settled = { ...settlement, balances: [me] };
  assert.equal(journeyRecap({ ...recap, settlement: settled })?.status, 'settled');
  const blank = {
    ...recap,
    expenseCount: 0,
    mySpent: 0,
    settlement: {
      ...settled,
      totalExpenses: 0,
      payments: [],
      balances: [{ ...me, totalOwed: 0, totalPaid: 0 }],
    },
  };
  assert.equal(journeyRecap(blank)?.status, 'empty');
  assert.equal(
    journeyRecap({ ...blank, settlement: { ...blank.settlement, payments: [{}] } })?.status,
    'settled'
  );
});

test('rejects unknown or mismatched viewers, totals, currencies, and unfinished trips', () => {
  for (const patch of [
    { userId: 'anon' },
    { currency: 'TWD' },
    { mySpent: 22 },
    { myBalance: 0 },
    { expenseCount: 0 },
    { endDate: null },
    { endDate: input.today },
    { endDate: '2028-02-30' },
  ])
    assert.equal(journeyRecap({ ...input, ...patch }), null);
});
