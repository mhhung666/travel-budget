import { z } from 'zod';
import {
  clientRequestIdSchema,
  dateSchema,
  idSchema,
  itineraryActivityInput,
  itineraryEndDayOffsetSchema,
  travelTimeSchema,
} from '@travel-budget/contracts';
import {
  ITINERARY_APPEND_ACTIVITY_TYPES,
  ITINERARY_WRITE_LIMITS as limits,
} from '@/lib/itineraryLimits';
import { dayDiff, dayNumberForDate, MAX_ITINERARY_DAY_NUMBER } from '@/lib/itineraryDayTarget';
import type { LeanDay } from '@/lib/itineraryRead';
import { uploadIdListSchema } from './attachmentSchemas';
import { activityPlace, departurePlace, validPlacePair } from './placeSearch';

export const confirmationCodeSchema = z
  .string()
  .trim()
  .min(1)
  .max(limits.confirmationCodeCharacters)
  .refine((value) => !/[\r\n\0]/.test(value))
  .describe(
    'Write-only booking reference / PNR. Requires itinerary:confirmation:write. Never put a code in a title or note. Omit to preserve a saved code.'
  );
export const ticketUploads = uploadIdListSchema.describe(
  'Append new ticket uploads from prepare_attachment_upload (itinerary:attach). Omit to keep existing files. Empty lists cannot clear tickets. Maximum 10 tickets after changes.'
);

export const revision = z
  .number()
  .int()
  .nonnegative()
  .max(Number.MAX_SAFE_INTEGER - 1);
export const expectedDay = z.strictObject({ id: idSchema, revision });
const clock = itineraryActivityInput.shape.time;
const timeSchema = clock.unwrap();
const appendActivity = z
  .object({
    time: timeSchema.optional(),
    endTime: timeSchema.optional(),
    endDayOffset: itineraryEndDayOffsetSchema.optional(),
    title: z.string().trim().min(1).max(limits.activityTitleCharacters),
    type: z.enum(ITINERARY_APPEND_ACTIVITY_TYPES),
    travelTime: travelTimeSchema.optional(),
    locationName: z.string().trim().min(1).max(limits.locationNameCharacters).optional(),
    fromPlace: departurePlace.optional(),
    place: activityPlace.optional(),
    confirmationCode: confirmationCodeSchema.optional(),
    uploadIds: ticketUploads.optional(),
  })
  .strict()
  .refine(validPlacePair);
export const appendDaySchema = z.strictObject({
  kind: z.literal('append'),
  date: dateSchema,
  expectedDay: expectedDay.nullable(),
  dayTitle: z.string().trim().min(1).max(limits.dayTitleCharacters).optional(),
  activities: z.array(appendActivity).min(1).max(limits.activitiesPerDay),
});
const operation = z
  .discriminatedUnion('kind', [
    appendDaySchema,
    z.strictObject({
      kind: z.literal('reschedule'),
      date: dateSchema,
      expectedDay,
      activityId: idSchema,
      expectedActivityRevision: revision,
      time: clock.unwrap(),
      endTime: clock,
      endDayOffset: itineraryEndDayOffsetSchema,
    }),
  ])
  .refine((d) => d.kind !== 'append' || (d.expectedDay ? d.dayTitle === undefined : !!d.dayTitle));
export const itineraryProposalSchema = z
  .strictObject({
    tripId: idSchema,
    requestId: clientRequestIdSchema,
    expectedStartDate: dateSchema,
    expectedEndDate: dateSchema.nullable(),
    days: z.array(operation).min(1).max(limits.days),
  })
  .refine((p) => {
    const uploadIds = p.days.flatMap((d) =>
      d.kind === 'append' ? d.activities.flatMap((a) => a.uploadIds ?? []) : []
    );
    return (
      new Set(p.days.map((d) => d.date)).size === p.days.length &&
      p.days.reduce((count, d) => count + (d.kind === 'append' ? d.activities.length : 1), 0) <=
        limits.totalActivities &&
      new Set(uploadIds).size === uploadIds.length
    );
  });
export function dayUploadIds(day: DayProposal): string[] {
  return day.kind === 'append' ? day.activities.flatMap((a) => a.uploadIds ?? []) : [];
}
export function itineraryProposalUploadIds(proposal: ItineraryProposal): string[] {
  return proposal.days.flatMap(dayUploadIds);
}
export const itineraryWriteSchema = itineraryProposalSchema.safeExtend({
  days: z.array(operation).length(1),
});
export type ItineraryProposal = z.infer<typeof itineraryProposalSchema>;
export type DayProposal = ItineraryProposal['days'][number];
export type DayDates = { startDate: string | null; endDate: string | null };
type Time = { time?: string | null; endTime?: string | null; endDayOffset?: number | null };
export type CalendarDay = Pick<
  LeanDay,
  '_id' | 'dayNumber' | 'revision' | 'location' | 'activities'
>;

