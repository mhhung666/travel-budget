import { useCallback, useEffect, useState } from 'react';
import { AppState } from 'react-native';
import {
  infiniteQueryOptions,
  queryOptions,
  useQueryClient,
  onlineManager,
  useInfiniteQuery,
  useQuery,
} from '@tanstack/react-query';
import {
  tripsV2Schema,
  tripSelectionV2Schema,
  tripListQuerySchema,
  type TripListQuery,
} from '@travel-budget/contracts';
import { ApiError } from '@/api/client';
import { landingSchema } from '@/api/contracts';
import type { SessionManager } from '@/api/session';
import { useAuth } from '@/features/auth/AuthProvider';
import { resetTripPages } from './tripListCache';
import { keepAccessDenial } from '@/features/auth/accessGuard';
import { localDate } from '@/i18n/format';

// Align the next read with a local minute boundary even if this screen was
// opened just before midnight. Date-only consumers keep the same value all day.
function useLocalClock<T>(read: (now: Date) => T) {
  const [value, setValue] = useState(() => read(new Date()));
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const update = () => {
      clearTimeout(timer);
      const now = new Date();
      setValue(read(now));
      timer = setTimeout(update, 60_000 - (now.getTime() % 60_000));
    };
    const subscription = AppState.addEventListener('change', update);
    update();
    return () => {
      subscription.remove();
      clearTimeout(timer);
    };
  }, [read]);
  return value;
}

type TripListMode = Pick<TripListQuery, 'archive' | 'sort'>;
type ListRequester = Pick<SessionManager, 'requestAs'> & {
  api: Pick<SessionManager['api'], 'environment'>;
};
/** Explicit list modes share the existing successful-write invalidation prefix. */
export const tripListQuery = (
  manager: ListRequester,
  userId: string | undefined,
  date: string,
  mode: TripListMode,
  preferredTripId?: string | null
) => {
  const input = tripListQuerySchema.parse({
    date,
    ...mode,
    preferred_trip_id: preferredTripId ?? undefined,
  });
  return infiniteQueryOptions({
    // Keep the resource prefix so existing successful writes invalidate every list mode.
    queryKey: [
      manager.api.environment,
      userId,
      'trips',
      date,
      'v2',
      input.archive,
      input.sort,
      ...(preferredTripId ? [preferredTripId] : []),
    ],
    enabled: !!userId,
    initialPageParam: 1,
    queryFn: async ({ pageParam, signal }) => {
      if (!userId) throw new ApiError('CANCELLED');
      const result = await manager.requestAs(
        userId,
        `/trips?page=${pageParam}&date=${date}&archive=${input.archive}&sort=${input.sort}${preferredTripId ? `&preferred_trip_id=${encodeURIComponent(preferredTripId)}` : ''}`,
        tripsV2Schema,
        { signal }
      );
      if (
        !result.metadata ||
        result.metadata.archive !== input.archive ||
        result.metadata.sort !== input.sort ||
        result.metadata.date !== date ||
        (preferredTripId && result.metadata.preferredTripId !== preferredTripId)
      )
        throw new ApiError('TRIP_LIST_SERVICE_UNAVAILABLE');
      return tripSelectionV2Schema.parse(result);
    },
    getNextPageParam: (page) => page.nextPage ?? undefined,
  });
};
export function useTripList(mode: TripListMode, enabled = true, preferredTripId?: string | null) {
  const { manager, user } = useAuth();
  const client = useQueryClient();
  const options = tripListQuery(manager, user?.id, useLocalClock(localDate), mode, preferredTripId);
  const query = useInfiniteQuery({
    ...options,
    enabled: options.enabled && enabled,
    refetchOnMount: mode.sort === 'quick-add' ? 'always' : true,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const { refetch } = query;
  const refresh = useCallback(async () => {
    if (!enabled || !user) return;
    await client.cancelQueries({ queryKey: [manager.api.environment, user?.id, 'trips'] });
    resetTripPages(client, manager.api.environment, user?.id);
    return refetch();
  }, [client, manager, user, enabled, refetch]);
  useEffect(() => {
    const foreground = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refresh();
    });
    const connection = onlineManager.subscribe((connected) => {
      if (connected) void refresh();
    });
    return () => {
      foreground.remove();
      connection();
    };
  }, [refresh]);
  return { ...query, refresh };
}
export function useTripCandidates(enabled = true, preferredTripId?: string | null) {
  return useTripList({ archive: 'unarchived', sort: 'quick-add' }, enabled, preferredTripId);
}
export const tripQuery = (
  manager: Pick<SessionManager, 'request'> & { api: Pick<SessionManager['api'], 'environment'> },
  userId: string | undefined,
  id: string,
  date: string
) =>
  queryOptions({
    queryKey: [manager.api.environment, userId, 'trip', id, date, 'v2'],
    enabled: !!userId,
    queryFn: ({ client, queryKey, signal }) =>
      keepAccessDenial(client, queryKey, () =>
        manager.request(`/trips/${encodeURIComponent(id)}/landing?date=${date}`, landingSchema, {
          signal,
        })
      ),
  });
function useTripAtDate(id: string, date: string) {
  const { manager, user } = useAuth();
  return useQuery(tripQuery(manager, user?.id, id, date));
}

export function useTrip(id: string) {
  return useTripAtDate(id, useLocalClock(localDate));
}

const currentTime = (now: Date) => now;

export function useTripClock() {
  return useLocalClock(currentTime);
}

export function useTripOverview(id: string) {
  // Use one snapshot for the itinerary and the server's payment date.
  const now = useTripClock();
  const query = useTripAtDate(id, localDate(now));
  return { now, query };
}
