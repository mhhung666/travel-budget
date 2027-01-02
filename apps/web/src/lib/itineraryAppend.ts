import {
  activityCapacityFilter,
  ITINERARY_WRITE_LIMITS,
  type ItineraryAppendActivityType,
} from '@/lib/itineraryLimits';
import { dayNumberForDate } from '@/lib/itineraryDayTarget';
import { createHash } from 'node:crypto';
import { rebindAutoPhotosInTransaction } from '@/lib/photoItineraryTransaction';
import { ItineraryDay } from '@/models';
import type { TravelTime } from '@travel-budget/contracts';
import { activitySchema } from '@/lib/validation';
import { transportText } from './places/transport';
import { resolveLocation } from '@/lib/places/resolve';
import type { Location } from '@/types/common/location';
import mongoose from 'mongoose';

type AppendOptions = () => { session: mongoose.mongo.ClientSession };

export type ItineraryImportDayStatus = 'success' | 'already_imported' | 'failed';
export type ItineraryImportDayErrorCode =
  | 'FORBIDDEN'
  | 'TRIP_DATES_REQUIRED'
  | 'MISSING_DATE'
  | 'DATE_OUTSIDE_TRIP'
  | 'MISSING_DAY_TITLE'
  | 'ACTIVITY_LIMIT'
  | 'VALIDATION_ERROR'
  | 'INTERNAL_ERROR';

export type ItineraryImportDayResult = {
  date: string;
  status: ItineraryImportDayStatus;
  addedActivities: number;
  errorCode?: ItineraryImportDayErrorCode;
};

export type ItineraryAppendActivity = {
  time?: string;
  endTime?: string;
  endDayOffset?: number | null;
  title: string;
  type: ItineraryAppendActivityType;
  locationName?: string;
  fromLocation?: Location;
  location?: Location;
  travelTime?: TravelTime;
  note?: string;
  confirmationCode?: string;
};

export type ItineraryAppendDay = {
  date?: string;
  title?: string;
  content?: string;
  activities: Array<ItineraryAppendActivity & { attachments?: ActivityAttachment[] }>;
};

type ExistingDay = {
  _id: unknown;
  appliedImportKeys?: string[];
  activities?: unknown[];
};
type ActivityAttachment = {
  key: string;
  contentType: string;
  size: number;
  uploadedBy: string;
  uploadedAt: Date;
};
type ImportActivityWithAttachments = ItineraryAppendActivity & {
  attachments?: ActivityAttachment[];
};

function importKey(tripId: string, operationId: string, date: string): string {
  return createHash('sha256').update(`${tripId}:${operationId}:${date}`).digest('hex');
}

function activityStorage(activity: ImportActivityWithAttachments): Record<string, unknown> {
  const validated = activitySchema.parse({
    time: activity.time ?? null,
    end_time: activity.endTime ?? null,
    end_day_offset: activity.endDayOffset ?? null,
    travel_time: activity.travelTime,
    title: activity.title,
    type: activity.type,
    from_location: activity.fromLocation,
    location: activity.location ?? null,
    location_name: activity.locationName ?? '',
    note: activity.note ?? '',
    confirmation_code: activity.confirmationCode ?? '',
    attachments: [],
  });
  return {
    time: validated.time,
    endTime: validated.end_time,
    endDayOffset: validated.end_day_offset,
    ...(validated.travel_time && { travelTime: validated.travel_time }),
    title: validated.title,
    type: validated.type,
    ...(validated.from_location && { fromLocation: resolveLocation(validated.from_location) }),
    location: resolveLocation(validated.location),
    locationName: validated.location ? '' : transportText(validated.location_name, validated.type),
    note: validated.note,
    confirmationCode: validated.confirmation_code,
    attachments: activity.attachments ?? [],
  };
}

export function failed(
  date: string,
  errorCode: ItineraryImportDayErrorCode
): ItineraryImportDayResult {
  return { date, status: 'failed', addedActivities: 0, errorCode };
}

