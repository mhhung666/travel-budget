import { infiniteQueryOptions, queryOptions } from '@tanstack/react-query';
import {
  spendingSummarySchema,
  spendingPageSchema,
  type SpendingQuery,
  type SpendingPageQuery,
  type SpendingSummary,
  type SpendingPage,
} from '@travel-budget/contracts';
import type { SessionManager } from '@/api/session';
import { ApiError } from '@/api/client';

export type SpendingSource = {
  manager: Pick<SessionManager, 'requestAs' | 'getSignInVersion'> & {
    api: Pick<SessionManager['api'], 'environment'>;
  };
  actor: string;
};
export type SpendingFilter = Pick<
  SpendingPageQuery,
  'tripId' | 'category' | 'itemId' | 'periodStart' | 'periodEnd'
>;

function options({ manager, actor }: SpendingSource) {
  return {
    queryKey: [
      manager.api.environment,
      actor,
      'personal-spending',
      manager.getSignInVersion(),
    ] as const,
    retry: false,
    gcTime: 0,
    staleTime: Infinity,
    refetchOnMount: 'always' as const,
  };
}
function path(route: string, input: SpendingQuery | SpendingPageQuery) {
  const query = Object.entries(input)
    .filter(([, value]) => value !== undefined)
    .map(([k, v]) => k + '=' + encodeURIComponent(String(v)))
    .join('&');
  return route + (query ? '?' + query : '');
}

export function spendingOptions(source: SpendingSource, range: SpendingQuery) {
  const base = options(source);
  return queryOptions({
    ...base,
    queryKey: [...base.queryKey, 'summary', range],
    queryFn: ({ signal }) =>
      source.manager.requestAs(source.actor, path('/me/spending', range), spendingSummarySchema, {
        signal,
      }),
  });
}

export function pageOptions(
  source: SpendingSource,
  range: SpendingQuery,
  summary: SpendingSummary,
  filter: SpendingFilter
) {
  const base = options(source);
  const parameters: SpendingPageQuery = {
    startDate: range.startDate,
    endDate: range.endDate,
    displayCurrency: summary.displayCurrency,
    ratesAsOf: summary.ratesAsOf,
    offsetMinutes: summary.offsetMinutes,
    ...filter,
  };
  return infiniteQueryOptions({
    ...base,
    queryKey: [...base.queryKey, 'page', parameters],
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ signal, pageParam }) => {
      const page = await source.manager.requestAs(
        source.actor,
        path('/me/spending/expenses', { ...parameters, cursor: pageParam }),
        spendingPageSchema,
        { signal }
      );
      if (page.displayCurrency !== summary.displayCurrency)
        throw new ApiError('PREFERENCE_CHANGED', 409);
      return page;
    },
    getNextPageParam: (
      last: SpendingPage,
      _pages: SpendingPage[],
      _cursor: string | undefined,
      previous: (string | undefined)[]
    ) => (last.nextCursor && !previous.includes(last.nextCursor) ? last.nextCursor : undefined),
  });
}

export function uniqueSpendingRows(pages: SpendingPage[]) {
  const seen = new Set<string>();
  return pages
    .flatMap((page) => page.items)
    .filter((row) => {
      if (seen.has(row.id)) return false;
      seen.add(row.id);
      return true;
    });
}

// A numeric keyboard is sufficient for both typing and pasting a date.
export function dateInput(value: string) {
  const digits = value.replace(/\D/g, '').slice(0, 8);
  return [digits.slice(0, 4), digits.slice(4, 6), digits.slice(6)].filter(Boolean).join('-');
}
