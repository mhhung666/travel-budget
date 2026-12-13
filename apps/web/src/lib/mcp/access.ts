import { z } from 'zod';
import { idSchema } from '@travel-budget/contracts';

export const tripScopes = [
  'itinerary:read',
  'budget:read',
  'budget:draft',
  'itinerary:draft',
  'members:read',
  'members:draft',
  'expenses:read',
  'settlement:read',
  'expenses:draft',
  'repayment:draft',
] as const;
export type TripScope = (typeof tripScopes)[number];
export const scopeLabels = {
  'itinerary:read': 'itinerary',
  'itinerary:draft': 'itineraryDraft',
  'budget:read': 'budget',
  'budget:draft': 'draft',
  'members:read': 'membersRead',
  'members:draft': 'membersDraft',
  'expenses:read': 'expensesRead',
  'expenses:draft': 'expensesDraft',
  'settlement:read': 'settlementRead',
  'repayment:draft': 'repaymentDraft',
} as const satisfies Record<TripScope, string>;
export const prerequisites: Partial<Record<TripScope, TripScope>> = {
  'budget:draft': 'budget:read',
  'itinerary:draft': 'itinerary:read',
  'members:draft': 'members:read',
  'expenses:read': 'members:read',
  'settlement:read': 'members:read',
  'expenses:draft': 'members:read',
  'repayment:draft': 'settlement:read',
};
export function requiresAdmin(scope: TripScope) {
  return scope === 'itinerary:draft' || scope === 'members:draft';
}
export function validScopes(scopes: readonly string[]) {
  return tripScopes.every((scope) => {
    const needed = prerequisites[scope];
    return !needed || !scopes.includes(scope) || scopes.includes(needed);
  });
}
export function hasScope(scopes: readonly TripScope[], scope: TripScope) {
  return scopes.includes(scope) && validScopes(scopes);
}
export const scopeList = z
  .array(z.enum(tripScopes))
  .max(tripScopes.length)
  .refine((scopes) => new Set(scopes).size === scopes.length && validScopes(scopes));

export function allTripAccess(
  scopes: TripScope[],
  memberships: { id: string; isAdmin: boolean }[]
): ReadGrant['trips'] {
  const memberScopes = scopes.filter((scope) => !requiresAdmin(scope));
  return memberships.map(({ id, isAdmin }) => ({
    tripId: id,
    scopes: isAdmin ? scopes : memberScopes,
  }));
}
export const tripAccess = z
  .array(
    z.strictObject({
      tripId: idSchema.toLowerCase(),
      scopes: scopeList,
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
