'use client';
import { onlineManager, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { ROUTES } from '@/constants/routes';
import { localDateKey } from '@/lib/tripStatus';
import { warmSplit } from './tripFormReads';
import { tripKeys } from './keys';
import { usePathname } from '@/i18n/navigation';
import { useAuthenticatedSession } from '@/components/providers/QueryProvider';
import { getLedgerTripLanding as getTripLanding } from '@/actions/tripLanding.actions';
import type { TripLanding } from '@/types/tripLanding';
import { fetchWithPublicFallback } from './fetcher';
import { bootstrapLanding, isColdLanding } from './landingBootstrap';

function loadLanding(id: string, authenticated: boolean) {
  const date = localDateKey();
  return fetchWithPublicFallback(
    id,
    (tripId) => getTripLanding(tripId, date),
    { path: `landing?date=${date}` },
    null as unknown as TripLanding,
    authenticated
  );
}

/** Called by a member's explicit navigation, never on hover, focus or list rendering. */
export function startTripLanding(client: QueryClient, id: string, expectedAccount: string) {
  // Don't queue a new Server Action behind a previous page's in-flight work.
  if (!onlineManager.isOnline() || client.isFetching() || client.isMutating()) return;
  if (!isColdLanding(client, id)) return;
  const load = () => loadLanding(id, true);
  return client
    .prefetchQuery({
      queryKey: tripKeys.detail(id),
      queryFn: () => bootstrapLanding(client, id, 'trip', load, async () => (await load()).trip),
    })
    .then(() => warmSplit(client, id, expectedAccount));
}

export function useLandingRead(id: string) {
  const client = useQueryClient();
  const pathname = usePathname();
  const authenticated = useAuthenticatedSession();
  return <K extends 'trip' | 'shell' | 'itinerary'>(
    field: K,
    fallback: () => Promise<TripLanding[K]>
  ) => {
    if (pathname !== ROUTES.TRIP_DETAIL(id)) return fallback();
    return bootstrapLanding(client, id, field, () => loadLanding(id, authenticated), fallback);
  };
}
