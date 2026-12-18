import { z } from 'zod';

export const TRAVEL_MODES = ['walk', 'metro', 'bus', 'train', 'car', 'other'] as const;
export const travelTimeSchema = z.strictObject({
  mode: z.enum(TRAVEL_MODES),
  minutes: z.number().int().min(1).max(1440),
});
export type TravelTime = z.infer<typeof travelTimeSchema>;

/** An empty duration clears an estimate. Never parse decimals, exponents or partial values. */
export function parseTravelTime(minutes: string, mode: string) {
  const raw = minutes.trim();
  if (!raw) return null;
  const parsed = travelTimeSchema.safeParse({
    mode,
    minutes: /^\d{1,4}$/.test(raw) ? Number(raw) : NaN,
  });
  return parsed.success ? parsed.data : undefined;
}

export type TravelStop = {
  id: string;
  title: string;
  time: string | null;
  endTime: string | null;
  endDayOffset?: number | null;
  travelTime?: TravelTime | null;
};

export type Connection = {
  from?: string;
  travelTime: TravelTime | null;
  departure: string | null;
  previousDay: boolean;
  buffer: number | null;
  overlap: number;
};

const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
export const wallTime = (minute: number) =>
  String(Math.floor(minute / 60)).padStart(2, '0') + ':' + String(minute % 60).padStart(2, '0');

/**
 * Travel time is a reserve before this stop, not a routing estimate.
 * Compare adjacent timed stops with stable ties. A continuation is only the
 * predecessor of the first stop if its explicitly confirmed end is today.
 */
export function journeyConnections<T extends TravelStop>(
  activities: readonly T[],
  continuations: readonly { title: string; endTime: string | null; isEndDay: boolean }[] = []
) {
  const result = new Map<string, Connection>();
  const ordered = activities.filter((a) => !!a.time).sort((a, b) => a.time!.localeCompare(b.time!));
  const carried = continuations
    .filter((a) => !!a.endTime && a.isEndDay)
    .sort((a, b) => b.endTime!.localeCompare(a.endTime!))[0];
  let previous: TravelStop | undefined;
  for (const activity of ordered) {
    const time = minutes(activity.time!);
    const estimate = activity.travelTime ?? null;
    const departure = time - (estimate?.minutes ?? 0);
    let end = !previous && carried?.endTime ? minutes(carried.endTime) : null;
    if (previous?.endTime && previous.endDayOffset != null) {
      const absolute = minutes(previous.endTime) + previous.endDayOffset * 1440;
      if (previous.time && absolute >= minutes(previous.time)) end = absolute;
    }
    const overlap = end === null ? 0 : Math.max(0, end - time);
    if (estimate || overlap) {
      result.set(activity.id, {
        from: previous?.title ?? carried?.title,
        travelTime: estimate,
        departure: estimate ? wallTime((departure + 1440) % 1440) : null,
        previousDay: departure < 0,
        buffer: estimate && end !== null ? departure - end : null,
        overlap,
      });
    }
    previous = activity;
  }
  for (const stop of activities) {
    if (!stop.time && stop.travelTime)
      result.set(stop.id, {
        travelTime: stop.travelTime,
        departure: null,
        previousDay: false,
        buffer: null,
        overlap: 0,
      });
  }
  return result;
}
