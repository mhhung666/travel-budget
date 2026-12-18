import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  budgetAfterEntry,
  entryAmount,
  entryShortcuts,
  insertOperation,
  readPins,
  togglePin,
} from '../src/entry.ts';

test('original amounts use ordinary precedence and a single half-up rounding', () => {
  for (const [expression, expected] of [
    ['1200+350+80', '1630'],
    ['１２．３＋４＊２', '20.3'],
    ['20−2×3÷4', '18.5'],
    ['0.1 + 0.2', '0.3'],
    ['1/3*3', '1'],
    ['1-1/3-1/3', '0.33'],
    ['1÷8', '0.13'],
    ['0.01/2', '0.01'],
    ['1,50+0.01', '1.51'],
    ['.5', '0.5'],
    ['2-4+3', '1'],
  ])
    assert.equal(entryAmount(expression), expected, expression);
});

test('no partial costs, scientific notation, overflow, code or unbounded input', () => {
  for (const input of [
    '',
    '0',
    '0.01/3',
    '1/0',
    '1/0+2',
    '1-1',
    '1-2',
    '+1',
    '1+',
    '12.123',
    '1,000',
    '1 000',
    '1--2',
    '1e3',
    '1*2;',
    '3+NaN',
    '1/2+eval(5)',
    '1+'.repeat(70) + '2',
    '90071992547409.93',
    '90071992547409.91*2',
    '123456789012345678901.2*0.1',
  ])
    assert.equal(entryAmount(input), null, input);
  assert.deepEqual(insertOperation('22+', '×'), { text: '22×', caret: 3 });
  assert.deepEqual(insertOperation('23 34', '+', 2, 3), { text: '23+34', caret: 3 });
});

test('only the current user’s rounded share offsets their personal budget', () => {
  assert.equal(budgetAfterEntry(100, 20, 33.34), 46.66);
  assert.equal(budgetAfterEntry(100, 20, 0), 80);
  assert.equal(budgetAfterEntry(0, 0, 0.1), -0.1);
  assert.equal(budgetAfterEntry(null, 20, 9), null);
  assert.equal(budgetAfterEntry(30, 20, 10), 0);
  assert.equal(budgetAfterEntry(30, 20, NaN), null);
  assert.equal(budgetAfterEntry(30, 20, 0.001), null);
});

test('only six unique known ids can be pinned and every item stays accessible', () => {
  const pins = readPins('fuel,coffee,unknown,fuel,subway,gift,hotel,bus,pass');
  assert.deepEqual(pins, ['fuel', 'coffee', 'subway', 'gift', 'hotel', 'bus']);
  assert.deepEqual(togglePin(pins, 'rail'), ['rail', 'fuel', 'coffee', 'subway', 'gift', 'hotel']);
  const { top, more } = entryShortcuts(togglePin(pins, 'gift'));
  assert.equal(top.length, 6);
  assert.equal(top[0][0], 'fuel');
  assert.equal(new Set([...top, ...more].map(([id]) => id)).size, 29);
  assert.equal(entryShortcuts([]).top[0][0], 'breakfast');
});
