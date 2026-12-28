'use client';

import { useContext, useId } from 'react';
import { MapPinned } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { MapWait } from './MapLoadingBoundary';

type MapStep = 'loadingData' | 'loadingTrips' | 'loadingLayer' | 'loadingCanvas';

/** Matches the canvas footprint both before data arrives and while Leaflet loads. */
export function MapCanvasSkeleton({ step = 'loadingCanvas' }: { step?: MapStep }) {
  const t = useTranslations('map');
  const online = useOnlineStatus();
  const { track, slow, reloading, reload } = useContext(MapWait);
  const canReload = slow && online && !reloading;
  const slowHint = useId();
  const stage = step === 'loadingData' ? 1 : step === 'loadingCanvas' ? 3 : 2;

  return (
    <div className="map-wait relative flex h-full overflow-auto rounded-2xl border bg-muted/40 p-[min(0.75rem,3vw)]">
      <div aria-hidden className="pointer-events-none absolute inset-0">
        <div className="absolute left-3 top-3 space-y-1">
          <Skeleton className="size-10 bg-muted-foreground/15" />
          <Skeleton className="size-10 bg-muted-foreground/15" />
        </div>
        <Skeleton className="absolute bottom-4 right-4 h-3 w-1/4 bg-muted-foreground/15" />
      </div>
      <div className="map-wait-panel relative m-auto w-full min-w-0 max-w-xs overflow-hidden rounded-xl border bg-card text-center shadow-sm">
        <div
          ref={track}
          role="status"
          aria-label={t(step)}
          data-immediate
          className="page-placeholder space-y-2 p-[min(1rem,4vw)] text-sm [overflow-wrap:anywhere]"
        >
          <div className="flex flex-wrap items-center justify-center gap-2 text-xs font-medium text-primary">
            <MapPinned className="size-5" aria-hidden />
            {t('loadingStep', { step: stage })}
          </div>
          <div aria-hidden className="mx-auto flex max-w-36 gap-1">
            {[1, 2, 3].map((n) => (
              <span
                key={n}
                className={`h-1 flex-1 rounded-full ${n <= stage ? 'bg-primary' : 'bg-muted'}`}
              />
            ))}
          </div>
          <p className="font-medium">{t(step)}</p>
          {canReload && (
            <p id={slowHint} className="text-muted-foreground">
              {t('slowLoading')}
            </p>
          )}
        </div>
        {canReload && (
          <Button
            type="button"
            variant="outline"
            aria-describedby={slowHint}
            className="mb-4 h-auto min-h-11 max-w-full whitespace-normal px-[min(1rem,3vw)]"
            onFocus={(event) => {
              // At large text sizes both the canvas and the page can scroll.
              if (event.currentTarget.matches(':focus-visible')) {
                event.currentTarget.scrollIntoView({ block: 'center', behavior: 'instant' });
              }
            }}
            onClick={reload}
          >
            {t('reloadMap')}
          </Button>
        )}
      </div>
    </div>
  );
}

export function MapSkeleton({
  step = 'loadingData',
}: {
  step?: Exclude<MapStep, 'loadingCanvas'>;
}) {
  const content = (
    <div className="grid min-h-0 flex-1 gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="min-h-[clamp(310px,49svh,540px)] lg:h-full lg:min-h-0">
        <MapCanvasSkeleton step={step} />
      </div>
      <div aria-hidden className="space-y-4 rounded-xl border p-4">
        <Skeleton className="h-5 w-2/3" />
        {[1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-11 w-full" />
        ))}
      </div>
    </div>
  );
  if (step === 'loadingLayer') return content;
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
