import { z } from 'zod';
import { travelTimeSchema, journeyConnections } from './travelTime.ts';
import { dateSchema, idSchema, ledgerSchema, MAX_EXPENSE_DESCRIPTION } from './primitives.ts';

// Member-only itinerary reader. No attachment keys/URLs or public-share fallback.
export const itineraryLocationSchema = z.object({
  name: z.string(),
  names: z.record(z.string(), z.string()).optional(),
  display_name: z.string(),
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
  country: z.string().optional(),
  country_code: z.string().optional(),
});
/** Signed local-calendar day difference, never inferred from clock order. */
export const MAX_ITINERARY_END_DAY_OFFSET = 3650;
export const itineraryEndDayOffsetSchema = z
  .number()
  .int()
  .min(-MAX_ITINERARY_END_DAY_OFFSET)
  .max(MAX_ITINERARY_END_DAY_OFFSET)
  .nullable();

/** Pure date-only semantics shared by both clients. No timezone or duration inference. */
export function itineraryActivityTiming(input: {
  startDate: string | null;
  dayNumber: number;
  time: string | null;
  endTime: string | null;
  endDayOffset?: number | null;
}) {
  const offset = itineraryEndDayOffsetSchema.parse(input.endDayOffset ?? null);
  if (!Number.isInteger(input.dayNumber) || input.dayNumber < 1 || input.dayNumber > 3650)
    throw new Error('Invalid itinerary day');
  const start = input.startDate === null ? null : dateSchema.parse(input.startDate);
  const dateAt = (day: number): string | null => {
    if (start === null) return null;
    const date = new Date(`${start}T00:00:00.000Z`);
    date.setUTCDate(date.getUTCDate() + day - 1);
    return dateSchema.parse(date.toISOString().slice(0, 10));
  };
  const endDayNumber = offset === null ? null : input.dayNumber + offset;
  return {
    startDate: dateAt(input.dayNumber),
    endDate: endDayNumber === null ? null : dateAt(endDayNumber),
    endDayNumber,
    endDayOffset: offset,
    endDateUnconfirmed: offset === null,
    // Only a warning about missing information; never automatically choose tomorrow.
    needsEndDateConfirmation:
      offset === null && !!input.time && !!input.endTime && input.endTime < input.time,
    forwardCrossDay: offset !== null && offset > 0,
  };
}

export const itineraryActivitySchema = z.object({
  id: idSchema,
  title: z.string(),
  type: z.enum([
    'sightseeing',
    'food',
    'flight',
    'ground_transport',
    'transport',
    'accommodation',
    'shopping',
    'activity',
    'other',
  ]),
  time: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
    .nullable(),
  endDayOffset: itineraryEndDayOffsetSchema.optional(),
  travelTime: travelTimeSchema.optional(),
  endTime: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
    .nullable(),
  location: itineraryLocationSchema.nullable(),
  locationName: z.string(),
  note: z.string(),
  confirmationCode: z.string(),
  // Member reader only. No attachment keys, file names or signed URLs.
  hasTicket: z.literal(true).optional(),
});
export const itineraryDaySchema = z.object({
  id: idSchema,
  dayNumber: z.number().int().positive(),
  date: dateSchema.nullable(),
  outsideTripRange: z.boolean(),
  title: z.string(),
  content: z.string(),
  location: itineraryLocationSchema.nullable(),
  activities: z.array(itineraryActivitySchema),
});
// Only the member reader includes these. The edit context and public itinerary stay separate.
export const activityExpensesSchema = z.object({
  ledger: ledgerSchema,
  days: z.array(z.object({ dayId: idSchema, total: z.number().nonnegative() })).optional(),
  groups: z.array(
    z.object({
      activityId: idSchema,
      myShare: z.number().nonnegative().optional(),
      total: z.number().nonnegative(),
      items: z.array(
        z.object({
          id: idSchema,
          date: dateSchema,
          description: z.string(),
          amount: z.number().nonnegative(),
        })
      ),
    })
  ),
});
export type ActivityExpenses = z.infer<typeof activityExpensesSchema>;
export type ActivityExpenseGroup = ActivityExpenses['groups'][number];

