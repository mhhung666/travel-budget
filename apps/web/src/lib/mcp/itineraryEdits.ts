import { z } from 'zod';
import { mongo } from 'mongoose';
import {
  clientRequestIdSchema,
  dateSchema,
  idSchema,
  itineraryActivityInput,
  travelTimeSchema,
  ticketSuggestionSchema,
  type TicketFields,
  type TravelTime,
} from '@travel-budget/contracts';
import { ITINERARY_WRITE_LIMITS as limits } from '@/lib/itineraryLimits';
import { dayNumberForDate } from '@/lib/itineraryDayTarget';
import { sortActivities } from '@/lib/itineraryActivities';
import type { LeanActivity } from '@/lib/itineraryRead';
import type { ExtraScope } from './access';
import { MAX_ATTACHMENTS_PER_ITEM, type StoredDraftAttachment } from './attachmentSchemas';
import {
  confirmationCodeSchema,
  ticketUploads,
  checkDayVersion,
  checkTiming,
  interval,
  revision,
  expectedDay,
  type CalendarDay,
  type DayDates,
} from './itineraryProposal';

import { mergeTicketSuggestion } from '../ticketDetails';
import { ticketId } from './itineraryTickets';
import { savedPlace, tripPlaceLookup } from './itineraryPlaces';
import { isLegType, sameEndpoint, transportText } from '@/lib/places/transport';
import { activityPlace, departurePlace, validPlacePair } from './placeSearch';
import type { Location } from '@/types/common/location';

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
    note: z
      .string()
      .max(limits.activityNoteCharacters)
      .describe('General notes only. Send booking codes and PNRs in confirmationCode.'),
    confirmationCode: confirmationCodeSchema,
  })
  .partial();
const add = fields.extend({
  kind: z.literal('add'),
  fromPlace: departurePlace.optional(),
  place: activityPlace.optional(),
  title: fields.shape.title.unwrap(),
  type: fields.shape.type.unwrap(),
  travelTime: travelTimeSchema.optional(),
  uploadIds: ticketUploads.optional(),
});
const update = fields.extend({
  kind: z.literal('update'),
  fromPlace: departurePlace.optional(),
  place: activityPlace.nullable().optional(),
  ...target,
  toDate: dateSchema.optional(),
  uploadIds: ticketUploads.optional(),
});
const deletion = z.strictObject({ kind: z.literal('delete'), ...target });
const removeAttachmentIds = z
  .array(z.string().regex(/^t_[\w-]{43}$/))
  .min(1)
  .max(MAX_ATTACHMENTS_PER_ITEM)
  .refine((ids) => new Set(ids).size === ids.length)
  .describe(
    'Web review required. Remove only these attachment IDs on this activity from get_itinerary(includeAttachments=true). Include uploadIds in this update for an atomic replacement.'
  );
const change = z.discriminatedUnion('kind', [
  add,
  update.extend({
    removeAttachmentIds: removeAttachmentIds.optional(),
    ticketDetails: ticketSuggestionSchema
      .describe(
        'Propose verified public flight, hotel, rental car, rail, attraction or restaurant facts for this activity. One official source per suggestion. Never include booking codes, personal terms, files or guesses. Requires Web review.'
      )
      .optional(),
  }),
  deletion,
]);
const directChange = z.discriminatedUnion('kind', [add, update, deletion]);
const edit = z.strictObject({
  date: dateSchema,
  expectedDay: expectedDay.nullable(),
  dayTitle: z.string().trim().min(1).max(limits.dayTitleCharacters).optional(),
  place: z
    .strictObject({
      id: z
        .string()
        .max(100)
        .regex(/^[a-z]+:[a-zA-Z0-9:-]+$/),
    })
    .nullable()
    .optional()
    .describe(
      'Set day.place with {id} for the overnight city or town from get_itinerary, clear with null, or omit to preserve. Pure transfers stay blank. No airports, districts, POIs, coordinates or free text.'
    ),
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
    const removals = ticketRemovalIds({ edits });
    return (
      edits.every((day) => day.changes.every((c) => c.kind === 'delete' || validPlacePair(c))) &&
      new Set(removals).size === removals.length &&
      new Set(edits.map((d) => d.date)).size === edits.length &&
      edits.reduce((sum, d) => sum + d.changes.length, 0) <= limits.totalActivities &&
      new Set(uploadIds).size === uploadIds.length
    );
  });
export const directItineraryEditsSchema = itineraryEditsSchema.safeExtend({
  edits: z
    .array(
      edit.extend({
        changes: z
          .array(directChange)
          .max(2 * limits.activitiesPerDay)
          .default([]),
      })
    )
    .min(1)
    .max(limits.days),
});
export type ItineraryEdits = z.infer<typeof itineraryEditsSchema>;
export type EditDay = ItineraryEdits['edits'][number];
export type EditLabel = {
  id: string;
  title: string;
  time: string | null;
  travelTime?: TravelTime;
  ticketFields?: TicketFields;
  previousPlace?: string;
};

