'use client';

import { useEffect, useState } from 'react';
import { useIsFetching } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { tripKeys } from '@/hooks/queries/keys';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';

/** One delayed indicator for background reads, without moving the page content. */
export function TripRefreshIndicator({ tripId }: { tripId: string }) {
  const t = useTranslations('common');
  const online = useOnlineStatus();
  const count = useIsFetching({
    queryKey: tripKeys.all(tripId),
    type: 'active',
    predicate: (query) => query.state.data !== undefined,
  });
  const refreshing = online && count > 0;
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setVisible(refreshing), refreshing ? 600 : 0);
    return () => clearTimeout(timer);
  }, [refreshing]);

  if (!refreshing || !visible) return null;
  return (
    <div
      role="status"
      className="pointer-events-none absolute inset-x-0 bottom-0 h-0.5 bg-primary/25"
    >
      <span aria-hidden className="block h-full w-full bg-primary motion-safe:animate-pulse" />
      <span className="sr-only">{t('queryRefreshing')}</span>
    </div>
  );
}
