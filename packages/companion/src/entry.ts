import {
  quickExpenseItems,
  remainingTripBudget,
  travelExpenseItems,
  type ExpenseShortcut,
} from '@travel-budget/contracts';

export const entryOperators = { plus: '+', subtract: '−', multiply: '×', divide: '÷' } as const;

export const normalizeCalculation = (input: string) =>
  input
    .replace(/[０-９＋－．，＊／]/g, (char) => String.fromCharCode(char.charCodeAt(0) - 0xfee0))
    .replace(/,/g, '.')
    .replace(/-/g, '−')
    .replace(/\*/g, '×')
    .replace(/\//g, '÷');

export const hasCalculation = (input: string) => /[+−×÷]/.test(normalizeCalculation(input));

/** Decimal literals only. Keep every intermediate term as an exact fraction, then
 * round the final positive result to cents once. Never evaluate code or accept a prefix.
 * The length check bounds both work and the size of intermediate BigInts.
 */
export function entryAmount(input: string): string | null {
  if (!input || input.length > 96) return null;
  const parts = normalizeCalculation(input)
    .trim()
    .split(/\s*([+−×÷])\s*/);
  const zero = BigInt(0);
  const one = BigInt(1);
  const hundred = BigInt(100);
  let sum = zero;
  let scale = one;
  let term = zero;
  let divisor = one;
  for (let i = 0; i < parts.length; i += 2) {
    const part = parts[i];
    if (!/^(?:\d+|\d*\.\d{1,2})$/.test(part)) return null;
    const [whole, fraction = ''] = part.split('.');
    const cents = BigInt(whole + fraction.padEnd(2, '0'));
    if (cents > BigInt(Number.MAX_SAFE_INTEGER)) return null;
    const op = parts[i - 1];
    if (op === '×') {
      term *= cents;
      divisor *= hundred;
    } else if (op === '÷') {
      if (cents === zero) return null;
      term *= hundred;
      divisor *= cents;
    } else {
      sum = sum * divisor + term * scale;
      scale *= divisor;
      term = op === '−' ? -cents : cents;
      divisor = hundred;
    }
  }
  const numerator = (sum * divisor + term * scale) * hundred;
  const denominator = scale * divisor;
  if (numerator <= zero) return null;
  const rounded = (numerator + denominator / BigInt(2)) / denominator;
  const amount = Number(rounded) / 100;
  if (
    rounded < one ||
    rounded > BigInt(Number.MAX_SAFE_INTEGER) ||
    BigInt(Math.round(amount * 100)) !== rounded
  )
    return null;
  const text = String(amount);
  // Decimal input and its numeric transport must denote exactly the same cent amount.
  const [whole, fraction = ''] = text.split('.');
  return fraction.length <= 2 && BigInt(whole + fraction.padEnd(2, '0')) === rounded ? text : null;
}

export function insertOperation(text: string, op: string, start = text.length, end = start) {
  const left = text.slice(0, start).replace(/[+−×÷]$/, '');
  return { text: left + op + text.slice(end), caret: left.length + 1 };
}

export function budgetAfterEntry(total: number | null, spent: number, share: number) {
  if (
    total === null ||
    ![total, spent, share].every(
      (n) => n >= 0 && Number.isSafeInteger(Math.round(n * 100)) && Math.round(n * 100) / 100 === n
    )
  )
    return null;
  const after = Math.round(spent * 100) + Math.round(share * 100);
  if (!Number.isSafeInteger(after)) return null;
  return remainingTripBudget(total, after / 100);
}

export type ShortcutId = ExpenseShortcut[0];
const shortcuts = [...quickExpenseItems, ...travelExpenseItems];
const slots = quickExpenseItems.length;

/** Preferences contain public preset IDs only. Never cache free text or monetary data here. */
export function readPins(serialized: string | null): ShortcutId[] {
  const keys = new Set((serialized ?? '').split(','));
  return Array.from(keys)
    .filter((id): id is ShortcutId => shortcuts.some(([key]) => key === id))
    .slice(0, slots);
}

export function togglePin(pins: ShortcutId[], key: ShortcutId): ShortcutId[] {
  return pins.includes(key) ? pins.filter((id) => id !== key) : [key, ...pins].slice(0, slots);
}

export function entryShortcuts(pins: ShortcutId[]) {
  const top = [
    ...pins.flatMap((id) => shortcuts.filter(([key]) => key === id)),
    ...quickExpenseItems.filter(([id]) => !pins.includes(id)),
  ].slice(0, slots);
  return { top, more: shortcuts.filter((item) => !top.includes(item)), all: shortcuts };
}
