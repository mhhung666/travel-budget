'use client';
import { QueryStatus } from '@/components/common/QueryStatus';

import { useParams } from 'next/navigation';
import { TripStatsView } from '@/components/stats';
import { useTripStats } from '@/hooks/queries';
import { useTripSpaceActions } from '@/components/trips/space/TripSpaceContext';
import { TripStatsSkeleton } from '@/components/skeletons';
import { usePageLoading } from '@/hooks/usePageLoading';

export default function TripStatsPage() {
  const params = useParams();
  const tripId = params.id as string;

  const { statsLayout } = useTripSpaceActions();
  const query = useTripStats(tripId);
  const { data: stats } = query;
  const loading = usePageLoading(query);

  if (loading) {
    return <TripStatsSkeleton layout={statsLayout} />;
  }

  if (query.data === undefined) return <QueryStatus query={query} />;

  // 頁首由行程空間殼提供（分頁列已標示所在位置）
  return (
    <div className="container mx-auto max-w-6xl py-4 px-4 sm:px-6">
      <QueryStatus query={query} />
      {stats && <TripStatsView stats={stats} />}
    </div>
  );
}
