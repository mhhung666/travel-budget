'use client';

import { ClientQueryBoundary } from '@/components/common/ClientQueryBoundary';
import { MapSkeleton } from '@/components/map/MapSkeleton';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import { needsInitialPlaceholder } from '@/lib/queryReadState';
import { TripMapView } from '@/components/map';
import { useTrips } from '@/hooks/queries';
import { QueryFeedback, QueryFeedbackGroup } from '@/components/common/QueryFeedback';

// 登入守衛與 user 注入由 (app)/layout.tsx 的 App Shell 處理。
export default function MapPage() {
  return (
    <ClientQueryBoundary fallback={<MapSkeleton />}>
      <MapContent />
    </ClientQueryBoundary>
  );
}

function MapContent() {
  const query = useTrips();
  const online = useOnlineStatus();
  const loading = needsInitialPlaceholder(query, online);
  return (
    <QueryFeedbackGroup>
      <QueryFeedback
        hasData={query.data !== undefined}
        isError={query.isError}
        isFetching={query.isFetching}
        isPaused={query.isPaused}
        onRetry={() => void query.refetch()}
      />
      {(query.data !== undefined || loading) && (
        <TripMapView trips={query.data ?? []} loading={loading} error="" />
      )}
    </QueryFeedbackGroup>
  );
}
