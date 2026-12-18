import { z } from 'zod';
import { mongo } from 'mongoose';
import {
  clientRequestIdSchema,
  dateSchema,
  idSchema,
  itineraryActivityInput,
  travelTimeSchema,
  type TravelTime,
} from '@travel-budget/contracts';
import { ITINERARY_WRITE_LIMITS as limits } from '@/lib/itineraryLimits';
import { dayNumberForDate } from '@/lib/itineraryDayTarget';
import { sortActivities } from '@/lib/itineraryActivities';
import type { LeanActivity } from '@/lib/itineraryRead';
import type { ExtraScope } from './access';
import {
  MAX_ATTACHMENTS_PER_ITEM,
  uploadIdListSchema,
  type StoredDraftAttachment,
} from './attachmentSchemas';
import {
  checkDayVersion,
  checkTiming,
  interval,
  revision,
  expectedDay,
  type CalendarDay,
  type DayDates,
} from './itineraryProposal';

const id = idSchema.toLowerCase();
const target = { activityId: id, expectedActivityRevision: revision };
const fields = itineraryActivityInput
  .pick({
    title: true,
    travelTime: true,
    locationName: true,
    note: true,
    time: true,
    endTime: true,
    endDayOffset: true,
  })
  .extend({
    // Keep legacy transport on existing activities by omission only.
    type: itineraryActivityInput.shape.type.exclude(['transport']),
    title: z.string().trim().min(1).max(limits.activityTitleCharacters),
    note: z.string().max(limits.activityNoteCharacters),
  })
  .partial();
const change = z.discriminatedUnion('kind', [
  fields.extend({
    kind: z.literal('add'),
    title: fields.shape.title.unwrap(),
    type: fields.shape.type.unwrap(),
    travelTime: travelTimeSchema.optional(),
    uploadIds: uploadIdListSchema.optional(),
  }),
  fields.extend({
    kind: z.literal('update'),
    ...target,
    toDate: dateSchema.optional(),
    uploadIds: uploadIdListSchema.optional(),
  }),
  z.strictObject({ kind: z.literal('delete'), ...target }),
]);
const edit = z.strictObject({
  date: dateSchema,
  expectedDay: expectedDay.nullable(),
  dayTitle: z.string().trim().min(1).max(limits.dayTitleCharacters).optional(),
  changes: z
    .array(change)
    .max(2 * limits.activitiesPerDay)
    .default([]),
  order: z.array(id).min(1).max(limits.activitiesPerDay).optional(),
});
export const itineraryEditsSchema = z
  .strictObject({
    tripId: id,
    requestId: clientRequestIdSchema.toLowerCase(),
    expectedStartDate: dateSchema,
    expectedEndDate: dateSchema.nullable(),
    edits: z.array(edit).min(1).max(limits.days),
  })
  .refine(({ edits }) => {
    const uploadIds = edits.flatMap((d) =>
      d.changes.flatMap((c) => (c.kind === 'delete' ? [] : (c.uploadIds ?? [])))
    );
    return (
      new Set(edits.map((d) => d.date)).size === edits.length &&
      edits.reduce((sum, d) => sum + d.changes.length, 0) <= limits.totalActivities &&
      new Set(uploadIds).size === uploadIds.length
    );
  });
export type ItineraryEdits = z.infer<typeof itineraryEditsSchema>;
export type EditDay = ItineraryEdits['edits'][number];
export type EditLabel = { id: string; title: string; time: string | null; travelTime?: TravelTime };

export function editUploadIds(input: ItineraryEdits): string[] {
  return input.edits.flatMap((day) =>
    day.changes.flatMap((c) => (c.kind === 'delete' ? [] : (c.uploadIds ?? [])))
  );
}
export function editScope(input: ItineraryEdits) {
  return input.edits.some((day) => day.changes.some((c) => c.kind === 'delete'))
    ? ('itinerary:delete' as const)
    : ('itinerary:edit' as const);
}
export function editScopes(input: ItineraryEdits): ExtraScope[] {
  const scopes: ExtraScope[] = [editScope(input)];
  if (editUploadIds(input).length) scopes.push('itinerary:attach');
  return scopes;
}

