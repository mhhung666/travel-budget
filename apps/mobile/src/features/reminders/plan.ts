import { todayItinerary, type Itinerary } from '@travel-budget/contracts';
import { localDate } from '@/i18n/format';
import type { AppLocale } from '@/i18n/messages';

export const leads = [5, 15, 30] as const;
export type Lead = (typeof leads)[number] | null;
export type Moment = { start: number; departure: number | null; alert: number | null };
export type DayPlan = {
  entries: Moment[];
  locale: AppLocale;
  widget: boolean;
  liveUntil: number | null;
};

export const clockText = (timestamp: number) => new Date(timestamp).toTimeString().slice(0, 5);
export const deviceZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

// The itinerary contains local wall times. Do not turn a nonexistent spring-forward time
// into a different stop, or silently pick one of two repeated times in the fall.
function wallInstant(date: string, time: string) {
  const instant = new Date(date + 'T' + time + ':00');
  const ms = instant.getTime();
  if (!Number.isFinite(ms) || localDate(instant) !== date || clockText(ms) !== time) return null;
  const offsetChange = new Date(ms + 86400000).getTimezoneOffset() - instant.getTimezoneOffset();
  if (offsetChange > 0) {
    const repeated = ms + offsetChange * 60000;
    if (localDate(new Date(repeated)) === date && clockText(repeated) === time) return null;
  }
  return ms;
}

export function upcoming(itinerary: Itinerary, now: Date, lead: Lead) {
  const today = localDate(now);
  const current = now.getTime();
  const day = todayItinerary(itinerary, today, clockText(current));
  const entries: Moment[] = [];
  const alerts = new Set<number>();
  let invalid = false;
  let limited = false;
  for (const stop of day?.schedule ?? []) {
    const { activity } = stop;
    if (stop.continuation || !activity.time || stop.state !== 'next') continue;
    const start = wallInstant(today, activity.time);
    if (start === null) {
      invalid = true;
      continue;
    }
    if (start <= current) continue;
    const connection = day?.connections.get(activity.id);
    const departure =
      connection?.departure && !connection.previousDay
        ? wallInstant(today, connection.departure)
        : null;
    const unsafe = !!connection?.departure && (departure === null || departure >= start);
    if (unsafe) invalid = true;
    const fire = lead !== null && !unsafe ? (departure ?? start) - lead * 60000 : null;
    const ambiguousFire =
      fire !== null && fire > current && wallInstant(today, clockText(fire)) !== fire;
    if (ambiguousFire) invalid = true;
    const alert =
      fire !== null && fire > current && !ambiguousFire && !alerts.has(fire) ? fire : null;
    if (alert !== null) alerts.add(alert);
    if (entries.length === 12) {
      limited = true;
      break;
    }
    entries.push({ start, departure: unsafe ? null : departure, alert });
  }
  return { entries, invalid, limited };
}

export function canCountDown(first: Moment | undefined, now: Date) {
  return !!first && first.start > now.getTime() && first.start - now.getTime() <= 8 * 3600000;
}