export function activityExpenseDefaults(
  day: { id: string; date: string | null },
  activity: Pick<ItineraryActivity, 'id' | 'title' | 'type'>
) {
  const category = (
    {
      food: 'food',
      shopping: 'shopping',
      accommodation: 'accommodation',
      flight: 'transportation',
      transport: 'transportation',
      ground_transport: 'transportation',
      sightseeing: 'tickets',
      activity: 'entertainment',
      other: 'other',
    } as const
  )[activity.type];
  return {
    link: { dayId: day.id, activityId: activity.id },
    date: day.date,
    description: activity.title
      .trim()
      .slice(0, MAX_EXPENSE_DESCRIPTION)
      .replace(/[\uD800-\uDBFF]$/, ''),
    category,
  };
}
export type ActivityExpenseDefaults = ReturnType<typeof activityExpenseDefaults>;

export const itinerarySchema = z.object({
  activityExpenses: activityExpensesSchema.optional(),
  tripId: idSchema,
  startDate: dateSchema.nullable(),
  endDate: dateSchema.nullable(),
  days: z.array(itineraryDaySchema),
});
export type Itinerary = z.infer<typeof itinerarySchema>;
export type ItineraryDay = z.infer<typeof itineraryDaySchema>;
export type ItineraryActivity = z.infer<typeof itineraryActivitySchema>;
export type ItineraryLocation = z.infer<typeof itineraryLocationSchema>;

type TodayActivity = Pick<
  ItineraryActivity,
  | 'id'
  | 'time'
  | 'title'
  | 'endTime'
  | 'endDayOffset'
  | 'confirmationCode'
  | 'hasTicket'
  | 'travelTime'
>;
export type TodayEntry<T extends TodayActivity = TodayActivity> = {
  activity: T;
  dayId: string;
  dayNumber: number;
  continuation: boolean;
  state: 'past' | 'active' | 'next' | 'untimed';
};

// The viewer supplies a local calendar date and wall time. UTC is used only to
// subtract day numbers, so daylight-saving changes never shift the itinerary.
export function todayItinerary<T extends TodayActivity>(
  trip: {
    startDate: string | null;
    endDate: string | null;
    days: readonly { id: string; dayNumber: number; activities: readonly T[] }[];
  },
  date: string,
  time: string
) {
  const { startDate, endDate, days } = trip;
  if (!startDate || !endDate || date < startDate || date > endDate) return null;
  const ordinal = (value: string) => Date.parse(value.slice(0, 10) + 'T00:00:00Z') / 86400000;
  const dayNumber = ordinal(date) - ordinal(startDate) + 1;
  const lastDay = ordinal(endDate) - ordinal(startDate) + 1;
  if (!Number.isInteger(dayNumber) || !Number.isInteger(lastDay)) return null;
  const today = days.find((d) => d.dayNumber === dayNumber);
  const schedule: TodayEntry<T>[] = [];
  const tickets: TodayEntry<T>[] = [];
  for (const day of [...days].sort((a, b) => a.dayNumber - b.dayNumber)) {
    if (day.dayNumber > lastDay) continue;
    const earlier = day.dayNumber < dayNumber;
    const later = day.dayNumber > dayNumber;
    for (const activity of [...day.activities].sort((a, b) =>
      (a.time ?? '99:99').localeCompare(b.time ?? '99:99')
    )) {
      // Only explicit positive offsets can carry an activity into another day.
      const offset = activity.endDayOffset;
      const end = offset == null ? null : day.dayNumber + offset;
      if (earlier && (!today || end === null || end < dayNumber)) continue;
      const continuing =
        end !== null &&
        (end > dayNumber ||
          (end === dayNumber && (activity.endTime ? activity.endTime >= time : earlier)));
      const entry: TodayEntry<T> = {
        activity,
        dayId: day.id,
        dayNumber: day.dayNumber,
        continuation: earlier,
        state: earlier
          ? continuing
            ? 'active'
            : 'past'
          : !activity.time
            ? 'untimed'
            : later || activity.time >= time
              ? 'next'
              : continuing
                ? 'active'
                : 'past',
      };
      if (!later) schedule.push(entry);
      if (entry.state !== 'past' && (activity.hasTicket || activity.confirmationCode.trim()))
        tickets.push(entry);
    }
  }
  const next = schedule.find((item) => item.state === 'next');
  const active = schedule.find((item) => item.state === 'active');
  const untimed = schedule.find((item) => item.state === 'untimed');
  const connections = journeyConnections(
    today?.activities ?? [],
    schedule
      .filter((row) => row.continuation)
      .map(({ activity, dayNumber: source }) => ({
        title: activity.title,
        endTime: activity.endTime,
        isEndDay: source + (activity.endDayOffset ?? 0) === dayNumber,
      }))
  );
  return { dayNumber, dayId: today?.id, schedule, next, active, untimed, tickets, connections };
}