export function hasTicketSuggestions(input: ItineraryEdits) {
  return input.edits.some((d) => d.changes.some((c) => c.kind === 'update' && c.ticketDetails));
}

export function editUploadIds(input: ItineraryEdits): string[] {
  return input.edits.flatMap((day) =>
    day.changes.flatMap((c) => (c.kind === 'delete' ? [] : (c.uploadIds ?? [])))
  );
}
export function ticketRemovalIds(input: { edits: z.infer<typeof edit>[] }) {
  return input.edits.flatMap((day) =>
    day.changes.flatMap((c) => (c.kind === 'update' ? (c.removeAttachmentIds ?? []) : []))
  );
}
export function editScope(input: ItineraryEdits) {
  return input.edits.some((day) => day.changes.some((c) => c.kind === 'delete'))
    ? ('itinerary:delete' as const)
    : ('itinerary:edit' as const);
}
export function editScopes(input: ItineraryEdits): ExtraScope[] {
  const scopes: ExtraScope[] = [editScope(input)];
  if (
    input.edits.some((day) =>
      day.changes.some(
        (c) => c.kind !== 'delete' && (c.place !== undefined || c.fromPlace !== undefined)
      )
    )
  )
    scopes.push('itinerary:places:write');
  if (editUploadIds(input).length) scopes.push('itinerary:attach');
  if (ticketRemovalIds(input).length)
    scopes.push('itinerary:attachments:read', 'itinerary:attachments:remove');
  if (
    input.edits.some((d) =>
      d.changes.some((c) => c.kind !== 'delete' && c.confirmationCode !== undefined)
    )
  )
    scopes.push('itinerary:confirmation:write');
  return scopes;
}

// The review can change proposed text, never targets, dates, versions or operation kinds.
export function reviewedEdits(input: ItineraryEdits, form: FormData) {
  const result = structuredClone(input);
  const field = (key: string) => (form.getAll(key).length === 1 ? form.get(key) : null);
  for (const [i, day] of result.edits.entries()) {
    if (day.dayTitle !== undefined) Object.assign(day, { dayTitle: field('dayTitle:' + i) });
    const skipped = new Set<string>();
    for (const [j, item] of day.changes.entries()) {
      if (item.kind === 'delete') continue;
      if (item.kind === 'update' && item.ticketDetails) {
        // The browser can opt out or correct an offered value. It cannot add
        // keys, swap a source, change the booking kind, or choose new targets.
        const values: Record<string, string> = {};
        for (const key of Object.keys(item.ticketDetails.fields)) {
          const suffix = ':' + i + ':' + j + ':' + key;
          if (!form.has('takeTicket' + suffix)) continue;
          const value = field('ticketValue' + suffix);
          if (field('takeTicket' + suffix) !== 'on' || typeof value !== 'string') return;
          values[key] = value;
        }
        if (Object.keys(values).length) Object.assign(item.ticketDetails, { fields: values });
        else {
          delete item.ticketDetails;
          if (
            Object.keys(item).every((k) =>
              ['kind', 'activityId', 'expectedActivityRevision'].includes(k)
            )
          )
            skipped.add(item.activityId);
        }
      }
      if (
        item.kind === 'add' &&
        isLegType(item.type) &&
        !item.place &&
        item.locationName === undefined
      )
        Object.assign(item, { locationName: field('locationName:' + i + ':' + j) });
      for (const key of ['title', 'locationName', 'note', 'confirmationCode'] as const) {
        if (item[key] !== undefined) Object.assign(item, { [key]: field(key + ':' + i + ':' + j) });
      }
    }
    day.changes = day.changes.filter((c) => c.kind !== 'update' || !skipped.has(c.activityId));
  }
  if (
    hasTicketSuggestions(input) &&
    !result.edits.some(
      (day) => day.changes.length || day.dayTitle || day.order || day.place !== undefined
    )
  )
    return;
  return itineraryEditsSchema.safeParse(result).data;
}

