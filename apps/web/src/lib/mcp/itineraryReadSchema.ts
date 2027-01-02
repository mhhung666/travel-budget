import { z } from 'zod';
import { placeLevels, placeTypes } from '@/types/common/location';

// Keep place references narrower than the saved day area. Even a connection
// with coordinate consent gets no coordinates in matches, stops or parents.
const named = z.strictObject({ id: z.string(), name: z.string() });
const area = named.extend({
  type: z.enum(placeTypes),
  level: z.enum(placeLevels),
  countryCode: z.string(),
  parentId: z.string().nullable(),
  admin1: named.nullable(),
  city: named.nullable(),
});
const dayPlace = area
  .extend({
    lat: z.number().min(-90).max(90).optional(),
    lon: z.number().min(-180).max(180).optional(),
  })
  .nullable()
  .describe(
    'day.place is the saved daily area or null. Coordinates require both includePlaceCoordinates and itinerary:places:read.'
  );

// Publish the successful structuredContent contract on tools/list. Activity
// details and today have their own projections and optional grant fields.
export const itineraryReadResult = z.strictObject({
  tripId: z.string(),
  startDate: z.string().nullable(),
  endDate: z.string().nullable(),
  nextAfterDay: z.number().nullable(),
  destinationPlace: named.optional(),
  placeMatches: z.array(area).max(8).optional(),
  today: z
    .looseObject({ dayNumber: z.number(), dayId: z.string().nullable() })
    .nullable()
    .optional(),
  days: z
    .array(
      z.strictObject({
        id: z.string(),
        dayNumber: z.number(),
        title: z.string(),
        revision: z.number(),
        date: z.string().nullable(),
        place: dayPlace,
        placeNeedsReview: z
          .literal(true)
          .optional()
          .describe('A pick exists but has no confirmed place ID. Review it in the Web map.'),
        activities: z.array(
          z.looseObject({
            id: z.string(),
            title: z.string(),
            locationName: z.string(),
            fromPlace: named
              .optional()
              .describe(
                'Saved transport origin, if paired. place is the arrival. These IDs are not pick_ tokens.'
              ),
            place: named.optional(),
          })
        ),
      })
    )
    .max(14),
});

export const itineraryOutputSchema = z.toJSONSchema(itineraryReadResult);
