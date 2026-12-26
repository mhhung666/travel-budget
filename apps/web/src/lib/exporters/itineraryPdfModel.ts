import { dayTitleDetail } from '@/lib/itineraryDayTitle';
import type { ActivityTimingLabels } from '@/lib/activityTiming';
import { itineraryPdfMarkdown, type PdfBlock } from './itineraryPdfMarkdown';
import {
  exportStops,
  selectExportDays,
  type ItineraryExportOptions,
  type TravelLabels,
} from './itineraryDays';
import type { ActivityType, ItineraryDay, Trip } from '@/types';
import { dateForDayNumber, toDateOnly } from '@/lib/itineraryDayTarget';
import { intlLocale } from '@/lib/relativeTime';

export interface PdfLabels {
  day: string;
  timing: ActivityTimingLabels;
  travel: TravelLabels;
  summary: (days: number, activities: number) => string;
  heading: string;
  generated: string;
  outsideRange: string;
  confirmation: string;
  imageOmitted: string;
  types: Record<ActivityType, string>;
}
export interface PdfActivity {
  title: string;
  time: string;
  start: string;
  end: string;
  endDate: string;
  unconfirmed: boolean;
  kind: ActivityType;
  type: string;
  location: string;
  travel: string;
  note: string;
  confirmation: string;
}
export interface PdfDay {
  heading: string;
  label: string;
  title: string;
  date: string;
  location: string;
  content: PdfBlock[];
  activities: PdfActivity[];
}
export interface ItineraryPdfModel {
  name: string;
  dates: string;
  summary: string;
  generated: string;
  locale: string;
  labels: Pick<PdfLabels, 'heading' | 'generated' | 'confirmation'> & { unconfirmed: string };
  days: PdfDay[];
}

/** Explicit, serializable projection. No attachment URLs, share codes or translation functions. */
export function buildItineraryPdfModel(
  trip: Pick<Trip, 'name' | 'start_date' | 'end_date'>,
  days: ItineraryDay[],
  options: ItineraryExportOptions,
  isMember: boolean,
  locale: string,
  labels: PdfLabels,
  now = new Date()
): ItineraryPdfModel {
  const chosen = selectExportDays(days, options, isMember);
  const start = toDateOnly(trip.start_date);
  const end = toDateOnly(trip.end_date);
  const dateFormat = new Intl.DateTimeFormat(intlLocale(locale), {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    weekday: 'short',
    timeZone: 'UTC',
  });
  const formatDate = (date: string) => dateFormat.format(new Date(`${date}T00:00:00Z`));
  // A selection can skip days. Only print a range when every intervening day is present.
  const first = chosen[0].day_number;
  const last = chosen[chosen.length - 1].day_number;
  const dates =
    start && last - first + 1 === chosen.length
      ? [...new Set([first, last])].map((n) => formatDate(dateForDayNumber(start, n))).join(' – ')
      : '';
  return {
    name: trip.name,
    dates,
    summary: labels.summary(
      chosen.length,
      chosen.reduce((n, day) => n + day.activities.length, 0)
    ),
    generated: new Intl.DateTimeFormat(intlLocale(locale), {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(now),
    locale: intlLocale(locale),
    labels: {
      heading: labels.heading,
      generated: labels.generated,
      confirmation: labels.confirmation,
      unconfirmed: labels.timing.unconfirmed,
    },
    days: chosen.map((day) => {
      const date = start ? dateForDayNumber(start, day.day_number) : null;
      const label = labels.day.replace('{n}', String(day.day_number));
      const dateLabel = date ? formatDate(date) : '';
      const outside = date && end && date > end;
      const detail = dayTitleDetail(label, day.title, date);
      const title = outside
        ? [detail, '(' + labels.outsideRange + ')'].filter(Boolean).join(' ')
        : detail;
      return {
        heading: [label, dateLabel, title].filter(Boolean).join(' · '),
        label,
        title,
        date: dateLabel,
        location: day.location?.name ?? '',
        content: day.content ? itineraryPdfMarkdown(day.content, labels.imageOmitted) : [],
        activities: exportStops(day, date, labels).map(
          ({ activity, timing, location, travel }) => ({
            title: activity.title,
            time: timing.summary,
            start: timing.start,
            end: timing.endSummary ? activity.end_time || labels.timing.unknown : '',
            endDate: timing.unconfirmed ? '' : timing.endDateLabel,
            unconfirmed: timing.unconfirmed,
            kind: activity.type,
            type: labels.types[activity.type] ?? labels.types.other,
            location,
            travel,
            note: activity.note ?? '',
            confirmation: activity.confirmation_code ?? '',
          })
        ),
      };
    }),
  };
}