// Both inputs are already in the same ledger unit. Keep a zero budget distinct from missing.
export function remainingTripBudget(total: number | null, mySpent: number) {
  return total === null ? null : (Math.round(total * 100) - Math.round(mySpent * 100)) / 100;
}

export type ItineraryContinuationSource = {
  id: string;
  dayNumber: number;
  activities: readonly {
    id: string;
    title: string;
    type: string;
    endDayOffset?: number | null;
    endTime: string | null;
  }[];
};
export type ItineraryContinuation = {
  sourceDayId: string;
  sourceDayNumber: number;
  activityId: string;
  title: string;
  type: string;
  isEndDay: boolean;
  endTime: string | null;
};

/** View-only projections onto existing days. Never copy private fields or create activity rows. */
export function itineraryContinuations(days: readonly ItineraryContinuationSource[]) {
  const result = new Map<string, ItineraryContinuation[]>();
  const destinations = [...days].sort((a, b) => a.dayNumber - b.dayNumber);
  for (const day of destinations) result.set(day.id, []);
  for (const [sourceIndex, source] of destinations.entries()) {
    for (const activity of source.activities) {
      const offset = activity.endDayOffset;
      if (
        offset == null ||
        !Number.isInteger(offset) ||
        offset <= 0 ||
        offset > MAX_ITINERARY_END_DAY_OFFSET
      )
        continue;
      const endDay = source.dayNumber + offset;
      for (let i = sourceIndex + 1; i < destinations.length; i++) {
        const target = destinations[i];
        if (target.dayNumber <= source.dayNumber) continue;
        if (target.dayNumber > endDay) break;
        result.get(target.id)!.push({
          sourceDayId: source.id,
          sourceDayNumber: source.dayNumber,
          activityId: activity.id,
          title: activity.title,
          type: activity.type,
          isEndDay: target.dayNumber === endDay,
          endTime: activity.endTime,
        });
      }
    }
  }
  // Stable ties retain source day and original activity order, never the row's display sort.
  for (const hints of result.values()) {
    hints.sort((a, b) => {
      if (a.endTime && b.endTime) return a.endTime.localeCompare(b.endTime);
      return a.endTime ? -1 : b.endTime ? 1 : 0;
    });
  }
  return result;
}

// Online itinerary maintenance: freeze one confirmed command and UUID before sending.
const itineraryRevisionSchema = z
  .number()
  .int()
  .min(0)
  .max(Number.MAX_SAFE_INTEGER - 1);
