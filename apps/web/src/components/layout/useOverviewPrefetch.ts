'use client';

import { useSyncExternalStore } from 'react';
import { useIsRestoring, useQueryClient } from '@tanstack/react-query';
import { usePrivateScope } from '@/components/providers/QueryProvider';
import { ROUTES } from '@/constants/routes';
import { tripKeys } from '@/hooks/queries/keys';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import { localDateKey } from '@/lib/tripStatus';

const listOnly: readonly string[] = [ROUTES.TRIPS];
const listAndMap: readonly string[] = [ROUTES.TRIPS, ROUTES.MAP];

// Both pages read their data in the browser. A partial Link prefetch stops at
// loading.tsx, which can cover warm rows with a skeleton for a full round trip.
// Warm only the route code for usable reads in this session. Subscribing to
// the cache (not the queries) doesn't start reads or prevent garbage collection.
export function useOverviewPrefetch(userId?: string) {
  const client = useQueryClient();
  const scope = usePrivateScope();
  const restoring = useIsRestoring();
  const online = useOnlineStatus();
  const ready = useSyncExternalStore(
    client.getQueryCache().subscribe,
    () => {
      if (!userId || scope !== `user:${userId}` || !online || restoring) return null;
      const trips = client.getQueryState(tripKeys.list);
      if (trips?.status !== 'success' || trips.isInvalidated) return null;
      const places = client.getQueryState(tripKeys.visitedPlacesFor(null, localDateKey()));
      return places?.status === 'success' && !places.isInvalidated ? listAndMap : listOnly;
    },
    () => null
  );
  return (href: string) => ready?.includes(href) || undefined;
}
