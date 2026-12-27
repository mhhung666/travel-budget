'use client';

import { useContext } from 'react';
import { MapWait } from '@/components/map/MapLoadingBoundary';
import { ClientQueryBoundary } from '@/components/common/ClientQueryBoundary';
import { MapSkeleton } from '@/components/map/MapSkeleton';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import { queryAccessChanged } from '@/lib/actionQuery';
import { needsInitialPlaceholder } from '@/lib/queryReadState';
import { TripMapView } from '@/components/map';
import { useTrips } from '@/hooks/queries';
import { QueryFeedback, QueryFeedbackGroup } from '@/components/common/QueryFeedback';

// 登入守衛與 user 注入由 (app)/layout.tsx 的 App Shell 處理。
export default function MapPage() {
  // Detach query observers on explicit reload. Otherwise a cancelled action
  // can retry in WebKit before the replacement document has arrived.
  const { reloading } = useContext(MapWait);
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
