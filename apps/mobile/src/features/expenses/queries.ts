import {
  infiniteQueryOptions,
  queryOptions,
  useInfiniteQuery,
  useQuery,
  useQueryClient,
  type InfiniteData,
  type QueryClient,
} from '@tanstack/react-query';
import { useCallback } from 'react';
import type { z } from 'zod';
import { expenseDetailSchema, expensesSchema } from '@/api/contracts';
import type { SessionManager } from '@/api/session';
import { useAuth } from '@/features/auth/AuthProvider';
import { keepAccessDenial } from '@/features/auth/accessGuard';
import { isAccessDenied } from '@/features/auth/errorMessage';

type ExpensePage = z.infer<typeof expensesSchema>;
type Requester = Pick<SessionManager, 'request'> & {
  api: Pick<SessionManager['api'], 'environment'>;
};
const tripPath = (tripId: string) => `/trips/${encodeURIComponent(tripId)}`;

// Keys carry the API environment and account, so one account never reads another's cache entry.
export const expensesKey = (environment: string, userId: string | undefined, tripId: string) =>
  [environment, userId, 'expenses', tripId, 'v2'] as const;

export const expensesQuery = (manager: Requester, userId: string | undefined, tripId: string) =>
  infiniteQueryOptions({
    queryKey: expensesKey(manager.api.environment, userId, tripId),
    enabled: !!userId,
    initialPageParam: null as string | null,
    queryFn: ({ client, queryKey, pageParam, signal }) =>
      keepAccessDenial(client, queryKey, () =>
        manager.request(
          `${tripPath(tripId)}/expenses${pageParam ? `?cursor=${encodeURIComponent(pageParam)}` : ''}`,
          expensesSchema,
          { signal }
        )
      ),
    getNextPageParam: (page: ExpensePage) => page.nextCursor ?? undefined,
  });

export const expenseQuery = (
  manager: Requester,
  userId: string | undefined,
  tripId: string,
  expenseId: string
) =>
  queryOptions({
    queryKey: [manager.api.environment, userId, 'expense', tripId, expenseId, 'v2'],
    enabled: !!userId,
    queryFn: ({ client, queryKey, signal }) =>
      keepAccessDenial(client, queryKey, () =>
        manager.request(
          `${tripPath(tripId)}/expenses/${encodeURIComponent(expenseId)}`,
          expenseDetailSchema,
          { signal }
        )
      ),
  });

/**
 * Pull-to-refresh rereads the newest page only; older pages load on demand again. Skipped while an
 * access denial is recorded: `setQueryData` would clear the query's error and lift the denial.
 */
export function keepFirstPage(client: QueryClient, queryKey: readonly unknown[]) {
  if (isAccessDenied(client.getQueryState(queryKey)?.error)) return;
  client.setQueryData<InfiniteData<ExpensePage, string | null>>(
    queryKey,
    (data) => data && { pages: data.pages.slice(0, 1), pageParams: data.pageParams.slice(0, 1) }
  );
}

export function useExpenses(tripId: string, enabled = true) {
  const { manager, user } = useAuth();
  const client = useQueryClient();
  const options = expensesQuery(manager, user?.id, tripId);
  const query = useInfiniteQuery({
    ...options,
    enabled: enabled && options.enabled,
    refetchOnMount: false,
  });
  const { refetch } = query;
  const refresh = useCallback(() => {
    keepFirstPage(client, expensesKey(manager.api.environment, user?.id, tripId));
    return refetch();
  }, [client, manager, user?.id, tripId, refetch]);
  const cancel = useCallback(
    () =>
      client.cancelQueries({
        queryKey: expensesKey(manager.api.environment, user?.id, tripId),
        exact: true,
      }),
    [client, manager, user?.id, tripId]
  );
  return { query, refresh, cancel };
}
export function useExpense(tripId: string, expenseId: string) {
  const { manager, user } = useAuth();
  return useQuery({
    ...expenseQuery(manager, user?.id, tripId, expenseId),
    refetchOnMount: 'always',
  });
}
