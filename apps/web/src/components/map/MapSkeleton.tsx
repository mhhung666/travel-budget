import { useTranslations } from 'next-intl';
import { Skeleton } from '@/components/ui/skeleton';

/** Matches the canvas footprint both before data arrives and while Leaflet loads. */
export function MapCanvasSkeleton() {
  const common = useTranslations('common');
  return (
    <div
      role="status"
      aria-label={common('loading')}
      className="page-placeholder relative h-full overflow-hidden rounded-2xl border bg-muted/40"
    >
      <div aria-hidden className="absolute inset-0">
        <div className="absolute right-3 top-3 space-y-1">
          <Skeleton className="size-10 bg-muted-foreground/15" />
          <Skeleton className="size-10 bg-muted-foreground/15" />
        </div>
        <Skeleton className="absolute left-4 top-4 h-9 w-1/3 bg-muted-foreground/15" />
        <Skeleton className="absolute bottom-4 left-4 h-3 w-2/5 bg-muted-foreground/15" />
      </div>
    </div>
  );
}

export function MapSkeleton({ showToolbar = true }: { showToolbar?: boolean }) {
  const content = (
    <div className="grid min-h-0 flex-1 gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="h-[clamp(310px,49svh,540px)] lg:h-full">
        <MapCanvasSkeleton />
      </div>
      <div aria-hidden className="page-placeholder space-y-4 rounded-xl border p-4">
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
      <div aria-hidden className="page-placeholder mb-3 flex gap-3">
        <Skeleton className="h-11 flex-1" />
        <Skeleton className="h-11 w-24" />
      </div>
      {content}
    </div>
  );
}
