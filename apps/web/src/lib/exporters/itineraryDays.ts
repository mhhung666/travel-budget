import { journeyConnections } from '@travel-budget/contracts';
import { activityTimingText, type ActivityTimingLabels } from '@/lib/activityTiming';
import { sortActivities } from '@/lib/itineraryActivities';
import { journeyDays } from '@/lib/journeyDays';
import type { ItineraryDay } from '@/types';

export interface ItineraryExportOptions {
  dayIds: string[];
  includeNotes: boolean;
  includeActivityNotes: boolean;
  includeConfirmation: boolean;
}

export type TravelLabels = (key: string, values?: Record<string, string | number>) => string;

/** Apply the same selection and privacy rules before building any file or worker message. */
export function selectExportDays(
  days: ItineraryDay[],
  options: ItineraryExportOptions,
  isMember: boolean
) {
  const selected = new Set(options.dayIds);
  const chosen = days
    .filter((day) => selected.has(day.id))
    .sort((a, b) => a.day_number - b.day_number);
  if (!chosen.length || chosen.length !== selected.size)
    throw new Error('EXPORT_SELECTION_CHANGED');
  return chosen.map((day) => ({
    ...day,
    content: options.includeNotes ? day.content : '',
    activities: (day.activities ?? []).map(({ ticket_details: _details, ...activity }) => ({
      ...activity,
      note: options.includeActivityNotes ? activity.note : '',
      confirmation_code: isMember && options.includeConfirmation ? activity.confirmation_code : '',
      attachments: [],
    })),
  }));
}

/** Only original activities are exported. A continuation is not another event. */
export function exportStops(
  day: ItineraryDay,
  date: string | null,
  labels: { timing: ActivityTimingLabels; travel: TravelLabels }
) {
  const connections = journeyConnections(journeyDays([day])[0].activities);
  return sortActivities(day.activities).map((activity) => {
    const link = connections.get(activity.id);
    const reserve = link?.travelTime;
    const t = labels.travel;
    const travel = reserve
      ? [
          `${t(reserve.mode)} ${t('minutes', { minutes: reserve.minutes })}`,
          link.departure &&
            t('depart', {
              time: link.previousDay ? t('yesterday', { time: link.departure }) : link.departure,
            }),
        ]
          .filter(Boolean)
          .join(' · ')
      : '';
    return {
      activity,
      location: activity.location?.name || activity.location_name || '',
      timing: activityTimingText(activity, day.day_number, date, labels.timing),
      travel,
    };
  });
}
