import {
  COMMON_CURRENCY_CODES,
  CURRENCY_SYMBOLS,
  formatLedgerAmount,
} from '@travel-budget/contracts';
import type { Currency } from '@/types';

export { COMMON_CURRENCY_CODES };

/**
 * Supported currencies with i18n keys for names
 */
export const CURRENCIES: Currency[] = [
  { code: 'TWD', symbol: CURRENCY_SYMBOLS.TWD, nameKey: 'currency.TWD' },
  { code: 'JPY', symbol: CURRENCY_SYMBOLS.JPY, nameKey: 'currency.JPY' },
  { code: 'USD', symbol: CURRENCY_SYMBOLS.USD, nameKey: 'currency.USD' },
  { code: 'EUR', symbol: CURRENCY_SYMBOLS.EUR, nameKey: 'currency.EUR' },
  { code: 'HKD', symbol: CURRENCY_SYMBOLS.HKD, nameKey: 'currency.HKD' },
  { code: 'THB', symbol: CURRENCY_SYMBOLS.THB, nameKey: 'currency.THB' },
] as const;

/**
 * Valid currency codes for validation
 */
export const CURRENCY_CODES = CURRENCIES.map((c) => c.code);

/**
 * Default currency
 */
export const DEFAULT_CURRENCY = 'TWD';

/**
 * Get currency by code
 */
export function getCurrency(code: string): Currency | undefined {
  return CURRENCIES.find((c) => c.code === code);
}

/**
 * Get currency symbol by code
 */
export function getCurrencySymbol(code: string): string {
  return CURRENCY_SYMBOLS[code] ?? code;
}

/**
 * Format amount with currency symbol (suppresses `-0` when sub-cent negatives round to 0).
 */
export function formatCurrency(amount: number, currencyCode: string, locale = 'zh'): string {
  return formatLedgerAmount(amount, currencyCode, toIntlLocale(locale));
}

// ---------------------------------------------------------------------------
// 完整幣別清單（ISO 4217，經 Intl 動態取得，不限上方精選 6 種）
// ---------------------------------------------------------------------------

/** app locale → Intl BCP47 locale（幣別名稱本地化用）。 */
function toIntlLocale(locale: string): string {
  return locale === 'zh' ? 'zh-TW' : locale === 'jp' ? 'ja' : locale === 'en' ? 'en-US' : locale;
}

/**
 * 全部支援的 ISO 4217 幣別代碼（常用排前、其餘照 Intl 的字母序）。
 * Intl.supportedValuesOf 不可用時退回精選 6 種。
 */
export function getAllCurrencyCodes(): string[] {
  let all: string[];
  try {
    all = Intl.supportedValuesOf('currency');
  } catch {
    return [...CURRENCY_CODES];
  }
  const set = new Set(all);
  const common = COMMON_CURRENCY_CODES.filter((c) => set.has(c));
  const commonSet = new Set(common);
  const rest = all.filter((c) => !commonSet.has(c));
  return [...common, ...rest];
}

/** 供驗證用：可接受的幣別代碼集合。 */
export const SUPPORTED_CURRENCY_CODES: ReadonlySet<string> = new Set(getAllCurrencyCodes());

export function isSupportedCurrency(code: string): boolean {
  return SUPPORTED_CURRENCY_CODES.has(code);
}

/**
 * 幣別的本地化名稱（如 'JPY' → '日圓' / 'Japanese Yen'）。
 * Intl.DisplayNames 不可用或查無時退回代碼本身。
 */
export function getCurrencyLabel(code: string, locale: string): string {
  try {
    const dn = new Intl.DisplayNames([toIntlLocale(locale)], { type: 'currency' });
    return dn.of(code) ?? code;
  } catch {
    return code;
  }
}
