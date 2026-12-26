'use client';

import { usePathname } from '@/i18n/navigation';
import { RouteSkeleton, SettlementSkeleton } from '@/components/skeletons';

/** A direct visit can stream the app fallback before the trip layout arrives. */
export default function Loading() {
  const pathname = usePathname();
  return /^\/trips\/[^/]+\/settlement\/?$/.test(pathname) ? (
    <SettlementSkeleton />
  ) : (
    <RouteSkeleton />
  );
}
