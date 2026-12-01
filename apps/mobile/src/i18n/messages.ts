import {
  accountAndPreferencesMessages,
  type AccountAndPreferencesMessages,
} from './catalogs/accountAndPreferences.ts';
import {
  expensesAndDraftsMessages,
  type ExpensesAndDraftsMessages,
} from './catalogs/expensesAndDrafts.ts';
import {
  itineraryAndSocialMessages,
  type ItineraryAndSocialMessages,
} from './catalogs/itineraryAndSocial.ts';
import {
  ledgerAndBudgetsMessages,
  type LedgerAndBudgetsMessages,
} from './catalogs/ledgerAndBudgets.ts';
import {
  tripsAndNavigationMessages,
  type TripsAndNavigationMessages,
} from './catalogs/tripsAndNavigation.ts';

export const messageCatalogSlices = [
  itineraryAndSocialMessages,
  accountAndPreferencesMessages,
  tripsAndNavigationMessages,
  ledgerAndBudgetsMessages,
  expensesAndDraftsMessages,
] as const;

export type Messages = ItineraryAndSocialMessages &
  AccountAndPreferencesMessages &
  TripsAndNavigationMessages &
  LedgerAndBudgetsMessages &
  ExpensesAndDraftsMessages;

function mergeLocale(locale: 'zh' | 'zh-CN' | 'en' | 'jp'): Messages {
  return {
    ...itineraryAndSocialMessages[locale],
    ...accountAndPreferencesMessages[locale],
    ...tripsAndNavigationMessages[locale],
    ...ledgerAndBudgetsMessages[locale],
    ...expensesAndDraftsMessages[locale],
  };
}

export const messages = {
  zh: mergeLocale('zh'),
  'zh-CN': mergeLocale('zh-CN'),
  en: mergeLocale('en'),
  jp: mergeLocale('jp'),
} satisfies Record<string, Messages>;

export type AppLocale = keyof typeof messages;
