import { z } from 'zod';
import { dateSchema, idSchema } from './primitives.ts';

export const travelMapQuery = z.strictObject({ date: dateSchema });
const locationName = z.string().optional();
const mapStopSchema = z.strictObject({
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
  name: z.string(),
  names: z
    .strictObject({ zh: locationName, 'zh-CN': locationName, en: locationName, jp: locationName })
    .optional(),
  countryCode: z
    .string()
    .regex(/^[A-Z]{2}$/)
    .optional(),
  // The destination itself has zero days. Repeated days do not increase the trip count.
  days: z.number().int().nonnegative(),
});
const mapTripSchema = z.strictObject({
  id: idSchema,
  name: z.string(),
  startDate: dateSchema.nullable(),
  endDate: dateSchema.nullable(),
  planned: z.boolean(),
  stops: z.array(mapStopSchema),
});
export const travelMapSchema = z.strictObject({ trips: z.array(mapTripSchema) });
export type TravelMap = z.infer<typeof travelMapSchema>;
export type MapTrip = z.infer<typeof mapTripSchema>;
export type MapStopDto = z.infer<typeof mapStopSchema>;
