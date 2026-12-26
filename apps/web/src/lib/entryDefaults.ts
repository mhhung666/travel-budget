import { CATEGORY_CODES, DEFAULT_CATEGORY } from '@/constants/categories';
import { getTripDefaultCurrency, getTripExpenseCurrencies } from '@/lib/tripCurrency';
import type { TripCurrencySettings } from '@/types';

// localStorage is already origin scoped. Only remember standard codes, never
// amounts, identities of payers, free text, dates, attachments or quotes.
function read(key: string) {
  try {
    return localStorage.getItem(key) ?? '';
  } catch {
    return '';
  }
}

function remember(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Preferences are optional even when the journal is available.
  }
}

export function lastTripCurrency(userId: string, allowed: string[]) {
  const code = read('trip-currency:v1:' + userId);
  return allowed.includes(code) ? code : 'TWD';
}

export function rememberTripCurrency(userId: string, currency: string) {
  remember('trip-currency:v1:' + userId, currency);
}

export function expenseDefaults(
  userId: string | undefined,
  tripId: string,
  base: string,
  settings?: TripCurrencySettings | null
) {
  const key = userId && `expense-defaults:v1:${userId}:${tripId}:${base}`;
  const configured = getTripDefaultCurrency(settings, base);
  const allowed = getTripExpenseCurrencies(settings, undefined, base);
  return {
    read() {
      const [previous, currency, category] = (key ? read(key) : '').split(':');
      // Changing the shared default takes precedence over a previous local choice.
      return {
        currency: previous === configured && allowed.includes(currency) ? currency : configured,
        category: CATEGORY_CODES.includes(category) ? category : DEFAULT_CATEGORY,
      };
    },
    save({ currency, category }: { currency: string; category: string }) {
      if (key && allowed.includes(currency) && CATEGORY_CODES.includes(category))
        remember(key, [configured, currency, category].join(':'));
    },
  };
}