// The review can change proposed text, never targets, dates, versions or operation kinds.
export function reviewedEdits(input: ItineraryEdits, form: FormData) {
  const result = structuredClone(input);
  const field = (key: string) => (form.getAll(key).length === 1 ? form.get(key) : null);
  for (const [i, day] of result.edits.entries()) {
    if (day.dayTitle !== undefined) Object.assign(day, { dayTitle: field('dayTitle:' + i) });
    for (const [j, item] of day.changes.entries()) {
      if (item.kind === 'delete') continue;
      for (const key of ['title', 'locationName', 'note'] as const) {
        if (item[key] !== undefined) Object.assign(item, { [key]: field(key + ':' + i + ':' + j) });
      }
    }
  }
  return itineraryEditsSchema.safeParse(result).data;
}

export type EditSource = CalendarDay & { title?: string; updatedAt?: Date };
export type PlannedDay = {
  edit: EditDay;
  source?: EditSource;
  dayNumber: number;
  activities: LeanActivity[];
  overlap: boolean;
  changed: boolean;
};
const invalid = { error: 'INVALID_ARGUMENTS' } as const;
const stale = { error: 'RESOURCE_CHANGED' } as const;
const key = (a: LeanActivity) => a._id.toString();

// Resolve every target against the original calendar first. Moves retain the entire
// subdocument and never masquerade as an attachment deletion plus a new activity.
export function planEdits(
  input: ItineraryEdits,
  dates: DayDates,
  calendar: EditSource[],
  resolvedUploads?: { actorId: string; byId: Map<string, StoredDraftAttachment> }
) {
  if (input.expectedStartDate !== dates.startDate || input.expectedEndDate !== dates.endDate)
    return { error: 'TRIP_DATES_CHANGED' } as const;
  const resolveAttachmentDocs = (uploadIds?: string[]) => {
    if (!uploadIds?.length) return [];
    if (!resolvedUploads) return [];
    return uploadIds.map((uploadId) => {
      const item = resolvedUploads.byId.get(uploadId);
      if (!item) return null;
      return {
        key: item.key,
        contentType: item.contentType,
        size: item.size,
        uploadedBy: resolvedUploads.actorId,
        uploadedAt: new Date(),
      };
    });
  };
  const byDate = new Map<string, PlannedDay>();
  const byNumber = new Map<number, PlannedDay>();
  for (const edit of input.edits) {
    const dayNumber = dayNumberForDate(input.expectedStartDate, edit.date);
    const source = calendar.find((d) => d.dayNumber === dayNumber);
    const error = checkDayVersion(edit, dates, source);
    if (error) return { error };
    if (!source && !edit.dayTitle) return invalid;
    const day = {
      edit,
      dayNumber,
      source,
      activities: [...(source?.activities ?? [])],
      overlap: false,
      changed: !!edit.dayTitle && edit.dayTitle !== source?.title,
    };
    byDate.set(edit.date, day);
    byNumber.set(dayNumber, day);
  }
  const seen = new Set<string>();
  const removed: LeanActivity[] = [];
  const timed = new Set<LeanActivity>();
  for (const day of byDate.values()) {
    for (const item of day.edit.changes) {
      if (item.kind === 'add') {
        const { kind: _, uploadIds, ...fields } = item;
        const addedDocs = resolveAttachmentDocs(uploadIds);
        if (addedDocs.some((d) => d === null)) return invalid;
        const activity = {
          _id: new mongo.ObjectId(),
          revision: 0,
          time: null,
          endTime: null,
          endDayOffset: null,
          location: null,
          locationName: '',
          note: '',
          confirmationCode: '',
          attachments: addedDocs.filter((d): d is NonNullable<typeof d> => d !== null),
          ...fields,
        };
        day.activities.push(activity);
        day.changed = true;
        timed.add(activity);
        continue;
      }
      if (seen.has(item.activityId)) return invalid;
      seen.add(item.activityId);
      const source = day.source?.activities?.find((a) => key(a) === item.activityId);
      if (!source || source.revision !== item.expectedActivityRevision) return stale;
      const index = day.activities.indexOf(source);
      if (index < 0) return stale;
      day.changed = true;
      if (item.kind === 'delete') {
        removed.push(source);
        day.activities.splice(index, 1);
        continue;
      }
      const {
        kind: _kind,
        activityId: _id,
        expectedActivityRevision: _revision,
        toDate,
        travelTime,
        uploadIds,
        ...patch
      } = item;
      const destination = toDate ? byDate.get(toDate) : day;
      if (
        !destination ||
        (toDate && destination === day) ||
        (!toDate && travelTime === undefined && !Object.keys(patch).length && !uploadIds?.length)
      )
        return invalid;
      const existingAttachments = source.attachments ?? [];
      if (existingAttachments.length + (uploadIds?.length ?? 0) > MAX_ATTACHMENTS_PER_ITEM)
        return { error: 'ATTACHMENT_LIMIT' } as const;
      const addedDocs = resolveAttachmentDocs(uploadIds);
      if (addedDocs.some((d) => d === null)) return invalid;
      const activity = {
        ...source,
        ...patch,
        ...(uploadIds?.length
          ? {
              attachments: [
                ...existingAttachments,
                ...addedDocs.filter((d): d is NonNullable<typeof d> => d !== null),
              ],
            }
          : {}),
        revision: source.revision + 1,
      };
      if (travelTime === null) delete activity.travelTime;
      else if (travelTime) activity.travelTime = travelTime;
      // Plain text cannot supply coordinates. Never keep a pin at a replaced place.
      if (patch.locationName !== undefined) activity.location = null;
      if (toDate || 'time' in patch || 'endTime' in patch || 'endDayOffset' in patch)
        timed.add(activity);
      if (destination === day) day.activities[index] = activity;
      else {
        day.activities.splice(index, 1);
        destination.activities.push(activity);
        destination.changed = true;
      }
    }
  }
  const days = Array.from(byDate.values());
  for (const day of days) {
    if (day.activities.length > limits.activitiesPerDay)
      return { error: 'ACTIVITY_LIMIT' } as const;
    for (const a of day.activities) {
      if (!timed.has(a)) continue;
      const error = checkTiming(a, day.edit.date, dates);
      if (error) return { error };
    }
    const order = day.edit.order;
    if (order) {
      const items = new Map(day.activities.map((a) => [key(a), a]));
      if (
        order.length !== day.activities.length ||
        new Set(order).size !== order.length ||
        order.some((id) => !items.has(id))
      )
        return invalid;
      const sorted = order.map((id) => items.get(id)!);
      // All clients display a chronological timeline. Reorder only equal or unscheduled times.
      if (sortActivities(sorted).some((a, i) => a !== sorted[i]))
        return { error: 'INVALID_ORDER' } as const;
      if (sortActivities(day.activities).some((a, i) => a !== sorted[i])) day.changed = true;
      day.activities = sorted;
    }
  }
  if (!days.some((day) => day.changed)) return { error: 'NO_CHANGES' } as const;
  // Compare against the final combined timeline. Unrelated pre-existing overlaps are harmless.
  const schedule = [...calendar.filter((day) => !byNumber.has(day.dayNumber)), ...days].flatMap(
    (day) =>
      (day.activities ?? []).flatMap((activity) => {
        const span = interval(activity, day.dayNumber);
        return span ? [{ activity, ...span }] : [];
      })
  );
  for (const day of days) {
    day.overlap = day.activities.some((a) => {
      if (!timed.has(a)) return false;
      const span = interval(a, day.dayNumber);
      return (
        !!span && schedule.some((s) => s.activity !== a && s.start < span.end && span.start < s.end)
      );
    });
  }
  return { days, removed };
}
