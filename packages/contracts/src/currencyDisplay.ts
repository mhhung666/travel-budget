/** Featured currency symbols shared across Web and Mobile display formatters. */
export const CURRENCY_SYMBOLS: Readonly<Record<string, string>> = {
  TWD: 'NT$',
  JPY: '¥',
  USD: '$',
  EUR: '€',
  HKD: 'HK$',
  THB: '฿',
};

/** Priority currency codes placed first in both Web and Mobile currency pickers. */
export const COMMON_CURRENCY_CODES: readonly string[] = [
  'TWD',
  'JPY',
  'USD',
  'EUR',
  'HKD',
  'THB',
  'KRW',
  'CNY',
  'GBP',
  'SGD',
  'AUD',
  'MYR',
  'VND',
  'PHP',
  'IDR',
];

/**
 * Display-only cent-preserving currency formatter shared by Web and Mobile.
 * Preserves up to 2 fraction digits for every currency (including JPY) so split
 * remainders are never hidden, and suppresses `-0` when sub-cent negatives round to 0.
 */
export function formatLedgerAmount(
  amount: number,
  currencyCode: string,
  intlLocale: string
): string {
  const formatter = new Intl.NumberFormat(intlLocale, {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
  const number = formatter.format(Math.abs(amount));
  const symbol =
    typeof CURRENCY_SYMBOLS[currencyCode] === 'string' ? CURRENCY_SYMBOLS[currencyCode] : null;
  const prefix = symbol ?? `${currencyCode} `;
  const sign = amount < 0 && number !== formatter.format(0) ? '-' : '';
  return `${sign}${prefix}${number}`;
}
