'use client';

import { useQueryClient } from '@tanstack/react-query';
import { usePathname } from '@/i18n/navigation';
import { useAuthenticatedSession } from '@/components/providers/QueryProvider';
import { tripKeys } from '@/hooks/queries/keys';
import { useHydrated } from '@/hooks/usePageLoading';
import type { TripWithMembers } from '@/types';
import { ROUTES } from '@/constants/routes';
import { tripIdFromPath } from '@/lib/quickAdd';
import { MapSkeleton } from '@/components/map/MapSkeleton';
import {
  tripTabSkeleton,
  RouteSkeleton,
  SettingsMenuSkeleton,
  StatsDashboardSkeleton,
  TripsPageSkeleton,
} from '@/components/skeletons';

/** A return visit can stream the route before the list page mounts. Only use
 * the current account's successful snapshot, without starting another read. */
function TripsLoading() {
  const client = useQueryClient();
  const authenticated = useAuthenticatedSession();
  const hydrated = useHydrated();
  const snapshot =
    authenticated && hydrated ? client.getQueryState<TripWithMembers[]>(tripKeys.list) : undefined;
  const trips =
    snapshot?.status === 'success' && !snapshot.isInvalidated ? snapshot.data : undefined;
  const active = trips?.filter((trip) => trip.archived_at == null).length;
  return <TripsPageSkeleton count={active} hasArchived={active !== trips?.length} />;
}

/** A direct visit can stream the app fallback before the page's own loading state. */
export default function Loading() {
  const path = usePathname().replace(/\/$/, '');
  if (path === ROUTES.TRIPS) return <TripsLoading />;
  if (path === ROUTES.MAP) return <MapSkeleton />;
  if (path === ROUTES.SETTINGS) return <SettingsMenuSkeleton />;
  if (path === ROUTES.STATS) return <StatsDashboardSkeleton />;
  const tripId = tripIdFromPath(path);
  if (tripId) return tripTabSkeleton(tripId, path) ?? <RouteSkeleton />;
  return <RouteSkeleton />;
}
