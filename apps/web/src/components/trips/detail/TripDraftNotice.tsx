'use client';

import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, ChevronRight, FileClock } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { getTripDrafts, type TripDraftLink } from '@/actions/tripDrafts.actions';
import { usePrivateScope } from '@/components/providers/QueryProvider';
import { tripKeys } from '@/hooks/queries/keys';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import { Link } from '@/i18n/navigation';
import { unwrapActionResult } from '@/lib/actionQuery';
import { intlLocale } from '@/lib/relativeTime';

export function TripDraftNotice({ tripId, routeId }: { tripId: string; routeId: string }) {
  const client = useQueryClient();
  const online = useOnlineStatus();
  const scope = usePrivateScope();
  const query = useQuery({
    queryKey: ['trip-ai-drafts', scope, tripId],
    queryFn: async () => unwrapActionResult(await getTripDrafts(tripId)),
    enabled: online && !!scope,
    retry: false,
    gcTime: 0,
    refetchOnMount: 'always',
    refetchOnWindowFocus: 'always',
    refetchOnReconnect: 'always',
    refetchInterval: ({ state }) => (state.data == null ? false : 60_000),
  });
  if (!online || !scope || query.isError || !query.isFetchedAfterMount || !query.data?.length)
    return null;
  function refreshOnReturn() {
    // Reviews are server forms. Mark both the short link and the canonical trip
    // stale without refetching the old data as we leave for review.
    for (const id of new Set([routeId, tripId])) {
      void client.invalidateQueries({ queryKey: tripKeys.all(id), refetchType: 'none' });
    }
    void client.invalidateQueries({ queryKey: tripKeys.list, refetchType: 'none' });
  }
  return (
    <DraftLinks
      key={scope + tripId}
      drafts={query.data}
      checkedAt={query.dataUpdatedAt}
      onReview={refreshOnReturn}
    />
  );
}

function DraftLinks({
  drafts,
  checkedAt,
  onReview,
}: {
  drafts: TripDraftLink[];
  checkedAt: number;
  onReview: () => void;
}) {
  const t = useTranslations('assistants');
  const locale = useLocale();
  const [expiredThrough, setExpiredThrough] = useState(0);
  const now = Math.max(checkedAt, expiredThrough);
  const pending = drafts.filter((d) => Date.parse(d.expiresAt) > now);
  const deadline = pending[0]?.expiresAt;
  useEffect(() => {
    if (!deadline) return;
    const expiresAt = Date.parse(deadline);
    const timer = window.setTimeout(
      () => setExpiredThrough(Math.max(expiresAt, Date.now())),
      expiresAt - now
    );
    return () => window.clearTimeout(timer);
  }, [deadline, now]);

  if (!pending.length) return null;
  const time = new Intl.DateTimeFormat(intlLocale(locale), {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const renderLink = (draft: TripDraftLink) => (
    <Link
      key={draft.href}
      href={draft.href + '?from=trip'}
      prefetch={false}
      onNavigate={onReview}
      className="flex min-h-12 min-w-0 items-center justify-between gap-1 rounded-lg bg-background/85 px-2.5 py-1.5 text-sm hover:bg-background hover:underline focus-visible:outline-2 focus-visible:outline-primary"
    >
      <span className="min-w-0 wrap-anywhere">
        <span className="block font-medium text-primary">{t(draft.label)}</span>
        <time dateTime={draft.expiresAt} className="block text-xs text-muted-foreground">
          {t('draftExpiry', { date: time.format(new Date(draft.expiresAt)) })}
        </time>
      </span>
      <ChevronRight className="size-4 shrink-0 text-primary" aria-hidden />
    </Link>
  );
  return (
    <section
      aria-labelledby="trip-drafts-heading"
      className="mb-3 rounded-xl border border-primary/20 bg-primary/5 p-2"
    >
      <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-4">
        <h2
          id="trip-drafts-heading"
          aria-live="polite"
          className="flex shrink-0 items-center gap-2 px-1 py-1 text-sm font-semibold"
        >
          <FileClock className="size-4 text-primary" aria-hidden />
          {t('pendingAiDrafts', { count: pending.length })}
        </h2>
        <div className="grid min-w-0 flex-1 grid-cols-[repeat(auto-fit,minmax(min(100%,9rem),1fr))] gap-1.5">
          {pending.slice(0, 2).map(renderLink)}
        </div>
      </div>
      {pending.length > 2 && (
        <details className="group mt-1">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-center gap-1 text-sm font-medium text-primary [&::-webkit-details-marker]:hidden">
            {t('otherDrafts', { count: pending.length - 2 })}
            <ChevronDown className="size-4 group-open:rotate-180" aria-hidden />
          </summary>
          <div className="grid gap-1.5 sm:grid-cols-2">{pending.slice(2).map(renderLink)}</div>
        </details>
      )}
    </section>
  );
}
