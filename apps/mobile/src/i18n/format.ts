import { CURRENCY_SYMBOLS, formatLedgerAmount } from '@travel-budget/contracts';
import type { AppLocale } from './messages';

export const displayLocales: Record<AppLocale, string> = {
  zh: 'zh-TW',
  'zh-CN': 'zh-CN',
  en: 'en-US',
  jp: 'ja-JP',
};
// A phone may only have the OS locale's weekday data, even with a different in-app language.
const weekdays = {
  zh: ['週日', '週一', '週二', '週三', '週四', '週五', '週六'],
  'zh-CN': ['周日', '周一', '周二', '周三', '周四', '周五', '周六'],
  en: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
  jp: ['日', '月', '火', '水', '木', '金', '土'],
} as const satisfies Record<AppLocale, readonly string[]>;
export function listClockDate(now: Date, locale: AppLocale) {
  const day = weekdays[locale][now.getDay()];
  const date = `${now.getMonth() + 1}/${now.getDate()}`;
  if (locale === 'en') return `${day}, ${date}`;
  if (locale === 'jp') return `${date}(${day})`;
  return date + day;
}

/** Display only: preserve cents for every currency, including JPY; never change stored amounts. */
export function formatCurrency(value: number, currency: string, locale: AppLocale = 'en') {
  return formatLedgerAmount(value, currency, displayLocales[locale]);
}
/** Original amounts always identify the currency; unknown symbols already include its code. */
export function formatOriginalAmount(value: number, currency: string, locale: AppLocale = 'en') {
  const amount = formatCurrency(value, currency, locale);
  return typeof CURRENCY_SYMBOLS[currency] === 'string' ? `${currency} · ${amount}` : amount;
}
export const money = (value: number, locale: AppLocale = 'en') =>
  formatCurrency(value, 'TWD', locale);

/** Construct the calendar components directly; device time zones cannot move a date-only day. */
export function formatDate(value: string, locale: AppLocale = 'en') {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return value;
  const year = Number(match[1]),
    month = Number(match[2]),
    day = Number(match[3]);
  if (locale !== 'en') return `${year}年${month}月${day}日`;
  const months = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
  ];
  return months[month - 1] ? `${months[month - 1]} ${day}, ${year}` : value;
}

/** Calendar date of an instant in the device time zone, as date-only text. */
export function localDate(now = new Date()) {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

/** Show full rate precision; use round-trip exponent text for extreme magnitudes, never zero. */
export function formatRate(rate: number, locale: AppLocale = 'en') {
  if (!Number.isFinite(rate) || (rate !== 0 && (Math.abs(rate) < 1e-8 || Math.abs(rate) >= 1e21)))
    return String(rate);
  return new Intl.NumberFormat(displayLocales[locale], { maximumSignificantDigits: 17 }).format(
    rate
  );
}

/** An instant, unlike a date-only value: display its original deadline in the device time zone. */
export function formatInstant(value: number, locale: AppLocale = 'en') {
  return new Intl.DateTimeFormat(displayLocales[locale], {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(new Date(value));
}
