import { expect, it, vi } from 'vitest';
import { activityExpenseMessages } from './activityExpenseMessages';
import { formatIcuMessage } from './icu';

it('formats linked expense counts on native runtimes without Intl.PluralRules', () => {
  const runtime = Object.create(Intl);
  Object.defineProperty(runtime, 'PluralRules', { value: undefined });
  vi.stubGlobal('Intl', runtime);
  try {
    const summary = (count: number) =>
      formatIcuMessage('en', activityExpenseMessages.en.spending, { amount: 'NT$12', count });
    expect(summary(1)).toBe('Group total NT$12 · 1 expense');
    expect(summary(2)).toBe('Group total NT$12 · 2 expenses');
  } finally {
    vi.unstubAllGlobals();
  }
});
