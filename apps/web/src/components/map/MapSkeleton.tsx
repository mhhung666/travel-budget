'use client';

import { useEffect, useState } from 'react';
import { MapPinned } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';

type MapStep = 'loadingData' | 'loadingLayer' | 'loadingCanvas';

/** Matches the canvas footprint both before data arrives and while Leaflet loads. */
export function MapCanvasSkeleton({ step = 'loadingCanvas' }: { step?: MapStep }) {
  const t = useTranslations('map');
  const online = useOnlineStatus();
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setSlow(true), 10_000);
    return () => window.clearTimeout(timer);
  }, []);

  return (
    <div className="relative flex h-full overflow-auto rounded-2xl border bg-muted/40 p-[min(0.75rem,3vw)]">
      <div aria-hidden className="pointer-events-none absolute inset-0">
        <div className="absolute left-3 top-3 space-y-1">
          <Skeleton className="size-10 bg-muted-foreground/15" />
          <Skeleton className="size-10 bg-muted-foreground/15" />
        </div>
        <Skeleton className="absolute bottom-4 right-4 h-3 w-1/4 bg-muted-foreground/15" />
      </div>
      <div className="relative m-auto min-w-0 max-w-xs overflow-hidden rounded-xl border bg-card text-center shadow-sm">
        <div
          role="status"
          aria-label={t(step)}
          data-immediate
          className="page-placeholder space-y-2 p-[min(1rem,4vw)] text-sm [overflow-wrap:anywhere]"
        >
          <MapPinned className="mx-auto size-6 text-primary" aria-hidden />
          <p className="font-medium">{t(step)}</p>
          {slow && online && <p className="text-muted-foreground">{t('slowLoading')}</p>}
        </div>
        {slow && online && (
          <Button
            type="button"
            variant="outline"
            className="mb-4 h-auto min-h-11 max-w-full whitespace-normal px-[min(1rem,3vw)]"
            onFocus={(event) => {
              // At large text sizes both the canvas and the page can scroll.
              if (event.currentTarget.matches(':focus-visible')) {
                event.currentTarget.scrollIntoView({ block: 'center', behavior: 'instant' });
              }
            }}
            onClick={() => window.location.reload()}
          >
            {t('reloadMap')}
          </Button>
        )}
      </div>
    </div>
  );
}

export function MapSkeleton({ showToolbar = true }: { showToolbar?: boolean }) {
  const content = (
    <div className="grid min-h-0 flex-1 gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="h-[clamp(310px,49svh,540px)] lg:h-full">
        <MapCanvasSkeleton step={showToolbar ? 'loadingData' : 'loadingLayer'} />
      </div>
      <div aria-hidden className="space-y-4 rounded-xl border p-4">
        <Skeleton className="h-5 w-2/3" />
        {[1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-11 w-full" />
        ))}
      </div>
    </div>
  );
  if (!showToolbar) return content;
  return (
    <div className="container mx-auto px-3 pt-2 pb-8 sm:px-5 sm:pt-4 lg:flex lg:h-[calc(100dvh-6rem)] lg:min-h-[480px] lg:flex-col lg:pb-4">
      <div aria-hidden className="mb-3 flex gap-3">
        <Skeleton className="h-11 flex-1" />
        <Skeleton className="h-11 w-24" />
      </div>
      {content}
    </div>
  );
}
