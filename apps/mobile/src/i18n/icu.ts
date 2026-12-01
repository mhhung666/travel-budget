import { IntlMessageFormat } from 'intl-messageformat';
import type { AppLocale } from './messages.ts';

const formatters = new Map<string, IntlMessageFormat>();

function toIcuLocale(locale: AppLocale): string {
  return locale === 'jp' ? 'ja' : locale;
}

/**
 * Shared ICU MessageFormat helper with per-locale+pattern caching.
 * Keeps parameter order and escaping inside localized templates rather than ad-hoc string concatenation.
 */
export function formatIcuMessage(
  locale: AppLocale,
  pattern: string,
  values: Record<string, string | number>
): string {
  const cacheKey = `${locale}\0${pattern}`;
  let formatter = formatters.get(cacheKey);
  if (!formatter) {
    formatter = new IntlMessageFormat(pattern, toIcuLocale(locale));
    formatters.set(cacheKey, formatter);
  }
  return String(formatter.format(values));
}
