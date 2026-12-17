import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';
import {
  spendingSummarySchema,
  spendingPageSchema,
  type SpendingPage,
} from '@travel-budget/contracts';
import { spendingMessages } from '@/i18n/spendingMessages';
import { formatIcuMessage } from '@/i18n/icu';
import { dateInput, spendingOptions, pageOptions, uniqueSpendingRows } from './queries';

const summary = spendingSummarySchema.parse({
  displayCurrency: 'USD',
  ratesAsOf: 123456,
  offsetMinutes: 480,
  status: 'complete',
  estimated: true,
  includedCount: 2,
  totalExpenses: 2,
  totalAmount: 11.13,
  tripCount: 2,
  spendingDays: 1,
  averagePerTrip: 5.57,
  averagePerDay: 11.13,
  comparison: null,
  categories: [],
  items: [],
  trips: [],
  interval: 'day',
  periods: [],
  periodsTruncated: false,
});
const item = {
  id: 'a'.repeat(24),
  tripId: 'b'.repeat(24),
  tripName: 'Taipei',
  description: 'Coffee',
  category: 'food' as const,
  date: '2026-12-10',
  ledger: { baseCurrency: 'TWD', moneyScale: 2 as const },
  amount: 100,
  displayAmount: 3.13,
  quoteDate: '2026-12-09',
};
const range = { startDate: '2026-12-01', endDate: '2026-12-18', offsetMinutes: 480 };
const source = (requestAs = vi.fn(), actor = 'Alice', version = 3) => ({
  manager: { api: { environment: 'isolated' }, getSignInVersion: () => version, requestAs },
  actor,
});
describe('personal reports', () => {
  it('captures environment, account and sign-in, passes only dates and offset and evicts private data on unmount', async () => {
    const requestAs = vi.fn().mockResolvedValue(summary);
    const options = spendingOptions(source(requestAs), range);
    expect(options.gcTime).toBe(0);
    expect(options.queryKey).not.toEqual(
      spendingOptions(source(requestAs, 'other'), range).queryKey
    );
    expect(options.queryKey).not.toEqual(
      spendingOptions(source(requestAs, 'Alice', 4), range).queryKey
    );
    const data = await new QueryClient().fetchQuery(options);
    expect(data.totalAmount).toBe(11.13);
    expect(requestAs).toHaveBeenCalledWith(
      'Alice',
      '/me/spending?startDate=2026-12-01&endDate=2026-12-18&offsetMinutes=480',
      spendingSummarySchema,
      { signal: expect.anything() }
    );
  });

  it('uses the original cutoff for all pages, paginates safely and does not send labels or names', async () => {
    const pages: SpendingPage[] = [
      { displayCurrency: 'USD', items: [item], nextCursor: 'p+1/=' },
      {
        displayCurrency: 'USD',
        items: [item, { ...item, id: 'c'.repeat(24) }],
        nextCursor: 'p+1/=',
      },
    ];
    const requestAs = vi.fn().mockResolvedValueOnce(pages[0]).mockResolvedValueOnce(pages[1]);
    const result = await new QueryClient().fetchInfiniteQuery({
      ...pageOptions(source(requestAs), range, summary, { itemId: item.id }),
      pages: 3,
    });
    expect(requestAs).toHaveBeenCalledTimes(2);
    const path =
      '/me/spending/expenses?startDate=2026-12-01&endDate=2026-12-18&displayCurrency=USD&ratesAsOf=123456&offsetMinutes=480&itemId=' +
      item.id;
    expect(requestAs.mock.calls.map((call) => call[1])).toEqual([
      path,
      path + '&cursor=p%2B1%2F%3D',
    ]);
    expect(uniqueSpendingRows(result.pages)).toHaveLength(2);
  });
  it('rejects mismatched units and impossible partial reports', async () => {
    const sourceData = source(
      vi.fn().mockResolvedValue({ displayCurrency: 'EUR', items: [], nextCursor: null })
    );
    await expect(
      new QueryClient().fetchInfiniteQuery(pageOptions(sourceData, range, summary, {}))
    ).rejects.toMatchObject({ code: 'PREFERENCE_CHANGED' });
    expect(
      spendingSummarySchema.safeParse({ ...summary, status: 'partial', includedCount: 1 }).success
    ).toBe(false);
    expect(
      spendingPageSchema.safeParse({
        displayCurrency: 'USD',
        items: [{ ...item, displayAmount: null }],
        nextCursor: null,
      }).success
    ).toBe(false);
  });
  it('formats expense and day counts when the native runtime omits PluralRules', () => {
    const runtime = Object.create(Intl);
    Object.defineProperty(runtime, 'PluralRules', { value: undefined });
    vi.stubGlobal('Intl', runtime);
    try {
      const { number, spendingDays } = spendingMessages.en;
      expect(formatIcuMessage('en', number, { count: 1 })).toBe('1 expense');
      expect(formatIcuMessage('en', number, { count: 5 })).toBe('5 expenses');
      expect(formatIcuMessage('en', spendingDays, { count: 1 })).toBe('1 spending day');
      expect(formatIcuMessage('en', spendingDays, { count: 2 })).toBe('2 spending days');
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it('accepts pasted or typed calendar dates in each language', () => {
    expect(dateInput('2024/02/29')).toBe('2024-02-29');
    expect(dateInput('202412')).toBe('2024-12');
    expect(dateInput('2024-12-0')).toBe('2024-12-0');
    for (const locale of ['zh', 'zh-CN', 'en', 'jp'] as const) {
      const copy = spendingMessages[locale];
      expect(Object.keys(copy)).toEqual(Object.keys(spendingMessages.zh));
      for (const pattern of Object.values(copy))
        expect(
          formatIcuMessage(locale, pattern, {
            count: 2,
            start: 'a',
            end: 'b',
            date: 'day',
            amount: 5,
            value: '10%',
            total: 3,
            included: 1,
          })
        ).not.toContain('{');
    }
  });
});
