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
  'itinerary:write',
  'budget:write',
  'members:write',
  'expenses:write',
  'repayment:write',
  'itinerary:edit',
  'itinerary:delete',
  'itinerary:attach',
  'itinerary:places:read',
  'itinerary:places:write',
  'itinerary:attachments:read',
  'itinerary:attachments:remove',
  'itinerary:confirmation:write',
  'expenses:edit',
  'expenses:delete',
  'expenses:attach',
  'trip-create:draft',
  'trip-create:write',
  'trip-settings:read',
  'trip-settings:draft',
  'trip-settings:write',
  'checklists:read',
  'checklists:draft',
  'checklists:write',
  'notes:read',
  'notes:draft',
  'notes:write',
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
  'itinerary:write': 'itineraryWrite',
  'budget:write': 'budgetWrite',
  'members:write': 'membersWrite',
  'expenses:write': 'expensesWrite',
  'repayment:write': 'repaymentWrite',
  'itinerary:edit': 'permissions.editActivities',
  'itinerary:delete': 'permissions.deleteActivities',
  'itinerary:attach': 'permissions.attachItinerary',
  'itinerary:places:read': 'permissions.readCoordinates',
  'itinerary:places:write': 'permissions.writePlaces',
  'itinerary:attachments:read': 'permissions.readTickets',
  'itinerary:attachments:remove': 'permissions.removeTickets',
  'itinerary:confirmation:write': 'permissions.writeConfirmation',
  'expenses:edit': 'permissions.editExpenses',
  'expenses:delete': 'permissions.deleteExpenses',
  'expenses:attach': 'permissions.attachExpenses',
  'trip-create:draft': 'tripCreateDraft',
  'trip-create:write': 'tripCreateWrite',
  'trip-settings:read': 'tripSettingsRead',
  'trip-settings:draft': 'tripSettingsDraft',
  'trip-settings:write': 'tripSettingsWrite',
  'checklists:read': 'checklistsRead',
  'checklists:draft': 'checklistsDraft',
  'checklists:write': 'checklistsWrite',
  'notes:read': 'notesRead',
  'notes:draft': 'notesDraft',
  'notes:write': 'notesWrite',
} as const satisfies Record<TripScope, string>;
export const prerequisites: Partial<Record<TripScope, TripScope[]>> = {
  'budget:draft': ['budget:read'],
  'itinerary:draft': ['itinerary:read'],
  'members:draft': ['members:read'],
  'expenses:read': ['members:read'],
  'settlement:read': ['members:read'],
  'expenses:draft': ['members:read'],
  'repayment:draft': ['settlement:read'],
  'itinerary:write': ['itinerary:draft'],
  'budget:write': ['budget:draft'],
  'members:write': ['members:draft'],
  'expenses:write': ['expenses:draft'],
  'repayment:write': ['repayment:draft'],
  'itinerary:edit': ['itinerary:draft'],
  'itinerary:delete': ['itinerary:edit'],
  'itinerary:attach': ['itinerary:draft'],
  'itinerary:places:read': ['itinerary:read'],
  'itinerary:places:write': ['itinerary:draft'],
  'itinerary:attachments:read': ['itinerary:read'],
  'itinerary:attachments:remove': ['itinerary:edit', 'itinerary:attachments:read'],
  'itinerary:confirmation:write': ['itinerary:draft'],
  'expenses:edit': ['expenses:read', 'expenses:draft'],
  'expenses:delete': ['expenses:edit'],
  'expenses:attach': ['expenses:draft'],
  'trip-create:write': ['trip-create:draft'],
  'trip-settings:draft': ['trip-settings:read'],
  'trip-settings:write': ['trip-settings:draft'],
  'checklists:draft': ['checklists:read'],
  'checklists:write': ['checklists:draft'],
  'notes:draft': ['notes:read'],
  'notes:write': ['notes:draft'],
};
export type MutationKind =
  | 'budget'
  | 'itinerary'
  | 'expenses'
  | 'repayment'
  | 'members'
  | 'trip-create'
  | 'trip-settings'
  | 'checklists'
  | 'notes';
export function mutationScope(kind: MutationKind, direct = false) {
  return `${kind}:${direct ? 'write' : 'draft'}` as const;
}
export function isCreationScope(scope: TripScope) {
  return scope === 'trip-create:draft' || scope === 'trip-create:write';
}
export type ExtraScope =
  | 'itinerary:read'
  | 'itinerary:edit'
  | 'itinerary:delete'
  | 'itinerary:attach'
  | 'itinerary:places:read'
  | 'itinerary:places:write'
  | 'itinerary:attachments:read'
  | 'itinerary:attachments:remove'
  | 'itinerary:confirmation:write'
  | 'expenses:edit'
  | 'expenses:delete'
  | 'expenses:attach';