async function appendToExistingDay(
  input: {
    tripId: string;
    dayNumber: number;
    date: string;
    key: string;
    activities: Record<string, unknown>[];
  },
  options: AppendOptions
): Promise<ItineraryImportDayResult> {
  const current = await ItineraryDay.findOne(
    { trip: input.tripId, dayNumber: input.dayNumber },
    null,
    options()
  )
    .select('_id activities appliedImportKeys')
    .lean<ExistingDay | null>();
  if (!current) return failed(input.date, 'INTERNAL_ERROR');
  if ((current.appliedImportKeys ?? []).includes(input.key)) {
    return { date: input.date, status: 'already_imported', addedActivities: 0 };
  }

  const maximumExisting = ITINERARY_WRITE_LIMITS.activitiesPerDay - input.activities.length;
  if (maximumExisting < 0 || (current.activities?.length ?? 0) > maximumExisting) {
    return failed(input.date, 'ACTIVITY_LIMIT');
  }

  const updated = await ItineraryDay.findOneAndUpdate(
    {
      _id: current._id,
      trip: input.tripId,
      appliedImportKeys: { $ne: input.key },
      ...activityCapacityFilter(input.activities.length),
    },
    {
      $inc: { revision: 1 },
      $push: { activities: { $each: input.activities } },
      $addToSet: { appliedImportKeys: input.key },
    },
    { returnDocument: 'after', ...options() }
  ).lean<ExistingDay | null>();

  if (updated) {
    return {
      date: input.date,
      status: 'success',
      addedActivities: input.activities.length,
    };
  }

  const raced = await ItineraryDay.findOne(
    { _id: current._id, trip: input.tripId },
    null,
    options()
  )
    .select('activities appliedImportKeys')
    .lean<ExistingDay | null>();
  if ((raced?.appliedImportKeys ?? []).includes(input.key)) {
    return { date: input.date, status: 'already_imported', addedActivities: 0 };
  }
  return failed(input.date, 'ACTIVITY_LIMIT');
}

async function applyDay(
  input: {
    tripId: string;
    operationId: string;
    startDate: string;
    endDate: string | null;
    day: ItineraryAppendDay;
    session: mongoose.mongo.ClientSession;
  },
  options: AppendOptions
): Promise<ItineraryImportDayResult> {
  const date = input.day.date;
  if (!date) return failed('', 'MISSING_DATE');
  if (date < input.startDate || (input.endDate && date > input.endDate)) {
    return failed(date, 'DATE_OUTSIDE_TRIP');
  }
  if (input.day.activities.length > ITINERARY_WRITE_LIMITS.activitiesPerDay) {
    return failed(date, 'ACTIVITY_LIMIT');
  }

  let activities: Record<string, unknown>[];
  try {
    activities = input.day.activities.map(activityStorage);
  } catch {
    return failed(date, 'VALIDATION_ERROR');
  }

  const dayNumber = dayNumberForDate(input.startDate, date);
  const key = importKey(input.tripId, input.operationId, date);
  const existing = await ItineraryDay.findOne({ trip: input.tripId, dayNumber }, null, options())
    .select('_id')
    .lean<{ _id: unknown } | null>();
  if (existing) {
    return appendToExistingDay(
      {
        tripId: input.tripId,
        dayNumber,
        date,
        key,
        activities,
      },
      options
    );
  }
  if (!input.day.title?.trim()) return failed(date, 'MISSING_DAY_TITLE');

  await ItineraryDay.insertMany(
    [
      {
        trip: input.tripId,
        dayNumber,
        title: input.day.title,
        content: input.day.content ?? '',
        location: null,
        activities,
        appliedImportKeys: [key],
      },
    ],
    options()
  );
  return { date, status: 'success', addedActivities: activities.length };
}

export async function appendImportDay(
  db: mongoose.mongo.Db,
  input: Parameters<typeof applyDay>[0],
  parent: { startDate?: Date; endDate?: Date },
  options: AppendOptions = () => ({ session: input.session })
) {
  const result = await applyDay(input, options);
  if (result.status === 'success') {
    await rebindAutoPhotosInTransaction(
      db,
      input.session,
      new mongoose.mongo.ObjectId(input.tripId),
      parent,
      new Date(),
      options
    );
  }
  return result;
}
