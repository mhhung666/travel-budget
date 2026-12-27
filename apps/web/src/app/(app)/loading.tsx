'use client';

import { usePathname } from '@/i18n/navigation';
import { RouteSkeleton, SettlementSkeleton, TripDetailSkeleton } from '@/components/skeletons';

/** A direct visit can stream the app fallback before the trip layout arrives. */
export default function Loading() {
  const tab = /^\/trips\/[^/]+\/(settlement|expenses)\/?$/.exec(usePathname())?.[1];
  if (tab === 'expenses') return <TripDetailSkeleton />;
  if (tab === 'settlement') return <SettlementSkeleton />;
  return <RouteSkeleton />;
}
