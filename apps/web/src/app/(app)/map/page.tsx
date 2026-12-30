'use client';

import { useContext } from 'react';
import { MapWait } from '@/components/map/MapLoadingBoundary';
import { ClientQueryBoundary } from '@/components/common/ClientQueryBoundary';
import { MapSkeleton } from '@/components/map/MapSkeleton';
import { MapSignIn } from '@/components/map/MapSignIn';
import { useAuthenticatedSession } from '@/components/providers/QueryProvider';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import { queryAccessChanged, queryRequiresLogin } from '@/lib/actionQuery';
import { needsInitialPlaceholder } from '@/lib/queryReadState';
import { TripMapView } from '@/components/map';
import { useTrips } from '@/hooks/queries';
import { QueryFeedback, QueryFeedbackGroup } from '@/components/common/QueryFeedback';

export default function MapPage() {
  const authenticated = useAuthenticatedSession();
  // Detach query observers on explicit reload. Otherwise a cancelled action
  // can retry in WebKit before the replacement document has arrived.
  const { reloading } = useContext(MapWait);
  if (!authenticated) return <MapSignIn />;
  if (reloading) return <MapSkeleton />;
  return (
    <ClientQueryBoundary fallback={<MapSkeleton />}>
      <MapContent />
    </ClientQueryBoundary>
  );
}

function MapContent() {
  const query = useTrips();
  const online = useOnlineStatus();
  if (queryRequiresLogin(query)) return <MapSignIn />;
  const denied = queryAccessChanged(query);
  const loading = !denied && needsInitialPlaceholder(query, online);
  const hasTrips = !denied && query.data !== undefined;
  return (
    <QueryFeedbackGroup>
      <QueryFeedback
        hasData={hasTrips}
        isError={query.isError}
        isFetching={query.isFetching}
        isPaused={query.isPaused}
        onRetry={() => void query.refetch()}
      />
      {(hasTrips || loading) && (
        <TripMapView
          trips={query.data ?? []}
          loading={loading}
          refreshingTrips={query.isFetching}
          error=""
        />
      )}
    </QueryFeedbackGroup>
  );
}
