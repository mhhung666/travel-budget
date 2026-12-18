import { useSyncExternalStore } from 'react';
import { focusManager, useQuery } from '@tanstack/react-query';
import { useIsFocused } from 'expo-router';
import { personalBudgetSchema, matchesPersonalBudget } from '@travel-budget/contracts';
import { ApiError } from '@/api/client';
import { useAuth } from '@/features/auth/AuthProvider';
import { useDraftCatalog } from '@/features/localDrafts/provider';
import { expenseReadGuard, expenseReadWait } from '@/features/expenses/readGuard';
import { openMutationStore } from '@/storage/pendingExpenseDatabase';
import { localDate } from '@/i18n/format';
import { useOnline } from '@/providers/useOnline';

interface Source {
  tripId: string;
  currency: string;
  // A new expense preview has no balance yet. In that case use the single
  // authoritative response for both total and spent.
  spent?: number;
  // List rows have the member’s share but no budget. The private read supplies it.
  total?: number | null;
  startDate?: string | null;
  endDate?: string | null;
  version: number | string;
}

/** Optional figures share the user's trip access. Never mix a fresh quote with older totals. */
export function usePersonalBudget(source: Source | null, now: Date) {
  const { manager, user, status } = useAuth();
  const { catalog } = useDraftCatalog();
  const focused = useIsFocused();
  const active = useSyncExternalStore(focusManager.subscribe, () => focusManager.isFocused());
  const online = useOnline();
  const signIn = manager.getSignInVersion();
  const environment = manager.api.environment;
  const scope = user ? { environment, accountId: user.id } : null;
  const { tripId, version, currency, total, spent } = source ?? {};
  const day = localDate(now);
  const offsetMinutes = -now.getTimezoneOffset();
  const enabled =
    !!tripId &&
    !!scope &&
    status === 'signedIn' &&
    focused &&
    active &&
    online &&
    catalog.isVisible(scope, tripId);
  const { data, isError, isFetching } = useQuery({
    queryKey: [
      environment,
      user?.id,
      'personal-budget',
      tripId,
      signIn,
      version,
      day,
      offsetMinutes,
      currency,
      total,
      spent,
      enabled,
    ],
    enabled,
    gcTime: 0,
    retry: false,
    queryFn: async ({ signal }) => {
      if (!scope || !tripId || manager.getSignInVersion() !== signIn)
        throw new ApiError('CANCELLED');
      const beforeSend = await expenseReadGuard(manager, catalog, scope, tripId);
      try {
        const result = await manager.requestAs(
          scope.accountId,
          '/trips/' +
            encodeURIComponent(tripId) +
            '/personal-budget?offsetMinutes=' +
            offsetMinutes,
          personalBudgetSchema,
          { signal, beforeSend }
        );
        beforeSend();
        return result;
      } catch (error) {
        const wait = expenseReadWait(error);
        if (wait) await (await openMutationStore()).pause(scope, wait);
        throw error;
      }
    },
  });
  if (!enabled || !source || !data || isFetching || isError) return null;
  return matchesPersonalBudget(data, {
    ...source,
    spent: source.spent ?? data.spent,
    day,
    total: source.total === undefined ? (data?.total ?? null) : source.total,
  })
    ? data
    : null;
}
