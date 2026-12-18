import { it, expect } from 'vitest';
import { formatIcuMessage } from './icu';
import { journeyMessages } from './journeyMessages';

it('formats integer travel countdowns on native runtimes without Intl.PluralRules', () => {
  const rules = Object.getOwnPropertyDescriptor(Intl, 'PluralRules')!;
  try {
    Object.defineProperty(Intl, 'PluralRules', { configurable: true, value: undefined });
    const en = journeyMessages.en;
    expect(formatIcuMessage('en', en.countdown, { days: 1 })).toBe('1 day to go');
    expect(formatIcuMessage('en', en.countdown, { days: 3 })).toBe('3 days to go');
    expect(formatIcuMessage('en', en.left, { days: 1 })).toBe('1 day left, including today');
    expect(formatIcuMessage('en', en.left, { days: 5 })).toBe('5 days left, including today');
    expect(formatIcuMessage('en', en.soon, { minutes: 16 })).toBe('In 16 min');
  } finally {
    Object.defineProperty(Intl, 'PluralRules', rules);
  }
});
