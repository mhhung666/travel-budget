import type { Itinerary } from '@travel-budget/contracts';
import type { AppLocale } from '@/i18n/messages';
import { localDate } from '@/i18n/format';
import type { Choice, DayController } from './controller';
import { canCountDown, deviceZone, upcoming, type Moment } from './plan';

/** Never register a schedule based on a stale screen, including time spent in an OS prompt. */
export async function saveForToday({
  controller,
  selection,
  locale,
  preview,
  current,
  read,
  now = () => new Date(),
}: {
  controller: DayController;
  selection: Choice;
  locale: AppLocale;
  preview: Moment[];
  current: () => boolean;
  read: () => Promise<Itinerary | undefined>;
  now?: () => Date;
}) {
  const unchanged = controller.capture();
  const valid = () =>
    unchanged() &&
    current() &&
    selection.day === localDate(now()) &&
    selection.zone === deviceZone();
  if (!valid() || !preview.length) return 'changed';
  if (selection.lead !== null) {
    if (!preview.some((stop) => stop.alert !== null)) return 'noAlert';
    if (!(await controller.device.requestJourneyAlerts())) return 'permission';
    if (!valid()) return 'changed';
  }
  const itinerary = await read();
  if (!valid() || itinerary?.tripId !== selection.tripId) return 'changed';
  const instant = now();
  const { entries } = upcoming(itinerary, instant, selection.lead);
  if (JSON.stringify(entries) !== JSON.stringify(preview)) return 'changed';
  const { widget, liveUntil } = selection;
  if (liveUntil !== null && (!canCountDown(entries[0], instant) || liveUntil !== entries[0].start))
    return 'changed';
  const applied = await controller.apply(
    selection,
    { locale, widget, liveUntil, entries },
    true,
    valid
  );
  return applied ? 'enabled' : 'changed';
}
