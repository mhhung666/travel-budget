'use client';

import { useSyncExternalStore } from 'react';
import { useIsRestoring, useQueryClient } from '@tanstack/react-query';
import { usePrivateScope } from '@/components/providers/QueryProvider';
import { ROUTES } from '@/constants/routes';
import type { AuthUserWithCreatedAt } from '@/actions';
import { statsDateRange } from '@/lib/statsPeriod';
import { statsKey, tripKeys } from '@/hooks/queries/keys';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import { localDateKey } from '@/lib/tripStatus';

const listOnly: readonly string[] = [ROUTES.TRIPS];
const listAndMap: readonly string[] = [ROUTES.TRIPS, ROUTES.MAP];

// These pages read their data in the browser. A partial Link prefetch stops at
// loading.tsx, which can cover warm rows with a skeleton for a full round trip.
// Warm only the route code for usable reads in this session. Subscribing to
// the cache (not the queries) doesn't start reads or prevent garbage collection.
export function useOverviewPrefetch(userId?: string) {
  const client = useQueryClient();
  const scope = usePrivateScope();
  const restoring = useIsRestoring();
  const online = useOnlineStatus();
  const available = userId && scope === `user:${userId}` && online && !restoring;
  const ready = useSyncExternalStore(
    client.getQueryCache().subscribe,
    () => {
      if (!available) return null;
      const trips = client.getQueryState(tripKeys.list);
      if (trips?.status !== 'success' || trips.isInvalidated) return null;
      const places = client.getQueryState(tripKeys.visitedPlacesFor(null, localDateKey()));
      return places?.status === 'success' && !places.isInvalidated ? listAndMap : listOnly;
    },
    () => null
  );
  // /stats has no trip-list dependency. A saved filter, another currency or
  // an expense page alone cannot fill the default month summary.
  const reportReady = useSyncExternalStore(
    client.getQueryCache().subscribe,
    () => {
      if (!available) return false;
      const account = client.getQueryState<AuthUserWithCreatedAt | null>(tripKeys.currentUser);
      if (
        account?.status !== 'success' ||
        account.isInvalidated ||
        account.fetchFailureReason ||
        account.data?.id !== userId ||
        !account.data.preferred_currency
      )
        return false;
      const now = new Date();
      const report = client.getQueryState(
        statsKey({
          ...statsDateRange('month', localDateKey(now)),
          displayCurrency: account.data.preferred_currency,
          offsetMinutes: -now.getTimezoneOffset(),
        })
      );
      return report?.status === 'success' && !report.isInvalidated && !report.fetchFailureReason;
    },
    () => false
  );
  return (href: string) =>
    (href === ROUTES.STATS ? reportReady : ready?.includes(href)) || undefined;
}