export type EditSource = CalendarDay & {
  title?: string;
  updatedAt?: Date;
  location?: Location | null;
};
export type EditContext = DayDates & {
  destinationLocation?: Location | null;
  points?: ReadonlyMap<string, Location>;
};
export type PlannedDay = {
  edit: EditDay;
  source?: EditSource;
  location?: Location | null;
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
  dates: EditContext,
  calendar: EditSource[],
  resolvedUploads?: { actorId: string; byId: Map<string, StoredDraftAttachment> },
  grantId?: string,
  original?: ItineraryEdits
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
  const findPlace = input.edits.some((e) => e.place)
    ? tripPlaceLookup(calendar, dates.destinationLocation)
    : undefined;
  const byDate = new Map<string, PlannedDay>();
  const byNumber = new Map<number, PlannedDay>();
  for (const edit of input.edits) {
    const dayNumber = dayNumberForDate(input.expectedStartDate, edit.date);
    const source = calendar.find((d) => d.dayNumber === dayNumber);
    const error = checkDayVersion(edit, dates, source);
    if (error) return { error };
    if (!source && !edit.dayTitle) return invalid;
    let location: Location | null | undefined;
    if (edit.place === null && source?.location) location = null;
    if (edit.place && edit.place.id !== savedPlace(source?.location)?.id) {
      location = findPlace?.(edit.place.id);
      if (!location) return invalid;
    }
    const day = {
      edit,
      ...(location !== undefined && { location }),
      dayNumber,
      source,
      activities: [...(source?.activities ?? [])],
      overlap: false,
      changed: location !== undefined || (!!edit.dayTitle && edit.dayTitle !== source?.title),
    };
    byDate.set(edit.date, day);
    byNumber.set(dayNumber, day);
  }
  const seen = new Set<string>();
  const removed: LeanActivity[] = [];
  const detachedKeys: string[] = [];
  const timed = new Set<LeanActivity>();
  for (const day of byDate.values()) {
    for (const item of day.edit.changes) {
      if (item.kind === 'add') {
        const { kind: _, uploadIds, place, fromPlace, locationName, ...fields } = item;
        const point = place && dates.points?.get(place.id);
        const fromLocation = fromPlace && dates.points?.get(fromPlace.id);
        if ((place && !point) || (fromPlace && !fromLocation)) return stale;
        if (!validPlacePair(item) || sameEndpoint(fromLocation, point)) return invalid;
        const addedDocs = resolveAttachmentDocs(uploadIds);
        if (addedDocs.some((d) => d === null)) return invalid;
        const activity = {
          _id: new mongo.ObjectId(),
          revision: 0,
          time: null,
          endTime: null,
          endDayOffset: null,
          ...(fromLocation && { fromLocation }),
          location: point ?? null,
          locationName: transportText(locationName ?? '', fields.type),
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
        removeAttachmentIds,
        ticketDetails,
        fromPlace,
        place,
        ...patch
      } = item;
      const destination = toDate ? byDate.get(toDate) : day;
      if (
        !destination ||
        (toDate && destination === day) ||
        (!toDate &&
          place === undefined &&
          travelTime === undefined &&
          !ticketDetails &&
          !Object.keys(patch).length &&
          !uploadIds?.length &&
          !removeAttachmentIds?.length)
      )
        return invalid;
      const remainingIds = new Set(removeAttachmentIds);
      if (
        remainingIds.size &&
        new Set(source.attachments?.map((file) => file.key)).size !==
          (source.attachments?.length ?? 0)
      )
        return stale;
      const existingAttachments = (source.attachments ?? []).filter((file) => {
        if (!grantId || !remainingIds.size) return true;
        const id = ticketId(grantId, input.tripId, item.activityId, file.key);
        if (!id || !remainingIds.delete(id)) return true;
        detachedKeys.push(file.key);
        return false;
      });
      if (remainingIds.size) return stale;
      if (existingAttachments.length + (uploadIds?.length ?? 0) > MAX_ATTACHMENTS_PER_ITEM)
        return { error: 'ATTACHMENT_LIMIT' } as const;
      const addedDocs = resolveAttachmentDocs(uploadIds);
      if (addedDocs.some((d) => d === null)) return invalid;
      let details;
      if (ticketDetails) {
        const offered = original?.edits
          .find((d) => d.date === day.edit.date)
          ?.changes.find((c) => c.kind === 'update' && c.activityId === item.activityId);
        details = mergeTicketSuggestion(
          source.ticketDetails,
          ticketDetails,
          destination.edit.date,
          offered?.kind === 'update' ? offered.ticketDetails : undefined
        );
        if (!details) return invalid;
      }
      const activity = {
        ...source,
        ...patch,
        ...(details ? { ticketDetails: details } : {}),
        ...(uploadIds?.length || removeAttachmentIds?.length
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
      if (!validPlacePair({ ...item, type: activity.type })) return invalid;
      if (place !== undefined || patch.locationName !== undefined || !isLegType(activity.type))
        delete activity.fromLocation;
      if (place !== undefined) {
        const point = place && dates.points?.get(place.id);
        const origin = fromPlace && dates.points?.get(fromPlace.id);
        if ((place && !point) || (fromPlace && !origin)) return stale;
        if (sameEndpoint(origin, point)) return invalid;
        if (origin) activity.fromLocation = origin;
        activity.location = point ?? null;
        activity.locationName = '';
      } else if (patch.locationName !== undefined) {
        activity.location = null;
        activity.locationName = transportText(patch.locationName, activity.type);
      }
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
  return { days, removed, detachedKeys };
}
