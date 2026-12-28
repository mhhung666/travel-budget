'use client';

import { createContext, startTransition, useCallback, useOptimistic } from 'react';
import { useRouter } from '@/i18n/navigation';
import { ROUTES } from '@/constants/routes';
import { SettingsMenuSkeleton, StatsDashboardSkeleton } from '@/components/skeletons';

type OpenPage = (href: string) => void;
export const PageNavigation = createContext<OpenPage | null>(null);

// Link calls onNavigate only for same-tab navigation that has not been cancelled.
// Leave new windows, downloads, history traversal and other links to Next.
export function pageLink(open: OpenPage | null, pathname: string, href: string) {
  if (!open || pathname === href || (href !== ROUTES.STATS && href !== ROUTES.SETTINGS)) return;
  return (event: { preventDefault(): void }) => {
    event.preventDefault();
    open(href);
  };
}

export function usePageNavigation(cachedStats = false) {
  const router = useRouter();
  // A route loading.tsx cannot paint until the router knows the destination
  // tree. Tie this earlier preview to the actual navigation, with no timer.
  const [pending, show] = useOptimistic<string | null>(null);
  const open = useCallback(
    (href: string) => {
      startTransition(() => {
        // Leave a warm report to the router. Its loading.tsx still covers a
        // prefetch miss without flashing a preview over an instant return.
        if (href !== ROUTES.STATS || !cachedStats) show(href);
        router.push(href);
      });
    },
    [router, show, cachedStats]
  );
  const preview =
    pending === ROUTES.STATS ? (
      <StatsDashboardSkeleton />
    ) : pending === ROUTES.SETTINGS ? (
      <SettingsMenuSkeleton />
    ) : null;
  return { open, preview, pending };
}
