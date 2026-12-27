'use client';

import { usePathname } from '@/i18n/navigation';
import { ROUTES } from '@/constants/routes';
import { tripIdFromPath } from '@/lib/quickAdd';
import { MapSkeleton } from '@/components/map/MapSkeleton';
import {
  ItinerarySkeleton,
  RouteSkeleton,
  SettingsMenuSkeleton,
  SettlementSkeleton,
  StatsDashboardSkeleton,
  TripDetailSkeleton,
  TripsPageSkeleton,
} from '@/components/skeletons';

/** A direct visit can stream the app fallback before the page's own loading state. */
export default function Loading() {
  const path = usePathname().replace(/\/$/, '');
  if (path === ROUTES.TRIPS) return <TripsPageSkeleton />;
  if (path === ROUTES.MAP) return <MapSkeleton />;
  if (path === ROUTES.SETTINGS) return <SettingsMenuSkeleton />;
  if (path === ROUTES.STATS) return <StatsDashboardSkeleton />;
  const tripId = tripIdFromPath(path);
  if (tripId) {
    if (path === ROUTES.TRIP_DETAIL(tripId)) return <ItinerarySkeleton />;
    if (path === ROUTES.TRIP_EXPENSES(tripId)) return <TripDetailSkeleton />;
    if (path === ROUTES.TRIP_SETTLEMENT(tripId)) return <SettlementSkeleton />;
  }
  return <RouteSkeleton />;
}
