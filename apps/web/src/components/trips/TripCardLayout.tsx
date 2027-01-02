'use client';

import type { ReactNode, ComponentProps } from 'react';
import { cn } from '@/lib/utils';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';

export function TripCardFrame({ className, ...props }: ComponentProps<typeof Card>) {
  return (
    <Card
      {...props}
      className={cn(
        'trip-card relative isolate flex h-full flex-col rounded-[14px] border-border bg-card shadow-sm transition-[background-color,box-shadow] duration-150 motion-reduce:transition-none',
        className
      )}
    />
  );
}

/** Shared real/loading slots: only the title reserves space for the independent menu. */
export function TripCardLayout({
  title,
  more,
  status,
  dates,
  members,
  destination,
  summary,
  open,
  shortcut,
}: {
  title: ReactNode;
  more: ReactNode;
  status: ReactNode;
  dates: ReactNode;
  members: ReactNode;
  destination: ReactNode;
  summary: ReactNode;
  open: ReactNode;
  shortcut?: ReactNode;
}) {
  return (
    <div className="pointer-events-none flex h-full min-w-0 flex-col gap-2 px-[min(1rem,16px)] pb-3 pt-2 [overflow-wrap:anywhere]">
      <div className="flex min-h-12 items-center gap-2">
        <div className="flex min-w-0 grow items-center gap-1">
          {title}
          <span className="shrink-0 text-muted-foreground">{open}</span>
        </div>
        <div className="pointer-events-auto relative z-10 shrink-0">{more}</div>
      </div>
      <div className="space-y-1 text-sm text-muted-foreground">
        <div className="trip-card-meta flex flex-wrap content-center items-baseline gap-x-2 gap-y-1">
          <div>{status}</div>
          {dates && <div>{dates}</div>}
          <div>{members}</div>
        </div>
        <div className="flex min-w-0 items-center gap-1.5">{destination}</div>
      </div>
      <div className="mt-auto flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 pt-1">
        <div className="trip-card-amounts min-w-0 flex-[1_1_18rem]">{summary}</div>
        {shortcut && (
          <div className="pointer-events-auto relative z-10 w-28 min-w-0 max-w-full grow [&:lang(ja)]:w-32 [&:lang(en)]:w-44 [&>*]:w-full">
            {shortcut}
          </div>
        )}
      </div>
    </div>
  );
}

/** Align amounts to the same edge before the shortcut. At large text sizes
 * a value can take its own line without pushing the label or action out. */
export function TripCardSummary({ share, balance }: { share: ReactNode; balance?: ReactNode }) {
  const row = 'flex min-w-0 items-center gap-x-2';
  return (
    <dl
      data-trip-summary
      className="grid min-w-0 gap-y-1 text-xl tabular-nums [&_dt]:min-w-0 [&_dt]:text-balance [&_dt]:leading-4 [&_dd]:ml-auto [&_dd]:min-w-0 [&_dd]:text-right [&_dd]:[overflow-wrap:anywhere]"
    >
      <div className={row}>{share}</div>
      {balance && <div className={row}>{balance}</div>}
    </dl>
  );
}

export function TripCardSkeleton({ archived = false }: { archived?: boolean }) {
  const line = (width: string, height = 'h-5') => (
    <Skeleton className={`${height} ${width} max-w-full animate-none`} />
  );
  return (
    <TripCardFrame aria-hidden="true" data-trip-card-skeleton>
      <TripCardLayout
        title={line('w-3/4', 'h-7')}
        more={<div className="flex h-12 w-12 items-center justify-center">{line('w-5')}</div>}
        status={line('w-12')}
        dates={line('w-32')}
        members={line('w-16')}
        destination={line('w-24')}
        summary={
          <TripCardSummary
            share={
              <>
                <dt>{line('w-14')}</dt>
                <dd>{line('w-24', 'h-7')}</dd>
              </>
            }
            balance={
              <>
                <dt>{line('w-10')}</dt>
                <dd>{line('w-16', 'h-6')}</dd>
              </>
            }
          />
        }
        open={line('w-4')}
        shortcut={!archived && line('w-24', 'h-12')}
      />
    </TripCardFrame>
  );
}
