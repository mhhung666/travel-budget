'use client';

import { Analytics } from '@vercel/analytics/next';
import { SpeedInsights } from '@vercel/speed-insights/next';
import { usePathname } from 'next/navigation';
import { ROUTES } from '@/constants/routes';

// Next's SDK can fall back to the raw pathname, even in event.route.
// Only send known page templates or their static top-level sections.
const templates = new Set<string>([
  ...Object.values(ROUTES).filter((path) => typeof path === 'string'),
  ROUTES.JOIN('[hashCode]'),
  ROUTES.MAP_SHARE('[code]'),
  ROUTES.COLLECTIONS_SHARE('[code]'),
  ROUTES.ALBUM_SHARE('[code]'),
  ROUTES.WRAPPED_SHARE('[code]', '[year]'),
  ROUTES.ASSISTANT_ACTIVITY('[source]', '[id]'),
  ...[
    ROUTES.TRIP_DETAIL,
    ROUTES.TRIP_EXPENSES,
    ROUTES.TRIP_SETTLEMENT,
    ROUTES.TRIP_NOTES,
    ROUTES.TRIP_ALBUM,
    ROUTES.TRIP_CHECKLISTS,
    ROUTES.TRIP_STATS,
    ROUTES.TRIP_ACTIVITY,
    ROUTES.TRIP_SETTINGS,
    ROUTES.ITINERARY_DRAFT,
    ROUTES.TRIP_DRAFT,
    ROUTES.MEMBER_DRAFT,
    ROUTES.CHECKLIST_DRAFT,
    ROUTES.NOTE_DRAFT,
    ROUTES.LEDGER_DRAFT,
    ROUTES.BUDGET_DRAFT,
  ].map((path) => path('[id]')),
  '/link-virtual/[tripId]/[username]',
  '/oauth/authorize',
]);
const section = (path: string) => path.split('/', 2).join('/');
const sections = new Set([...templates].map(section));

function redactUrl<T extends { url: string; route?: string }>(event: T): T | null {
  try {
    const url = new URL(event.url);
    const fallback = section(url.pathname);
    if (!['http:', 'https:'].includes(url.protocol) || !sections.has(fallback)) return null;
    const route = event.route?.split(/[?#]/, 1)[0] ?? url.pathname;
    const path = templates.has(route) && section(route) === fallback ? route : fallback;
    return { ...event, url: url.origin + path, ...(event.route !== undefined && { route: path }) };
  } catch {
    return null;
  }
}

export function WebVitals() {
  // Do not load third-party scripts on pages with secrets in URL fragments.
  const pathname = usePathname();
  if (pathname === ROUTES.EMAIL_CHANGE_REVIEW || pathname === ROUTES.FRIEND_INVITE) return null;
  return (
    <>
      <SpeedInsights beforeSend={redactUrl} />
      <Analytics beforeSend={redactUrl} />
    </>
  );
}
