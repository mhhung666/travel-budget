export interface Category {
  code: string;
  nameKey: string; // i18n key for the category name
}

/**
 * Expense categories with i18n keys for names
 */
export const CATEGORIES: Category[] = [
  { code: 'accommodation', nameKey: 'category.accommodation' },
  { code: 'transportation', nameKey: 'category.transportation' },
  { code: 'food', nameKey: 'category.food' },
  { code: 'shopping', nameKey: 'category.shopping' },
  { code: 'entertainment', nameKey: 'category.entertainment' },
  { code: 'tickets', nameKey: 'category.tickets' },
  { code: 'other', nameKey: 'category.other' },
] as const;

/**
 * Valid category codes for validation
 */
export const CATEGORY_CODES = CATEGORIES.map((c) => c.code);

/**
 * Default category
 */
export const DEFAULT_CATEGORY = 'other';

/**
 * Get category by code
 */
export function getCategory(code: string): Category | undefined {
  return CATEGORIES.find((c) => c.code === code);
}
