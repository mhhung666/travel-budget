import { onlineManager, type QueryClient } from '@tanstack/react-query';
import { getTrips } from '@/actions';
import { unwrapActionResult } from '@/lib/actionQuery';
import { requireWebLedger } from '@/lib/webLedger';
import type { TripShell, TripWithMembers } from '@/types';
import { tripKeys } from './keys';

export const tripListQuery = {
  queryKey: tripKeys.list,
  queryFn: async (): Promise<TripWithMembers[]> =>
    requireWebLedger(unwrapActionResult(await getTrips())),
};

/** The quick-add picker can be the only (disabled) observer while a trip is open.
 * invalidateQueries alone won't reload that list, even with refetchType: 'all'.
 * Refresh a previously loaded list only. Recompute balances on the server so
 * replaying an outbox entry never increments a person's share twice. */
export function refreshTripList(client: QueryClient) {
  const queryKey = tripKeys.list;
  const cached = client.getQueryData<TripWithMembers[]>(queryKey);
  if (!cached?.length || !onlineManager.isOnline()) {
    return client.invalidateQueries({ queryKey });
  }
  void client.cancelQueries({ queryKey, exact: true }, { revert: false, silent: true });
  void client.invalidateQueries({ queryKey, refetchType: 'none' });
  const refresh = client.prefetchQuery(tripListQuery);
  // Warm an inactive picker in the background. Only visible cards need to wait.
  return client.getQueryCache().find({ queryKey })?.isActive() ? refresh : Promise.resolve();
}

/** Creation opens the ID route, cards open the code route. Never copy private
 * content between those caches: invalidate an already-known alternate route. */
export function otherTripRoute(client: QueryClient, tripId: string) {
  const shell = client.getQueryData<TripShell>(tripKeys.shell(tripId));
  const trip =
    shell ??
    client
      .getQueryData<TripWithMembers[]>(tripKeys.list)
      ?.find((row) => row.id === tripId || row.hash_code === tripId);
  if (!trip) return;
  const other = tripId === trip.id ? trip.hash_code : trip.id;
  return other && other !== tripId ? other : undefined;
}

export function invalidateOtherTripRoute(client: QueryClient, tripId: string) {
  const other = otherTripRoute(client, tripId);
  if (other) void client.invalidateQueries({ queryKey: tripKeys.all(other) });
}
