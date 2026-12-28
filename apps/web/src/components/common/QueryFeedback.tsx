'use client';

import { useCallback, useContext, useLayoutEffect, useState, type ReactNode } from 'react';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { ReadFeedbackContext, type ReadNotice } from '@/components/ui/read-feedback-context';
import { ErrorState } from './ErrorState';

/** The shell and its active tab can fail on the same refresh. One button
 * retries only the failed reads still on screen. The offline banner already
 * covers cached data, so only missing data needs an additional explanation. */
export function QueryFeedbackGroup({ children }: { children: ReactNode }) {
  const [notices, setNotices] = useState<ReadNotice[]>([]);
  const register = useCallback((notice: ReadNotice) => {
    setNotices((items) => [...items, notice]);
    return () => setNotices((items) => items.filter((item) => item !== notice));
  }, []);
  const stale = notices.filter((notice) => notice.kind === 'stale');
  return (
    <ReadFeedbackContext.Provider value={register}>
      {notices.length > 0 && (
        <div className="container mx-auto px-4">
          {stale.length ? (
            <InlineFailure hasData onRetry={() => stale.forEach(({ retry }) => retry())} />
          ) : (
            <OfflineRead hasData={false} />
          )}
        </div>
      )}
      {children}
    </ReadFeedbackContext.Provider>
  );
}

function OfflineRead({ hasData }: { hasData: boolean }) {
  const t = useTranslations('common');
  return (
    <p
      role="status"
      data-offline-read={hasData ? 'cached' : 'missing'}
      className="py-2 text-sm text-muted-foreground"
    >
      {t(hasData ? 'queryOfflineCached' : 'queryOfflineMissing')}
    </p>
  );
}

function InlineFailure({ hasData, onRetry }: { hasData: boolean; onRetry: () => void }) {
  const t = useTranslations('common');
  return (
    <div role="alert" className="mb-4 flex flex-wrap items-center gap-2 text-sm">
      <span>{t(hasData ? 'queryRefreshFailed' : 'queryLoadFailed')}</span>
      <Button type="button" variant="outline" size="sm" onClick={onRetry}>
        {t('retry')}
      </Button>
    </div>
  );
}

/** Keep cached content visible; reserve the full error state for a cold failure. */
export function QueryFeedback({
  hasData,
  isError,
  isFetching,
  isPaused = false,
  inline = false,
  onRetry,
}: {
  hasData: boolean;
  isError: boolean;
  isFetching: boolean;
  isPaused?: boolean;
  inline?: boolean;
  onRetry: () => void;
}) {
  const t = useTranslations('common');
  const online = useOnlineStatus();
  const register = useContext(ReadFeedbackContext);
  const stale = online && hasData && isError && !isFetching && !isPaused;
  useLayoutEffect(() => {
    if (!register) return;
    if (!online && !hasData) return register({ kind: 'missing' });
    if (stale) return register({ kind: 'stale', retry: onRetry });
  }, [register, online, hasData, stale, onRetry]);
  if (!online) return register ? null : <OfflineRead hasData={hasData} />;
  if (!hasData && isError && !isFetching && !isPaused) {
    if (inline) return <InlineFailure hasData={false} onRetry={onRetry} />;
    return <ErrorState message={t('queryLoadFailed')} onRetry={onRetry} />;
  }
  if (isPaused) {
    return (
      <p role="status" className="py-2 text-sm text-muted-foreground">
        {t('queryPaused')}
      </p>
    );
  }
  // Cached pages stay in place. Slow trip reads share one thin header indicator.
  return stale && !register ? <InlineFailure hasData onRetry={onRetry} /> : null;
}
