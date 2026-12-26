import { dayTitleDetail } from '@/lib/itineraryDayTitle';
import type { ActivityTimingLabels } from '@/lib/activityTiming';
import { dateForDayNumber } from '@/lib/itineraryDayTarget';
import type { ItineraryDay } from '@/types';
import type { ExportFile, ExportFormat } from './types';
import { FORMAT_META } from './types';
import { toCsv } from './csv';
import { markdownText } from './markdown';
import {
  exportStops,
  selectExportDays,
  type ItineraryExportOptions,
  type TravelLabels,
} from './itineraryDays';

export interface ItineraryLabels {
  heading: string;
  timing: ActivityTimingLabels;
  travel: TravelLabels;
  startDate?: string | null;
  activityColumn: string;
  startColumn: string;
  endColumn: string;
  day: (n: number) => string;
  columns: {
    day: string;
    title: string;
    content: string;
    date: string;
    dayLocation: string;
    type: string;
    location: string;
    travel: string;
    note: string;
    confirmation: string;
  };
  activityTypes?: Record<string, string>;
}

function textDays(days: ItineraryDay[], labels: ItineraryLabels) {
  return days.map((day) => {
    const date = labels.startDate ? dateForDayNumber(labels.startDate, day.day_number) : null;
    return { day, date, place: day.location?.name ?? '', stops: exportStops(day, date, labels) };
  });
}

function toMarkdown(days: ItineraryDay[], labels: ItineraryLabels): string {
  const parts = [`# ${labels.heading}`, ''];
  for (const { day, date, place, stops } of textDays(days, labels)) {
    const label = labels.day(day.day_number);
    const title = dayTitleDetail(label, day.title, date);
    parts.push('## ' + [label, markdownText(title)].filter(Boolean).join(' — '));
    if (date || place) parts.push('', [date, markdownText(place)].filter(Boolean).join(' · '));
    // Daily descriptions are authored in Markdown. Activity fields are plain text.
    if (day.content.trim()) parts.push('', day.content.trim());
    if (stops.length) parts.push('');
    for (const { activity, timing, location, travel } of stops) {
      const line = [
        timing.summary,
        `**${markdownText(activity.title)}**`,
        `(${labels.activityTypes?.[activity.type] ?? activity.type})`,
        markdownText(location),
        travel,
        markdownText(activity.note),
        activity.confirmation_code &&
          `${labels.columns.confirmation}: ${markdownText(activity.confirmation_code)}`,
      ].filter(Boolean);
      parts.push(`- ${line.join(' · ')}`);
    }
    parts.push('');
  }
  return parts.join('\n').trimEnd() + '\n';
}

function toItineraryCsv(days: ItineraryDay[], labels: ItineraryLabels): string {
  const { columns: c } = labels;
  const header = [
    c.day,
    c.title,
    c.content,
    labels.activityColumn,
    labels.startColumn,
    labels.endColumn,
    c.date,
    c.dayLocation,
    c.type,
    c.location,
    c.travel,
    c.note,
    c.confirmation,
  ];
  const rows = textDays(days, labels).flatMap(({ day, date, place, stops }) => {
    const base = [day.day_number, day.title, day.content];
    return (stops.length ? stops : [null]).map((stop) => {
      const a = stop?.activity;
      return [
        ...base,
        a?.title,
        stop?.timing.startSummary,
        stop?.timing.endSummary,
        date,
        place,
        a && (labels.activityTypes?.[a.type] ?? a.type),
        stop?.location,
        stop?.travel,
        a?.note,
        a?.confirmation_code,
      ];
    });
  });
  return toCsv(header, rows);
}

export function exportItinerary(
  days: ItineraryDay[],
  format: ExportFormat,
  labels: ItineraryLabels,
  options: ItineraryExportOptions = {
    dayIds: days.map((day) => day.id),
    includeNotes: true,
    includeActivityNotes: false,
    includeConfirmation: false,
  },
  isMember = false
): ExportFile {
  const chosen = selectExportDays(days, options, isMember);
  const content =
    format === 'json'
      ? JSON.stringify(chosen, null, 2)
      : format === 'csv'
        ? toItineraryCsv(chosen, labels)
        : toMarkdown(chosen, labels);
  return { content, ...FORMAT_META[format] };
}
