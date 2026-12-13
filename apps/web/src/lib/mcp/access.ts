import { z } from 'zod';
import { idSchema } from '@travel-budget/contracts';

export const tripScopes = [
  'itinerary:read',
  'budget:read',
  'budget:draft',
  'itinerary:draft',
] as const;
export const tripAccess = z
  .array(
    z.strictObject({
      tripId: idSchema.toLowerCase(),
      scopes: z
        .array(z.enum(tripScopes))
        .max(tripScopes.length)
        .refine(
          (scopes) =>
            new Set(scopes).size === scopes.length &&
            (!scopes.includes('itinerary:draft') || scopes.includes('itinerary:read')) &&
            (!scopes.includes('budget:draft') || scopes.includes('budget:read'))
        ),
    })
  )
  .min(1)
  .max(20)
  .refine((trips) => new Set(trips.map((t) => t.tripId)).size === trips.length);
export type OAuthGrant = ReadGrant & { grantId: string; clientId: string };
export function isOAuthGrant(grant: ReadGrant): grant is OAuthGrant {
  return (
    'grantId' in grant &&
    typeof grant.grantId === 'string' &&
    'clientId' in grant &&
    typeof grant.clientId === 'string'
  );
}
export type ReadGrant = { actorId: string; trips: z.infer<typeof tripAccess> };
