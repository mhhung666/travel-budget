'use client';

import { startTransition, useEffect, useState } from 'react';
import { useRouter } from '@/i18n/navigation';
import {
  onlineManager,
  useIsRestoring,
  useQueryClient,
  type FetchQueryOptions,
  type QueryClient,
} from '@tanstack/react-query';
import { ROUTES } from '@/constants/routes';
import { useAuthenticatedSession } from '@/components/providers/QueryProvider';
import {
  checklistsQuery,
  expensesQuery,
  itineraryQuery,
  notesQuery,
  photosQuery,
  settlementQuery,
  tripDetailQuery,
  tripStatsQuery,
} from './tripTabReads';

/** Start just the missing reads that block the destination page. A cached
 * page, even if stale, can refresh in place after the link commits. */
export function prepareTripTab(
  client: QueryClient,
  id: string,
  href: string,
  authenticated: boolean,
  member: boolean
) {
  if (!id || !onlineManager.isOnline() || client.isMutating()) return;
  const reads: Promise<void>[] = [];
  function load<T>(options: FetchQueryOptions<T>) {
    if (client.getQueryData(options.queryKey) === undefined) {
      reads.push(client.prefetchQuery(options));
    }
  }
  switch (href) {
    case ROUTES.TRIP_STATS(id):
      load(tripStatsQuery(id, authenticated));
      break;
    case ROUTES.TRIP_EXPENSES(id):
      load(tripDetailQuery(id, authenticated));
      load(expensesQuery(id, authenticated));
      break;
    case ROUTES.TRIP_DETAIL(id):
      load(itineraryQuery(id, authenticated));
      load(tripDetailQuery(id, authenticated));
      break;
    case ROUTES.TRIP_CHECKLISTS(id):
      load(checklistsQuery(id, authenticated));
      break;
    case ROUTES.TRIP_SETTLEMENT(id):
      load(settlementQuery(id, authenticated));
      break;
    case ROUTES.TRIP_ALBUM(id):
      if (authenticated && member) load(photosQuery(id));
      break;
    case ROUTES.TRIP_NOTES(id):
      if (authenticated && member) load(notesQuery(id));
      break;
  }
  if (!reads.length) return;

  // Bound the transition, not the reads. Slow requests continue under the
  // destination's normal loading, error, offline and retry states.
  return new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, 450);
    void Promise.all(reads).then(() => {
      clearTimeout(timer);
      resolve();
    });
  });
}

interface PendingTab {
  from: string;
  href: string;
  ready: Promise<void>;
}

/** Next serializes Server Actions with navigation. Start the read on explicit
 * intent, then hand off to the router when ready or after the short deadline.
 * Link still owns modified clicks, new windows and downloads. */
export function useTripTabNavigation(id: string, pathname: string, member: boolean) {
  const client = useQueryClient();
  const restoring = useIsRestoring();
  const authenticated = useAuthenticatedSession();
  const router = useRouter();
  const [pending, setPending] = useState<PendingTab | null>(null);

  // Redirects and router.replace can change the page without a click or a
  // popstate. Forget the intent so returning to its origin cannot replay it.
  if (pending && pending.from !== pathname) setPending(null);

  useEffect(() => {
    if (!pending) return;
    let cancelled = false;
    const cancel = () => {
      cancelled = true;
      setPending(null);
    };
    // A later link, action or history traversal supersedes this request. Its
    // response can still populate its own query but must never redirect us.
    window.addEventListener('click', cancel, true);
    window.addEventListener('popstate', cancel);
    window.addEventListener('pagehide', cancel);
    void pending.ready.then(() => {
      if (cancelled) return;
      startTransition(() => {
        router.push(pending.href);
        setPending(null);
      });
    });
    return () => {
      cancelled = true;
      window.removeEventListener('click', cancel, true);
      window.removeEventListener('popstate', cancel);
      window.removeEventListener('pagehide', cancel);
    };
  }, [pending, router]);

  function navigate(event: { preventDefault: () => void }, href: string) {
    if (href === pathname || restoring) return;
    const ready = prepareTripTab(client, id, href, authenticated, member);
    if (!ready) return;
    event.preventDefault();
    // Fetch the page code in parallel with its data, only on explicit intent.
    router.prefetch(href);
    setPending({ from: pathname, href, ready });
  }
  return { navigate, pendingHref: pending?.href };
}
