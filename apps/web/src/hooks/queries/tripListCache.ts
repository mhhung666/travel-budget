import { expectedQueryAccount } from '@/components/providers/PrivateScope';
import { onlineManager, type QueryClient, type QueryFunctionContext } from '@tanstack/react-query';
import { getTrips } from '@/actions';
import { reportAccessChanged, unwrapActionResult } from '@/lib/actionQuery';
import { requireWebLedger } from '@/lib/webLedger';
import type { Trip, TripShell, TripWithMembers } from '@/types';
import { tripKeys } from './keys';
import { discardTripLanding } from './landingBootstrap';

export const tripListQuery = {
  queryKey: tripKeys.list,
  queryFn: async ({ client }: QueryFunctionContext): Promise<TripWithMembers[]> => {
    try {
      return requireWebLedger(unwrapActionResult(await getTrips(expectedQueryAccount(client))));
    } catch (error) {
      // Losing the connection on a retry cannot undo an earlier refusal.
      // Keep the list hidden until a successful authorized read replaces it.
      const state = client.getQueryState(tripKeys.list);
      const denied = [state?.error, state?.fetchFailureReason].find(reportAccessChanged);
      throw denied && !reportAccessChanged(error) ? denied : error;
    }
  },
};

/** Publish the server-confirmed edit before the dialog closes. A shell and a
 * list card have independent balances, permissions and pending projections. */
export async function publishTripEdit(client: QueryClient, route: string, trip: Trip) {
  const routes = new Set([route, trip.id, trip.hash_code].filter(Boolean));
  for (const id of routes) discardTripLanding(client, id);
  const reads = [...routes].flatMap((id) => [tripKeys.shell(id), tripKeys.detail(id)]);
  await Promise.all(
    [tripKeys.list, ...reads].map((queryKey) => client.cancelQueries({ queryKey, exact: true }))
  );

  const header = { name: trip.name, start_date: trip.start_date, end_date: trip.end_date };
  for (const id of routes) {
    const shell = tripKeys.shell(id);
    const detail = tripKeys.detail(id);
    // Never seed an absent, denied or cleared route with a member response.
    if (client.getQueryState(shell)?.status === 'success') {
      client.setQueryData<TripShell>(shell, (old) =>
        old?.id === trip.id ? { ...old, ...header } : undefined
      );
    }
    if (client.getQueryState(detail)?.status === 'success') {
      client.setQueryData<Trip>(detail, (old) => {
        if (old?.id !== trip.id) return;
        return id === route ? trip : { ...old, ...header };
      });
    }
  }
  if (client.getQueryState(tripKeys.list)?.status === 'success') {
    client.setQueryData<TripWithMembers[]>(tripKeys.list, (rows) =>
      rows?.map((row) => (row.id === trip.id ? { ...row, ...header } : row))
    );
  }
  for (const queryKey of reads) void client.invalidateQueries({ queryKey, exact: true });
  void refreshTripList(client);
  return routes;
}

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
