import type { ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { ROUTES } from '@/constants/routes';
import type { TripSpaceActions } from '@/components/trips/space/TripSpaceContext';
import { expenseColumn } from '@/components/trips/space/expenseLayout';
import { TripCardSkeleton } from '@/components/trips/TripCardLayout';
import { Skeleton } from '@/components/ui/skeleton';
import { Card, CardContent, CardHeader } from '@/components/ui/card';

/**
 * Loading skeletons (IMPROVEMENTS.md #11).
 *
 * These replace the single full-screen spinners with layout-shaped placeholders
 * so the page structure is visible while data loads, reducing layout shift and
 * improving perceived performance. The App Shell (navbar/tab bar) is rendered by
 * the (app) layout and never unmounts, so each skeleton is content-area only,
 * mirroring that page's real layout.
 */

function PageSkeleton({
  className,
  label,
  immediate,
  children,
}: {
  className: string;
  label?: string;
  immediate?: boolean;
  children: ReactNode;
}) {
  const t = useTranslations('common');
  return (
    <div
      className={'page-placeholder ' + className}
      data-immediate={immediate || undefined}
      role="status"
      aria-label={label ?? t('loading')}
    >
      <div aria-hidden="true">{children}</div>
    </div>
  );
}

export function RouteSkeleton() {
  return (
    <PageSkeleton className="container mx-auto max-w-3xl space-y-4 px-4 py-5">
      <Skeleton className="mb-4 h-5 w-1/3" />
      <Skeleton className="h-12 w-full" />
    </PageSkeleton>
  );
}

/** Reserve the translated line breaks without rendering or announcing a
 * result while the query is pending. Only static catalog strings go here. */
function CopySkeleton({ label }: { label: string }) {
  return (
    <span
      data-copy={label}
      className="box-decoration-clone rounded bg-muted before:invisible before:content-[attr(data-copy)]"
    />
  );
}

/** Match the compact row and the extra amount line on narrow screens. */
function ExpenseRowSkeleton() {
  return (
    <li className="grid grid-cols-[2.25rem_minmax(0,1fr)] gap-x-2 gap-y-1 rounded-lg border px-3 py-2.5 sm:grid-cols-[2.25rem_minmax(0,1fr)_auto] sm:items-center">
      <Skeleton className="size-9 rounded-full" />
      <div className="space-y-1.5 py-0.5">
        <Skeleton className="h-5 w-2/3" />
        <Skeleton className="h-3 w-1/3" />
      </div>
      <Skeleton className="expense-row-amount col-start-2 h-6 w-20 max-w-full sm:col-start-3" />
    </li>
  );
}

export function TripsPageSkeleton({
  archived = false,
  count,
  hasArchived = archived,
}: {
  archived?: boolean;
  count?: number;
  hasArchived?: boolean;
}) {
  const t = useTranslations('trips');
  // Start compactly until this account has a known list size.
  const cards = Math.min(count ?? 2, 6);
  return (
    <PageSkeleton
      immediate
      className="container mx-auto max-w-6xl px-4 pb-6 pt-3 md:pt-5"
      label={t('card.loading')}
    >
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <h1 className="sr-only md:not-sr-only md:min-w-0 md:grow md:text-2xl md:font-bold [overflow-wrap:anywhere]">
          {t('title')}
        </h1>
        {(cards > 0 || hasArchived) && (
          <>
            <Skeleton className="h-5 w-24 max-w-full animate-none md:hidden" />
            <div className="ml-auto flex min-w-0 flex-wrap justify-end gap-2">
              <Skeleton className="h-12 w-24 max-w-full animate-none" />
              <Skeleton className="h-12 w-24 max-w-full animate-none" />
            </div>
          </>
        )}
      </div>
      {hasArchived && (
        <div className="mb-3 flex min-h-12 gap-2 border-b border-border">
          <Skeleton className="h-12 w-28 max-w-full animate-none" />
          <Skeleton className="h-12 w-28 max-w-full animate-none" />
        </div>
      )}
      {cards === 0 ? (
        <div className="space-y-2 rounded-lg border-2 border-dashed px-3 py-12">
          <Skeleton className="mx-auto size-12 max-w-full animate-none rounded-full" />
          <Skeleton className="mx-auto h-6 w-40 max-w-full animate-none" />
          <Skeleton className="mx-auto h-5 w-60 max-w-full animate-none" />
        </div>
      ) : (
        <>
          <div className="trip-list-controls mb-4">
            <div className="trip-search flex gap-2">
              <Skeleton className="min-h-12 min-w-0 flex-1 animate-none rounded-xl" />
              <Skeleton className="h-12 w-28 max-w-[50%] animate-none rounded-xl" />
            </div>
          </div>
          <Skeleton className="mb-4 h-7 w-28 max-w-full animate-none" />
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {Array.from({ length: cards }, (_, i) => (
              <TripCardSkeleton key={i} archived={archived} />
            ))}
          </div>
        </>
      )}
    </PageSkeleton>
  );
}

export function TripDetailSkeleton({ expenseCount }: { expenseCount?: number }) {
  // Direct visits and public links have no reliable count. Keep the preview small.
  const rows = expenseCount !== undefined && expenseCount >= 0 ? Math.min(5, expenseCount) : 1;
  return (
    <PageSkeleton immediate className={`${expenseColumn} py-4`}>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Skeleton className="h-11 min-w-0 flex-[1_1_10rem]" />
        <div className="ml-auto flex flex-wrap gap-2">
          <Skeleton className="size-11 sm:w-28" />
          <Skeleton className="size-11 sm:w-20" />
          {expenseCount !== undefined && expenseCount > 0 && (
            <Skeleton className="hidden h-11 w-28 md:block" />
          )}
        </div>
      </div>
      {rows === 0 ? (
        <>
          <Skeleton className="mb-4 h-5 w-48 max-w-full" />
          <div className="rounded-lg border-2 border-dashed px-3 py-5 sm:py-8">
            <Skeleton className="mx-auto mb-2 size-9 rounded-full sm:mb-3 sm:size-12" />
            <Skeleton className="mx-auto h-6 w-40 max-w-full sm:h-7" />
            <Skeleton className="mx-auto mt-1 h-5 w-60 max-w-full" />
            <Skeleton className="mx-auto mt-3 h-11 w-32 max-w-full" />
          </div>
        </>
      ) : (
        <>
          <div className="mb-4 p-1">
            <Skeleton className="h-11 w-16 max-w-full rounded-full" />
          </div>
          <div className="mb-2 flex flex-wrap gap-x-2">
            <Skeleton className="h-5 w-28 max-w-full" />
            <Skeleton className="h-5 w-16 max-w-full" />
          </div>
          <ul className="space-y-2">
            {Array.from({ length: rows }, (_, index) => (
              <ExpenseRowSkeleton key={index} />
            ))}
          </ul>
        </>
      )}
    </PageSkeleton>
  );
}

type StatsLayout = TripSpaceActions['statsLayout'];

function StatsRowsSkeleton({ rows, daily = false }: { rows: number; daily?: boolean }) {
  return (
    <Card>
      <CardHeader className="pb-3">
        <Skeleton className="h-7 w-28 max-w-full" />
        {daily && <Skeleton className="h-4 w-60 max-w-full" />}
      </CardHeader>
      <CardContent>
        <ul className="space-y-3">
          {Array.from({ length: rows }, (_, i) => (
            <li key={i} className="space-y-1">
              <Skeleton className="h-5 w-2/5" />
              <Skeleton className="h-2 w-full" />
              <Skeleton className="h-4 w-12 max-w-full" />
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

function PaymentChartSkeleton() {
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-4 p-4 sm:p-5">
        <Skeleton className="h-10 min-w-0 flex-[1_1_13rem]" />
        <div className="flex min-w-0 flex-[1_1_24rem] flex-wrap gap-2">
          <Skeleton className="h-[3.25rem] min-w-0 flex-[1_1_10rem]" />
          <Skeleton className="h-[3.25rem] min-w-0 flex-[1.5_1_15rem]" />
        </div>
      </div>
      <CardContent className="space-y-5 px-2 pb-5 sm:px-5">
        <Skeleton className="h-[320px] w-full" />
        <Skeleton className="h-16 w-28 max-w-full" />
      </CardContent>
    </Card>
  );
}

export function TripStatsSkeleton({ layout }: { layout?: StatsLayout }) {
  const t = useTranslations('stats');
  const className = 'container mx-auto max-w-6xl px-4 py-4 sm:px-6';
  if (layout?.kind !== 'soloMultiple') {
    const memberRows = layout && 'memberRows' in layout ? layout.memberRows : 0;
    const dayRows = layout?.dayRows ?? 0;
    const hasDays = layout?.kind !== 'empty' || layout.hasDates;
    const showMetrics = layout?.kind === 'single' ? layout.multiDay : memberRows > 0;
    return (
      <PageSkeleton immediate className={className}>
        <div className={showMetrics ? 'mb-6 grid grid-cols-1 gap-4 md:grid-cols-12' : 'mb-4'}>
          <div className="rounded-2xl border p-5 sm:p-6 md:col-span-5">
            <Skeleton className="mb-1 h-5 w-24 max-w-full" />
            <Skeleton className="h-11 w-44 max-w-full sm:h-10" />
            {!showMetrics && hasDays && <Skeleton className="mt-2 h-5 w-20 max-w-full" />}
          </div>
          {showMetrics && (
            <div className="flex flex-wrap gap-3 md:col-span-7">
              {Array.from({ length: memberRows && hasDays ? 3 : 2 }, (_, i) => (
                <Card key={i} className="min-w-0 flex-[1_1_6.5rem] last:flex-[1.4_1_10rem]">
                  <CardContent className="space-y-1 px-3 py-4">
                    <Skeleton className="h-4 w-1/2" />
                    {layout?.kind === 'single' && i === 1 ? (
                      <div className="flex flex-wrap gap-x-1">
                        <Skeleton className="h-8 w-6 max-w-full" />
                        <Skeleton className="h-8 w-20 max-w-full" />
                      </div>
                    ) : (
                      <Skeleton className="h-8 w-2/3" />
                    )}
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </div>
        {(memberRows > 0 || dayRows > 0) && (
          <div
            className={
              memberRows && dayRows ? 'mb-6 grid grid-cols-1 gap-6 lg:grid-cols-2' : 'mb-6'
            }
          >
            {memberRows > 0 && <StatsRowsSkeleton rows={memberRows} />}
            {dayRows > 0 && <StatsRowsSkeleton rows={dayRows} daily />}
          </div>
        )}
        {!layout ? (
          <div className="space-y-1 rounded-xl border px-4 py-6 leading-6">
            {/* Inline segments form one bar per wrapped line. Reserve less space for
                Chinese without rendering any result text before the first read. */}
            <div>
              <span className="box-decoration-clone rounded bg-muted">
                <span className="inline-block w-20 max-w-full" />
                <span className="inline-block w-16 max-w-full" />
              </span>
            </div>
            <div>
              <span className="box-decoration-clone rounded bg-muted">
                {[0, 1, 2, 3, 4, 5].map((part) => (
                  <span key={part} className="inline-block w-12 max-w-full [&:lang(zh)]:w-8" />
                ))}
              </span>
            </div>
          </div>
        ) : layout.kind === 'empty' ? (
          <div className="space-y-1 rounded-xl border border-dashed px-4 py-6 text-center [overflow-wrap:anywhere]">
            <div className="font-semibold">
              <CopySkeleton label={t('emptyTripTitle')} />
            </div>
            <div className="text-sm">
              <CopySkeleton label={t('emptyTripDescription')} />
            </div>
          </div>
        ) : (
          <div
            className={
              layout.kind === 'group' ? 'grid grid-cols-1 gap-6 lg:grid-cols-2' : 'space-y-4'
            }
          >
            {layout.kind === 'group' ? (
              <PaymentChartSkeleton />
            ) : (
              <div className="flex flex-wrap gap-x-2 rounded-xl border px-4 py-3">
                <Skeleton className="h-5 w-24 max-w-full" />
                <Skeleton className="h-5 w-20 max-w-full" />
              </div>
            )}
            <div className="space-y-4">
              <div className="flex items-center gap-3">
                <Skeleton className="size-9" />
                <Skeleton className="h-6 w-1/4" />
              </div>
              <div className="flex flex-wrap justify-between gap-2 rounded-xl border p-4">
                <Skeleton className="h-7 w-20 max-w-full" />
                <Skeleton className="h-7 w-24 max-w-full" />
              </div>
            </div>
          </div>
        )}
      </PageSkeleton>
    );
  }
  return (
    <PageSkeleton immediate className={className}>
      <div className="grid gap-4 md:grid-cols-12">
        <div className="space-y-3 rounded-2xl border p-5 md:col-span-5">
          <Skeleton className="h-4 w-1/3" />
          <Skeleton className="h-9 w-2/3" />
        </div>
        <div className="grid grid-cols-2 gap-3 md:col-span-7">
          {[1, 2].map((i) => (
            <div key={i} className="space-y-2 rounded-xl border p-4">
              <Skeleton className="h-4 w-1/2" />
              <Skeleton className="h-6 w-1/3" />
            </div>
          ))}
        </div>
      </div>
      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        {[1, 2].map((i) => (
          <div key={i} className="space-y-5 rounded-xl border p-5">
            <Skeleton className="h-6 w-2/5" />
            {['w-4/5', 'w-1/2'].map((width) => (
              <div key={width} className="space-y-2">
                <Skeleton className="h-4 w-1/3" />
                <Skeleton className={'h-2 rounded-full ' + width} />
              </div>
            ))}
          </div>
        ))}
      </div>
    </PageSkeleton>
  );
}

export function AlbumSkeleton() {
  const t = useTranslations('album');
  const button =
    'flex min-h-11 w-fit max-w-full items-center gap-2 font-medium [overflow-wrap:anywhere] before:size-4 before:shrink-0 after:invisible after:content-[attr(data-copy)]';
  // Photo queries stay in memory only. A cold read has no trustworthy count,
  // so reserve the toolbars and a single neutral panel instead of thumbnails.
  return (
    <PageSkeleton immediate className="container mx-auto max-w-5xl px-4 py-4 sm:px-6">
      <Skeleton
        data-copy={t('share.button')}
        className={button + ' mb-4 ml-auto px-[min(0.75rem,4vw)] text-xs'}
      />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Skeleton data-copy={t('upload')} className={button + ' px-4 py-2 text-sm'} />
        <div className="min-w-0 text-sm [overflow-wrap:anywhere]">
          <CopySkeleton label={t('uploadRemaining', { count: '…' })} />
        </div>
      </div>
      <div className="rounded-lg border-2 border-dashed px-3 py-5 text-center [overflow-wrap:anywhere] sm:px-6 sm:py-8">
        <Skeleton className="mx-auto mb-2 size-9 max-w-full rounded-full sm:mb-3 sm:size-12" />
        <div className="font-semibold sm:text-lg">
          <CopySkeleton label={t('emptyState')} />
        </div>
        <div className="mt-1 text-sm">
          <CopySkeleton label={t('emptyStateHint')} />
        </div>
      </div>
    </PageSkeleton>
  );
}

export function ChecklistsSkeleton() {
  return (
    <PageSkeleton immediate className="container mx-auto max-w-3xl px-4 py-4 sm:px-6">
      <Skeleton className="mb-4 ml-auto h-11 w-1/3" />
      <div className="space-y-3 rounded-xl border p-4">
        <Skeleton className="h-5 w-1/2" />
        <Skeleton className="h-3 w-full" />
        <Skeleton className="h-8 w-2/3" />
        <Skeleton className="h-8 w-3/4" />
      </div>
    </PageSkeleton>
  );
}

/** The notes composer and two compact notes, with no itinerary card chrome. */
export function NotesSkeleton() {
  return (
    <PageSkeleton immediate className="container mx-auto max-w-3xl px-4 py-4 sm:px-6">
      <div className="mb-4 space-y-4 rounded-lg border p-3">
        <Skeleton className="h-4 w-2/5" />
        <div className="flex justify-between">
          <Skeleton className="size-8" />
          <Skeleton className="size-8 rounded-full" />
        </div>
      </div>
      <div className="space-y-3">
        {['w-2/3', 'w-1/2'].map((width) => (
          <div key={width} className="space-y-2 rounded-lg border p-3">
            <Skeleton className={'h-4 ' + width} />
            <Skeleton className="h-3 w-1/3" />
          </div>
        ))}
      </div>
    </PageSkeleton>
  );
}

export function SettlementSkeleton() {
  return (
    <PageSkeleton immediate className="container mx-auto max-w-6xl px-4 py-4 sm:px-6">
      <Skeleton className="mb-4 ml-auto h-11 w-20 max-w-full" />
      <Card className="mb-6">
        <CardContent className="flex flex-col gap-4 px-[min(1.5rem,5vw)] pt-6 sm:flex-row sm:items-end sm:justify-between">
          <div className="flex min-w-0 flex-col items-center gap-2 sm:items-start">
            <Skeleton className="h-6 w-20 max-w-full" />
            <Skeleton className="h-10 w-32 max-w-full" />
            <Skeleton className="h-5 w-48 max-w-full" />
          </div>
          <div className="flex min-w-0 flex-col items-center gap-1 sm:items-end">
            <Skeleton className="h-4 w-16 max-w-full" />
            <Skeleton className="h-7 w-24 max-w-full" />
          </div>
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {Array.from({ length: 2 }).map((_, i) => (
          <Card key={i} className="min-w-0">
            <CardHeader className="p-4">
              <Skeleton className="h-6 w-32 max-w-full" />
            </CardHeader>
            <CardContent className="space-y-5 px-4">
              {Array.from({ length: 2 }).map((_, j) => (
                <div
                  key={j}
                  className="grid grid-cols-[auto_minmax(0,1fr)_minmax(0,0.6fr)] items-center gap-2"
                >
                  <Skeleton className="size-9 rounded-full" />
                  <Skeleton className="h-4 w-24 max-w-full" />
                  <Skeleton className="ml-auto h-6 w-16 max-w-full" />
                  <Skeleton className="col-span-full h-4 w-full" />
                  <Skeleton className="col-span-full h-11 w-full" />
                </div>
              ))}
            </CardContent>
          </Card>
        ))}
      </div>
    </PageSkeleton>
  );
}

export function ItinerarySkeleton() {
  return (
    <PageSkeleton immediate className="container mx-auto max-w-4xl py-4 px-4 sm:px-6">
      <div className="mb-3 space-y-2 rounded-xl border bg-card px-[min(1rem,4vw)] py-3">
        <div className="flex h-9 items-center justify-between gap-2">
          <Skeleton className="h-4 w-1/2" />
          <Skeleton className="h-6 w-1/4" />
        </div>
        <div className="grid grid-cols-2 gap-x-4 gap-y-2 border-t pt-3 sm:grid-cols-4">
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="space-y-1.5">
              <Skeleton className="h-3 w-3/5" />
              <Skeleton className="h-5 w-4/5" />
            </div>
          ))}
          <Skeleton className="col-span-full h-1.5 rounded-full" />
        </div>
      </div>

      <Skeleton className="mb-2 ml-auto h-11 w-20 max-w-full" />
      <div className="mb-3 flex gap-2 border-b py-2">
        {Array.from({ length: 3 }, (_, i) => (
          <Skeleton key={i} className="h-11 w-28 rounded-full" />
        ))}
      </div>
      <div className="space-y-3 rounded-xl border bg-card p-4">
        <Skeleton className="h-6 w-2/5" />
        {Array.from({ length: 2 }, (_, i) => (
          <div key={i} className="flex gap-3">
            <Skeleton className="h-4 w-1/5" />
            <div className="flex-1 space-y-2 border-l pl-3">
              <Skeleton className="h-5 w-3/5" />
              <Skeleton className="h-4 w-4/5" />
            </div>
          </div>
        ))}
      </div>
    </PageSkeleton>
  );
}

// Keep the first click, route fallback and data-read placeholders in sync.
export function tripTabSkeleton(
  id: string,
  path: string,
  layout?: Pick<TripSpaceActions, 'statsLayout' | 'expenseCount'>
) {
  switch (path) {
    case ROUTES.TRIP_DETAIL(id):
      return <ItinerarySkeleton />;
    case ROUTES.TRIP_CHECKLISTS(id):
      return <ChecklistsSkeleton />;
    case ROUTES.TRIP_EXPENSES(id):
      return <TripDetailSkeleton expenseCount={layout?.expenseCount} />;
    case ROUTES.TRIP_STATS(id):
      return <TripStatsSkeleton layout={layout?.statsLayout} />;
    case ROUTES.TRIP_ALBUM(id):
      return <AlbumSkeleton />;
    case ROUTES.TRIP_SETTLEMENT(id):
      return <SettlementSkeleton />;
    case ROUTES.TRIP_NOTES(id):
      return <NotesSkeleton />;
    default:
      return null;
  }
}

export function TripSettingsSkeleton() {
  return (
    <PageSkeleton className="container mx-auto max-w-3xl py-4 px-4 sm:px-6">
      <Skeleton className="h-6 w-24 max-w-full mb-6" />
      <div className="space-y-6">
        {Array.from({ length: 3 }).map((_, i) => (
          <Card key={i}>
            <CardHeader className="space-y-2">
              <Skeleton className="h-6 w-40 max-w-full" />
              <Skeleton className="h-4 w-64 max-w-full" />
            </CardHeader>
            <CardContent className="space-y-3">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-32 max-w-full" />
            </CardContent>
          </Card>
        ))}
      </div>
    </PageSkeleton>
  );
}

export function SettingsMenuSkeleton() {
  const t = useTranslations('settings');
  return (
    <PageSkeleton immediate className="container mx-auto max-w-2xl px-[16px] py-6 pb-8">
      <h1 className="text-2xl font-bold">{t('title')}</h1>
      {(['accountSecurity', 'preferences', 'more'] as const).map((group) => (
        <div key={group} className="mt-5">
          <h2 className="mb-2 px-1 text-sm font-semibold text-muted-foreground">{t(group)}</h2>
          <Card className="divide-y p-[8px]">
            {group === 'accountSecurity' && (
              <div className="flex items-center gap-[12px] p-[12px]">
                <Skeleton className="size-[48px] shrink-0 rounded-full" />
                <div className="min-w-0 flex-1 space-y-2">
                  <Skeleton className="h-5 w-32 max-w-full" />
                  <Skeleton className="h-4 w-24 max-w-full" />
                </div>
              </div>
            )}
            {group === 'preferences' && <Skeleton className="my-2 h-12" />}
            {Array.from(
              { length: group === 'more' ? 4 : group === 'accountSecurity' ? 3 : 2 },
              (_, i) => (
                <div key={i} className="flex h-12 items-center gap-[12px] px-[12px]">
                  <Skeleton className="size-[16px] shrink-0" />
                  <Skeleton className={i % 2 ? 'h-4 w-1/4' : 'h-4 w-1/3'} />
                  <Skeleton className="ml-auto size-[16px] shrink-0" />
                </div>
              )
            )}
          </Card>
        </div>
      ))}
      <Skeleton className="mt-6 h-12" />
    </PageSkeleton>
  );
}

export function AccountSettingsSkeleton() {
  return (
    <PageSkeleton className="py-6 container mx-auto px-4 max-w-2xl">
      <Skeleton className="h-9 w-28 max-w-full mb-6" />
      <div className="space-y-6">
        {Array.from({ length: 2 }).map((_, i) => (
          <Card key={i}>
            <CardHeader className="space-y-2">
              <Skeleton className="h-6 w-40 max-w-full" />
              <Skeleton className="h-4 w-56 max-w-full" />
            </CardHeader>
            <CardContent className="space-y-4">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-32 max-w-full" />
            </CardContent>
          </Card>
        ))}
      </div>
    </PageSkeleton>
  );
}

/** Keep the period controls in place once the user and URL filters are ready. */
export function StatsDashboardSkeleton({ resultsOnly = false }: { resultsOnly?: boolean }) {
  const t = useTranslations('stats');
  return (
    <PageSkeleton
      immediate
      className={resultsOnly ? 'w-full' : 'container mx-auto max-w-7xl px-4 py-6 pb-12'}
    >
      {!resultsOnly && (
        <>
          <h1 className="mb-1 hidden text-2xl font-bold tracking-tight md:block">{t('title')}</h1>
          <Skeleton className="mb-3 h-5 w-72 max-w-full" />
          <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2">
            <div className="flex w-64 max-w-full gap-1">
              {Array.from({ length: 4 }, (_, i) => (
                <Skeleton key={i} className="h-11 flex-1 rounded-lg" />
              ))}
            </div>
            <Skeleton className="h-11 w-72 max-w-full rounded-lg" />
          </div>
        </>
      )}

      <div className="mb-3 grid overflow-hidden rounded-2xl border bg-card lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <div className="space-y-3 bg-primary/5 p-5 sm:p-7">
          <Skeleton className="h-5 w-1/3" />
          <Skeleton className="h-9 w-3/5" />
          <Skeleton className="h-4 w-2/5" />
        </div>
        <div className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,7rem),1fr))] gap-5 p-5 sm:grid-cols-2 sm:p-7">
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="space-y-1">
              <Skeleton className="h-5 w-3/4" />
              <Skeleton className="h-7 w-1/2" />
            </div>
          ))}
        </div>
      </div>
      <Skeleton className="mb-6 h-11 w-28 max-w-full" />
      <Skeleton className="mb-3 h-5 w-1/3" />
      <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: 3 }, (_, i) => (
          <Skeleton key={i} className="h-28 rounded-xl" />
        ))}
      </div>
    </PageSkeleton>
  );
}
