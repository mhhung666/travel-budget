'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useTransition } from 'react';
import { useTranslations } from 'next-intl';
import { ChevronRight, FileClock, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { AssistantTime } from './AssistantTime';

export type ReviewLink = {
  grantId: string;
  trip?: string;
  href: string;
  label: string;
  createdAt: string;
  expiresAt: string;
};

export function AssistantReviewInbox({
  drafts,
  connections,
}: {
  drafts: ReviewLink[] | null;
  connections: { id: string; name: string }[];
}) {
  const t = useTranslations('assistants');
  const router = useRouter();
  const [refreshing, startTransition] = useTransition();
  const expiry = drafts?.[0]?.expiresAt;
  // Refresh the server-rendered links and permission impact counts together.
  useEffect(() => {
    if (!expiry) return;
    const timer = window.setTimeout(
      () => router.refresh(),
      Math.max(0, Date.parse(expiry) - Date.now())
    );
    return () => window.clearTimeout(timer);
  }, [expiry, router]);

  function link(draft: ReviewLink) {
    const connection =
      connections.length > 1 && connections.find((c) => c.id === draft.grantId)?.name;
    return (
      <Link
        key={draft.href}
        href={draft.href}
        prefetch={false}
        className="flex min-h-11 items-center gap-2 rounded-lg bg-background px-3 py-2 text-sm hover:underline focus-visible:outline-2 focus-visible:outline-primary"
      >
        <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
          <p className="font-semibold text-primary">{t(draft.label)}</p>
          {draft.trip && <p className="mt-0.5 font-medium">{draft.trip}</p>}
          {connection && <p className="text-xs text-muted-foreground">{connection}</p>}
          <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
            <AssistantTime value={draft.createdAt} label="created" />
            <AssistantTime value={draft.expiresAt} label="expires" />
          </div>
        </div>
        <ChevronRight aria-hidden className="size-4 shrink-0 text-primary" />
      </Link>
    );
  }
  return (
    <section
      id="pending-reviews"
      aria-labelledby="review-heading"
      aria-busy={refreshing}
      className="mb-4 scroll-mt-20 rounded-2xl border border-primary/25 bg-primary/5 px-4 pt-1 pb-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2
          id="review-heading"
          aria-live="polite"
          className="flex min-w-0 flex-[1_1_10rem] flex-wrap items-center gap-2 font-semibold"
        >
          <FileClock aria-hidden className="size-5 shrink-0 text-primary" />
          {t('reviewHeading')}
          {drafts && (
            <span className="min-w-6 rounded-full bg-primary px-2 py-0.5 text-center text-sm text-primary-foreground tabular-nums">
              {drafts.length}
            </span>
          )}
        </h2>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          aria-label={t('reviewRefresh')}
          title={t('reviewRefresh')}
          className="ml-auto size-11 shrink-0"
          disabled={refreshing}
          onClick={() => startTransition(() => router.refresh())}
        >
          <RefreshCw aria-hidden className={refreshing ? 'motion-safe:animate-spin' : ''} />
        </Button>
      </div>
      {drafts === null ? (
        <p role="alert" className="text-sm text-destructive-text">
          {t('reviewUnavailable')}
        </p>
      ) : !drafts.length ? (
        <p className="text-sm text-muted-foreground">{t('reviewEmpty')}</p>
      ) : (
        <div className="grid gap-2">
          {drafts.slice(0, 2).map(link)}
          {drafts.length > 2 && (
            <details>
              <summary className="min-h-11 cursor-pointer py-3 text-sm font-medium text-primary">
                {t('otherDrafts', { count: drafts.length - 2 })}
              </summary>
              <div className="grid gap-2">{drafts.slice(2).map(link)}</div>
            </details>
          )}
        </div>
      )}
    </section>
  );
}
