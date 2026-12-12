import { z } from 'zod';
import { idSchema } from '@travel-budget/contracts';

export const tripScopes = ['itinerary:read', 'budget:read'] as const;
export const tripAccess = z
  .array(
    z.strictObject({
      tripId: idSchema.toLowerCase(),
      scopes: z.array(z.enum(tripScopes)).max(2),
    })
  )
  .min(1)
  .max(20)
  .refine((trips) => new Set(trips.map((t) => t.tripId)).size === trips.length);
export type ReadGrant = { actorId: string; trips: z.infer<typeof tripAccess> };