export function requiresAdmin(scope: TripScope) {
  return (
    scope.startsWith('trip-settings:') ||
    scope === 'itinerary:draft' ||
    scope === 'itinerary:edit' ||
    scope === 'itinerary:delete' ||
    scope === 'itinerary:attach' ||
    scope === 'itinerary:attachments:remove' ||
    scope === 'itinerary:confirmation:write' ||
    scope === 'itinerary:places:write' ||
    scope === 'members:draft' ||
    scope === 'itinerary:write' ||
    scope === 'members:write'
  );
}
export function requiresAcknowledgement(scope: TripScope) {
  return (
    scope.endsWith(':write') ||
    scope.endsWith(':edit') ||
    scope.endsWith(':delete') ||
    scope.endsWith(':attach') ||
    scope === 'itinerary:places:read' ||
    scope === 'itinerary:attachments:read' ||
    scope === 'itinerary:attachments:remove'
  );
}
export function validScopes(scopes: readonly string[]) {
  return tripScopes.every((scope) => {
    const needed = prerequisites[scope];
    return !needed || !scopes.includes(scope) || needed.every((s) => scopes.includes(s));
  });
}
export function hasScope(scopes: readonly TripScope[], scope: TripScope) {
  return scopes.includes(scope) && validScopes(scopes);
}
export const scopeList = z
  .array(z.enum(tripScopes))
  .max(tripScopes.length)
  .refine((scopes) => new Set(scopes).size === scopes.length && validScopes(scopes));

// Shared by single-draft authorization and batched history display. Callers
// still verify the live grant, actor, trip membership and role independently.
export function coversMutation(
  row: Pick<ReadGrant, 'trips'> & { scope: string; allTripScopes?: TripScope[] },
  kind: MutationKind,
  ref: { tripId: string | null; direct?: boolean },
  extra?: ExtraScope | readonly ExtraScope[]
) {
  const needed = mutationScope(kind, ref.direct);
  const extras = !extra ? [] : Array.isArray(extra) ? extra : [extra];
  if (ref.direct && !row.scope?.split(' ').includes(needed)) return false;
  const grantedScopeList = row.scope?.split(' ') ?? [];
  // An expense may refer to a specific stop only with itinerary access on this same trip.
  if (
    extras.some(
      (s) =>
        (!s.startsWith(kind + ':') && !(kind === 'expenses' && s === 'itinerary:read')) ||
        !grantedScopeList.includes(s)
    )
  )
    return false;
  const covers = (scopes: TripScope[]) =>
    hasScope(scopes, needed) && extras.every((s) => hasScope(scopes, s));
  if (kind === 'trip-create') return !!row.allTripScopes && covers(row.allTripScopes);
  if (!ref.tripId) return false;
  const scopes = row.allTripScopes ?? row.trips.find((t) => t.tripId === ref.tripId)?.scopes;
  return !!scopes && covers(scopes);
}

export function allTripAccess(
  scopes: TripScope[],
  memberships: { id: string; isAdmin: boolean }[]
): ReadGrant['trips'] {
  const perTrip = scopes.filter((scope) => !isCreationScope(scope));
  const memberScopes = perTrip.filter((scope) => !requiresAdmin(scope));
  return memberships.map(({ id, isAdmin }) => ({
    tripId: id,
    scopes: isAdmin ? perTrip : memberScopes,
  }));
}
export const tripAccess = z
  .array(
    z.strictObject({
      tripId: idSchema.toLowerCase(),
      scopes: scopeList.refine((scopes) => !scopes.some(isCreationScope)),
    })
  )
  .min(1)
  .max(20)
  .refine((trips) => new Set(trips.map((t) => t.tripId)).size === trips.length);
export type OAuthGrant = ReadGrant & {
  grantId: string;
  clientId: string;
  creationScopes?: TripScope[];
};
export function isOAuthGrant(grant: ReadGrant): grant is OAuthGrant {
  return (
    'grantId' in grant &&
    typeof grant.grantId === 'string' &&
    'clientId' in grant &&
    typeof grant.clientId === 'string'
  );
}
export type ReadGrant = { actorId: string; trips: z.infer<typeof tripAccess> };