const itineraryCalendarDate = dateSchema.refine((v) => {
  const d = new Date(`${v}T00:00:00.000Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
});
export const itineraryDayTargetInput = z.union([
  z
    .object({
      date: itineraryCalendarDate,
      expected_start_date: itineraryCalendarDate,
      expected_end_date: itineraryCalendarDate.nullable(),
    })
    .strict(),
  z
    .object({
      day_number: z.number().int().min(1).max(3650),
      expected_start_date: z.null(),
      expected_end_date: itineraryCalendarDate.nullable(),
    })
    .strict(),
]);
const itineraryWriteLocation = itineraryLocationSchema.strict();
export const itineraryActivityInput = z
  .object({
    title: z.string().trim().min(1).max(1000),
    type: itineraryActivitySchema.shape.type,
    time: itineraryActivitySchema.shape.time,
    endTime: itineraryActivitySchema.shape.endTime,
    travelTime: travelTimeSchema.nullable().optional(),
    // Do not default: omission must survive persisted payload decoding and UUID hashing.
    endDayOffset: itineraryEndDayOffsetSchema.optional(),
    location: itineraryWriteLocation.nullable(),
    locationName: z.string().trim().max(300),
    note: z.string().max(50000),
    confirmationCode: z.string().max(1000),
  })
  .strict();
const itineraryCommandBase = z.object({ client_request_id: z.string().uuid() });
const itineraryDayFields = {
  title: z.string().trim().min(1).max(1000),
  content: z.string().max(50000),
  location: itineraryWriteLocation.nullable(),
};
export const itineraryWriteInput = z.discriminatedUnion('operation', [
  itineraryCommandBase
    .extend({
      operation: z.literal('day.create'),
      ...itineraryDayFields,
      target: itineraryDayTargetInput,
    })
    .strict(),
  itineraryCommandBase
    .extend({
      operation: z.literal('day.update'),
      dayId: idSchema,
      expected_revision: itineraryRevisionSchema,
      ...itineraryDayFields,
      target: itineraryDayTargetInput.optional(),
    })
    .strict(),
  itineraryCommandBase
    .extend({
      operation: z.literal('day.delete'),
      dayId: idSchema,
      expected_revision: itineraryRevisionSchema,
      expected_impact_revision: z.string().regex(/^[a-f0-9]{64}$/),
    })
    .strict(),
  itineraryCommandBase
    .extend({
      operation: z.literal('activity.create'),
      dayId: idSchema,
      activity: itineraryActivityInput,
    })
    .strict(),
  itineraryCommandBase
    .extend({
      operation: z.literal('activity.update'),
      dayId: idSchema,
      activityId: idSchema,
      expected_activity_revision: itineraryRevisionSchema,
      activity: itineraryActivityInput,
    })
    .strict(),
  itineraryCommandBase
    .extend({
      operation: z.literal('activity.delete'),
      dayId: idSchema,
      activityId: idSchema,
      expected_activity_revision: itineraryRevisionSchema,
    })
    .strict(),
]);
export const itineraryWriteRejectionSchema = z.enum([
  'CONFLICT',
  'NOT_FOUND',
  'FORBIDDEN',
  'VALIDATION_ERROR',
  'ACTIVITY_LIMIT',
  'TRIP_DATES_CHANGED',
  'DAY_ALREADY_EXISTS',
  'DATE_OUTSIDE_TRIP',
  'TRIP_START_DATE_REQUIRED',
  'DELETE_IMPACT_CHANGED',
]);
const itineraryOperationSchema = z.enum([
  'day.create',
  'day.update',
  'day.delete',
  'activity.create',
  'activity.update',
  'activity.delete',
]);
const itineraryTerminalBase = z.object({
  client_request_id: z.string().uuid(),
  tripId: idSchema,
  operation: itineraryOperationSchema,
});
export const itineraryWriteStateSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('not_found') }).strict(),
  itineraryTerminalBase
    .extend({
      status: z.literal('committed'),
      result: z
        .object({
          dayId: idSchema,
          dayRevision: itineraryRevisionSchema.nullable(),
          activityId: idSchema.nullable(),
          activityRevision: itineraryRevisionSchema.nullable(),
          deleted: z.boolean(),
        })
        .strict(),
    })
    .strict(),
  itineraryTerminalBase
    .extend({ status: z.literal('rejected'), code: itineraryWriteRejectionSchema })
    .strict(),
]);
export const itineraryDeleteImpactSchema = z.object({
  activityCount: z.number().int().nonnegative(),
  attachmentCount: z.number().int().nonnegative(),
  expenseCount: z.number().int().nonnegative(),
  photoCount: z.number().int().nonnegative(),
  revision: z.string().regex(/^[a-f0-9]{64}$/),
});
export const itineraryEditContextSchema = itinerarySchema.omit({ activityExpenses: true }).extend({
  capabilities: z
    .object({
      activityEndDayOffset: z.literal(true),
      activityTravelTime: z.literal(true).optional(),
    })
    .optional(),
  days: z.array(
    itineraryDaySchema.extend({
      revision: itineraryRevisionSchema,
      deleteImpact: itineraryDeleteImpactSchema,
      activities: z.array(itineraryActivitySchema.extend({ revision: itineraryRevisionSchema })),
    })
  ),
});
export type ItineraryWriteInput = z.infer<typeof itineraryWriteInput>;
export type ItineraryWriteState = z.infer<typeof itineraryWriteStateSchema>;
export type ItineraryEditContext = z.infer<typeof itineraryEditContextSchema>;

/** Same-day batches are independent of the six persisted single-item commands. */
export const activityDeletionTargetsSchema = z
  .array(
    z
      .object({
        activityId: idSchema,
        expectedRevision: itineraryRevisionSchema,
      })
      .strict()
  )
  .min(1)
  .max(15)
  .refine(
    (targets) => new Set(targets.map((t) => t.activityId.toLowerCase())).size === targets.length,
    'Duplicate activity IDs'
  );
export const activityDeletionPreviewInput = z
  .object({
    // Opt in: pre-CD0 App preview decoders are strict and reject new target fields.
    includeEndDayOffset: z.literal(true).optional(),
    dayId: idSchema,
    targets: activityDeletionTargetsSchema,
  })
  .strict();
export const activityDeletionPreviewSchema = z
  .object({
    tripId: idSchema,
    dayId: idSchema,
    dayNumber: z.number().int().positive(),
    title: z.string(),
    date: dateSchema.nullable(),
    targets: z
      .array(
        z
          .object({
            activityId: idSchema,
            revision: itineraryRevisionSchema,
            title: z.string(),
            time: itineraryActivitySchema.shape.time,
            endTime: itineraryActivitySchema.shape.endTime,
            endDayOffset: itineraryEndDayOffsetSchema.optional(),
            locationName: z.string(),
          })
          .strict()
      )
      .max(15),
    missingIds: z.array(idSchema).max(15),
    changedIds: z.array(idSchema).max(15),
    contextRevision: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict();
export const activityDeletionInput = activityDeletionPreviewInput
  .extend({
    client_request_id: z.string().uuid(),
    expectedContextRevision: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict();
const activityDeletionTerminal = z.object({
  client_request_id: z.string().uuid(),
  tripId: idSchema,
  operation: z.literal('activities.delete'),
});
export const activityDeletionStateSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('not_found') }).strict(),
  activityDeletionTerminal
    .extend({
      status: z.literal('committed'),
      result: z
        .object({
          dayId: idSchema,
          activityIds: z.array(idSchema).min(1).max(15),
          count: z.number().int().min(1).max(15),
        })
        .strict(),
    })
    .strict(),
  activityDeletionTerminal
    .extend({
      status: z.literal('rejected'),
      code: z.enum(['CONFLICT', 'NOT_FOUND', 'FORBIDDEN', 'VALIDATION_ERROR']),
    })
    .strict(),
]);
export type ActivityDeletionPreviewInput = z.infer<typeof activityDeletionPreviewInput>;
export type ActivityDeletionPreview = z.infer<typeof activityDeletionPreviewSchema>;
export type ActivityDeletionInput = z.infer<typeof activityDeletionInput>;
export type ActivityDeletionState = z.infer<typeof activityDeletionStateSchema>;
