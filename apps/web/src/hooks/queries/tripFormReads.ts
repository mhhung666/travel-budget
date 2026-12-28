import {
  onlineManager,
  useIsRestoring,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';
import { getCurrentUser, getMembers, getTripShell, type AuthUserWithCreatedAt } from '@/actions';
import { useExpectedAccount } from '@/components/providers/PrivateScope';
import { useAuthenticatedSession } from '@/components/providers/QueryProvider';
import { unwrapActionResult } from '@/lib/actionQuery';
import { decideQuickAddTrip } from '@/lib/quickAdd';
import { localDateKey } from '@/lib/tripStatus';
import type { TripShell, TripWithMembers } from '@/types';
import { tripKeys } from './keys';
import { fetchWithPublicFallback } from './fetcher';

export const currentUserQuery = (expectedAccount: string) => ({
  queryKey: tripKeys.currentUser,
  queryFn: async (): Promise<AuthUserWithCreatedAt | null> =>
    unwrapActionResult(await getCurrentUser(expectedAccount)),
  staleTime: 5 * 60_000,
});

export const membersQuery = (tripId: string, authenticated: boolean) => ({
  queryKey: tripKeys.members(tripId),
  queryFn: () =>
    fetchWithPublicFallback(
      tripId,
      getMembers,
      { path: 'members', responseKey: 'members' },
      [],
      authenticated
    ),
});

export const shellQuery = (tripId: string, authenticated: boolean) => ({
  queryKey: tripKeys.shell(tripId),
  queryFn: () => {
    const viewerDate = localDateKey();
    return fetchWithPublicFallback(
      tripId,
      (id) => getTripShell(id, viewerDate),
      { path: 'shell', responseKey: 'shell' },
      null as unknown as TripShell,
      authenticated
    );
  },
});

/** Only a successful live member shell can start these reads. Use the same
 * keys and action checks as the form, never copy roster data across routes. */
export function warmSplit(client: QueryClient, tripId: string, expectedAccount: string) {
  if (!onlineManager.isOnline() || client.isMutating()) return;
  const shell = client.getQueryState<TripShell>(tripKeys.shell(tripId));
  if (shell?.status !== 'success' || shell.isInvalidated || !shell.data?.role || !shell.data.ledger)
    return;
  if (client.getQueryData(tripKeys.members(tripId)) === undefined)
    void client.prefetchQuery(membersQuery(tripId, true));
  if (client.getQueryData(tripKeys.currentUser) === undefined)
    void client.prefetchQuery(currentUserQuery(expectedAccount));
}

/** On explicit expense intent only. A card identifies the target, never
 * its permissions. Do not guess which ledger a picker will select. */
export function useQuickExpenseIntent() {
  const client = useQueryClient();
  const authenticated = useAuthenticatedSession();
  const expectedAccount = useExpectedAccount();
  const restoring = useIsRestoring();
  return (target?: Pick<TripWithMembers, 'id' | 'hash_code'>) => {
    if (!authenticated || restoring || !onlineManager.isOnline() || client.isMutating()) return;
    const list = client.getQueryState<TripWithMembers[]>(tripKeys.list);
    if (list?.status !== 'success' || list.isInvalidated || !list.data) return;
    const decision = target ? null : decideQuickAddTrip(list.data);
    const trip = target
      ? list.data.find((row) => row.id === target.id && row.hash_code === target.hash_code)
      : decision?.kind === 'direct'
        ? decision.trip
        : null;
    if (!trip?.hash_code || trip.archived_at != null) return;
    const id = trip.hash_code;
    const state = client.getQueryState<TripShell>(tripKeys.shell(id));
    if (
      state?.status === 'error' ||
      (state?.data && (!state.data.role || state.data.id !== trip.id))
    )
      return;
    return client
      .prefetchQuery(shellQuery(id, true))
      .then(() => warmSplit(client, id, expectedAccount));
  };
}