export function checkDayVersion(
  day: Pick<DayProposal, 'date' | 'expectedDay'>,
  dates: DayDates,
  current?: CalendarDay
) {
  if (
    !dates.startDate ||
    day.date < dates.startDate ||
    (dates.endDate && day.date > dates.endDate) ||
    dayNumberForDate(dates.startDate, day.date) > MAX_ITINERARY_DAY_NUMBER
  )
    return 'DATE_OUTSIDE_TRIP';
  if (
    day.expectedDay
      ? current?._id.toString() !== day.expectedDay.id.toLowerCase() ||
        current.revision !== day.expectedDay.revision
      : !!current
  )
    return 'RESOURCE_CHANGED';

  return null;
}
export function checkTiming(item: Time, date: string, dates: DayDates) {
  if (!dates.startDate) return 'DATE_OUTSIDE_TRIP';
  if ((item.endDayOffset != null && !item.endTime) || (item.endTime && !item.time))
    return 'INVALID_TIME';
  if (item.time && item.endTime && item.endTime < item.time && item.endDayOffset == null)
    return 'END_DATE_REQUIRED';
  if (
    item.endDayOffset != null &&
    (item.endDayOffset < dayDiff(date, dates.startDate) ||
      (dates.endDate && item.endDayOffset > dayDiff(date, dates.endDate)))
  )
    return 'DATE_OUTSIDE_TRIP';
  return null;
}

export function checkDay(day: DayProposal, dates: DayDates, current?: CalendarDay) {
  const error = checkDayVersion(day, dates, current);
  if (error) return error;
  const items = day.kind === 'append' ? day.activities : [day];
  for (const item of items) {
    const error = checkTiming(item, day.date, dates);
    if (error) return error;
  }
  if (day.kind === 'append') {
    if ((current?.activities?.length ?? 0) + day.activities.length > limits.activitiesPerDay)
      return 'ACTIVITY_LIMIT';
    if (!operation.safeParse(day).success) return 'INVALID_ARGUMENTS';
  } else {
    const target = current?.activities?.find(
      (a) => a._id.toString() === day.activityId.toLowerCase()
    );
    if (!target || target.revision !== day.expectedActivityRevision) return 'RESOURCE_CHANGED';
    if (
      target.time === day.time &&
      (target.endTime ?? null) === day.endTime &&
      (target.endDayOffset ?? null) === day.endDayOffset
    )
      return 'NO_CHANGES';
  }
  return null;
}

// Local clock comparisons are advisory. Never infer a next-day arrival from a clock alone.
export function interval(item: Time, n: number) {
  if (!item.time) return null;
  const minutes = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3));
  const start = n * 1440 + minutes(item.time);
  const end = item.endTime ? (n + (item.endDayOffset ?? 0)) * 1440 + minutes(item.endTime) : start;
  return { start, end: Math.max(start + 1, end) };
}
export function overlaps(
  day: DayProposal,
  dayNumber: number,
  existing: CalendarDay[],
  proposed: DayProposal[] = []
) {
  const scheduled = existing.flatMap((d) =>
    (d.activities ?? []).flatMap((a) => {
      if (day.kind === 'reschedule' && a._id.toString() === day.activityId.toLowerCase()) return [];
      const t = interval(a, d.dayNumber);
      return t ? [t] : [];
    })
  );
  // Preview overnight conflicts even when neither date has been committed yet.
  for (const other of proposed) {
    if (other.date === day.date) continue;
    const n = dayNumber + dayDiff(day.date, other.date);
    for (const item of other.kind === 'append' ? other.activities : [other]) {
      const t = interval(item, n);
      if (t) scheduled.push(t);
    }
  }
  for (const item of day.kind === 'append' ? day.activities : [day]) {
    const t = interval(item, dayNumber);
    if (!t) continue;
    if (scheduled.some((s) => t.start < s.end && s.start < t.end)) return true;
    scheduled.push(t);
  }
  return false;
}

export function editDay(day: DayProposal, form: FormData) {
  const field = (name: string, i: number) => {
    const values = form.getAll(name + ':' + i);
    return values.length === 1 && typeof values[0] === 'string' ? values[0].trim() : null;
  };
  function times(i: number) {
    const time = field('time', i),
      endTime = field('endTime', i),
      endDate = field('endDate', i);
    if (
      time === null ||
      endTime === null ||
      endDate === null ||
      (endDate && !dateSchema.safeParse(endDate).success)
    )
      return null;
    return {
      time: time || undefined,
      endTime: endTime || undefined,
      endDayOffset: endDate ? dayDiff(day.date, endDate) : null,
    };
  }
  if (day.kind === 'reschedule') {
    const t = times(0);
    return t ? operation.safeParse({ ...day, ...t, endTime: t.endTime ?? null }).data : null;
  }
  const activities = day.activities.map((item, i) => {
    const t = times(i);
    const location = item.place ? '' : field('location', i);
    if (!t || location === null) return null;
    return {
      ...item,
      ...t,
      title: field('title', i),
      locationName: location || undefined,
      ...(item.confirmationCode !== undefined && {
        confirmationCode: field('confirmationCode', i),
      }),
    };
  });
  return operation.safeParse({
    ...day,
    dayTitle: day.expectedDay ? undefined : field('dayTitle', 0),
    activities,
  }).data;
}
