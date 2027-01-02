'use client';
import { unwrapActionResult } from '@/lib/actionQuery';

import { useContext, useDeferredValue, useEffect } from 'react';
import { useExpectedAccount } from '@/components/providers/PrivateScope';
import { StatsReady } from '@/components/stats/StatsStartup';
import { MapWait } from '@/components/map/MapLoadingBoundary';
import { ROUTES } from '@/constants/routes';
import {
  useIsFetching,
  useIsRestoring,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { usePathname } from '@/i18n/navigation';
import { tripIdFromPath } from '@/lib/quickAdd';
import {
  getNotifications,
  getUnreadNotificationCount,
  markNotificationRead,
  markAllNotificationsRead,
} from '@/actions';
import { friendKeys, notificationKeys, tripKeys } from './keys';

/**
 * Unread notification count for the navbar bell badge.
 *
 * Polls every 60s and on window focus (overriding the global
 * `refetchOnWindowFocus: false`) so the badge stays roughly live. Web Push now
 * invalidates this query on arrival for instant updates (see
 * {@link useNotificationPushSync}); polling remains the fallback for users
 * without push. Failures preserve the last count and expose a retryable error.
 */
export function useUnreadNotificationCount(enabled = true) {
  // The first trip read resolves membership before the remaining tab reads
  // can start. Let those reads enter the serial action queue before the badge.
  const expectedAccount = useExpectedAccount();
  const client = useQueryClient();
  const path = usePathname();
  const tripId = tripIdFromPath(path);
  const map = useContext(MapWait);
  const statsReady = useContext(StatsReady);
  const openingTrip =
    useIsFetching({
      queryKey: tripKeys.shell(tripId ?? ''),
      predicate: (query) => query.state.data === undefined,
    }) > 0;
  const ready = useDeferredValue(!useIsRestoring(), false);
  // During a slow map read a queued badge request could start in an
  // unloading document. Explicitly opening the inbox is still independent.
  const openingMap = path === ROUTES.MAP && (!ready || map.waiting);
  return useQuery({
    queryKey: notificationKeys.unreadCount,
    queryFn: async ({ signal }): Promise<number> => {
      const data = unwrapActionResult(await getUnreadNotificationCount(expectedAccount));
      if (!signal.aborted)
        client.setQueryData(notificationKeys.friendRequests, data.friendRequests);
      return data.count;
    },
    enabled:
      enabled &&
      !openingMap &&
      (path !== ROUTES.STATS || statsReady) &&
      (!tripId || (ready && !openingTrip)),
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
    staleTime: 30_000,
  });
}

/**
 * Bridges Web Push → the in-app bell (ROADMAP #9 Phase 3). After each push the
 * service worker posts a `notification-received` message (see src/sw.ts); on
 * receipt we invalidate the notification queries so the unread badge + list
 * refresh instantly instead of waiting for the 60s poll. Polling stays as the
 * fallback for users without push. No-op where SW messaging is unavailable.
 */
export function useNotificationPushSync() {
  const queryClient = useQueryClient();
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    const handler = (event: MessageEvent) => {
      if ((event.data as { type?: string } | undefined)?.type === 'notification-received') {
        queryClient.invalidateQueries({ queryKey: notificationKeys.all });
        queryClient.invalidateQueries({ queryKey: friendKeys.all });
      }
    };
    navigator.serviceWorker.addEventListener('message', handler);
    return () => navigator.serviceWorker.removeEventListener('message', handler);
  }, [queryClient]);
}

/**
 * The notification list (newest first). Pass `enabled` to defer the fetch until
 * the bell panel is opened.
 */
export function useNotificationList(enabled = true) {
  const expectedAccount = useExpectedAccount();
  const client = useQueryClient();
  return useQuery({
    queryKey: notificationKeys.list,
    queryFn: async ({ signal }) => {
      const data = unwrapActionResult(await getNotifications(expectedAccount));
      if (!signal.aborted) client.setQueryData(notificationKeys.unreadCount, data.unreadCount);
      return data;
    },
    enabled,
    staleTime: 0,
    refetchInterval: 60_000,
    refetchOnWindowFocus: 'always',
  });
}

/**
 * Mark-read mutations. Both invalidate the list + unread-count so the badge and
 * panel refresh together.
 */
export function useNotificationMutations() {
  const expectedAccount = useExpectedAccount();
  const queryClient = useQueryClient();
  const options = {
    networkMode: 'always',
    retry: false,
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: notificationKeys.all });
    },
  } as const;

  const markRead = useMutation({
    ...options,
    mutationFn: async (id: string) =>
      unwrapActionResult(await markNotificationRead(id, expectedAccount)),
  });

  const markAllRead = useMutation({
    ...options,
    mutationFn: async (id: string) =>
      unwrapActionResult(await markAllNotificationsRead(id, expectedAccount)),
  });

  return { markRead, markAllRead };
}
