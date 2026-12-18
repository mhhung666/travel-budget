import type { mongo } from 'mongoose';
import { ROUTES } from '@/constants/routes';
import { allTripAccess, requiresAdmin, scopeList, type TripScope } from './access';
import { pendingBudgetDrafts } from './budgetDrafts';
import { pendingChecklistDrafts } from './checklistDrafts';
import { pendingItineraries } from './itineraryDrafts';
import { pendingLedgerDrafts } from './ledgerDrafts';
import { pendingMemberDrafts } from './memberDrafts';
import { pendingNoteDrafts } from './noteDrafts';
import { oauthConfig } from './oauth/config';
import type { connections } from './oauth/grants';
import { ledgerLabels } from './permissions';
import { pendingTripDrafts } from './tripDrafts';

type Connection = Awaited<ReturnType<typeof connections>>[number];
type DraftRef = {
  _id: string;
  clientId: string;
  grantId: string;
  tripId: string | null;
  createdAt: Date;
  expiresAt: Date;
};
type Review = {
  grantId: string;
  tripId: string | null;
  required: TripScope[];
  href: string;
  label: string;
  createdAt: Date;
  expiresAt: Date;
};

// The settings inbox and the trip notice must agree after a scope or role change.
// Fetch only link metadata, filtering by trip before each collection's recent-items limit.
export async function pendingReviews(
  db: mongo.Db,
  actorId: string,
  grants: Connection[],
  memberships: { id: string; isAdmin: boolean }[],
  tripId?: string
) {
  const config = oauthConfig();
  const links: Review[] = [];
  const roles = new Map(memberships.map((m) => [m.id, m.isAdmin]));
  const access = new Map<string, { grant: Connection; scopes: Map<string | null, TripScope[]> }>();
  const now = Date.now();
  for (const grant of grants) {
    if (
      !config ||
      grant.resource !== config.resource ||
      grant.expiresAt.getTime() <= now ||
      !config.clients.some(
        (c) => c.id === grant.clientId && c.redirectUris.includes(grant.redirectUri)
      )
    )
      continue;
    const scopes = new Map<string | null, TripScope[]>();
    const trips =
      grant.allTripScopes === undefined
        ? grant.trips
        : allTripAccess(grant.allTripScopes, memberships);
    if (
      grant.allTripScopes &&
      (!scopeList.safeParse(grant.allTripScopes).success ||
        grant.allTripScopes.some((s) => !grant.scope?.split(' ').includes(s)))
    )
      continue;
    if (!tripId && grant.allTripScopes?.includes('trip-create:draft'))
      scopes.set(null, grant.allTripScopes);
    for (const trip of trips) {
      if ((tripId && trip.tripId !== tripId) || !roles.has(trip.tripId)) continue;
      if (grant.allTripScopes === undefined && !scopeList.safeParse(trip.scopes).success) continue;
      const effective = roles.get(trip.tripId)
        ? trip.scopes
        : trip.scopes.filter((s) => !requiresAdmin(s));
      if (effective.some((s) => s.endsWith(':draft'))) scopes.set(trip.tripId, effective);
    }
    if (scopes.size) access.set(grant._id, { grant, scopes });
  }
  // null: no applicable grant. []: check again for new drafts while the trip is open.
  if (!access.size) return null;
  const eligible = (...candidates: TripScope[]) =>
    Array.from(access)
      .filter(([, { scopes }]) =>
        Array.from(scopes.values()).some((list) => candidates.some((s) => list.includes(s)))
      )
      .map(([id]) => id);
  const [budgets, itineraries, ledger, members, trips, checklists, notes] = await Promise.all([
    pendingBudgetDrafts(db, actorId, eligible('budget:draft'), tripId),
    pendingItineraries(db, actorId, eligible('itinerary:draft'), tripId),
    pendingLedgerDrafts(db, actorId, eligible('expenses:draft', 'repayment:draft'), tripId),
    pendingMemberDrafts(db, actorId, eligible('members:draft'), tripId),
    pendingTripDrafts(db, actorId, eligible('trip-create:draft', 'trip-settings:draft'), tripId),
    pendingChecklistDrafts(db, actorId, eligible('checklists:draft'), tripId),
    pendingNoteDrafts(db, actorId, eligible('notes:draft'), tripId),
  ]);
  function add(d: DraftRef, required: TripScope[], route: (id: string) => string, label: string) {
    const connection = access.get(d.grantId);
    const scopes = connection?.scopes.get(d.tripId);
    if (
      !connection ||
      d.clientId !== connection.grant.clientId ||
      !scopes ||
      !required.every((s) => scopes.includes(s))
    )
      return;
    // Older trip-specific grants represent base access per trip. draftGrant also
    // checks any extra consent (editing, uploads, etc.) against the OAuth scope.
    if (required.slice(1).some((s) => !connection.grant.scope?.split(' ').includes(s))) return;
    const expiresAt = new Date(
      Math.min(d.expiresAt.getTime(), connection.grant.expiresAt.getTime())
    );
    if (expiresAt.getTime() <= Date.now()) return;
    links.push({
      grantId: d.grantId,
      tripId: d.tripId,
      required,
      label,
      href: route(d._id),
      createdAt: d.createdAt,
      expiresAt,
    });
  }
  for (const d of budgets) add(d, ['budget:draft'], ROUTES.BUDGET_DRAFT, 'review');
  for (const d of itineraries) {
    const extra = d.requiredScopes ?? (d.requiredScope ? [d.requiredScope] : []);
    add(d, ['itinerary:draft', ...extra], ROUTES.ITINERARY_DRAFT, 'reviewItinerary');
  }
  for (const d of ledger) {
    const extra = d.requiredScopes ?? (d.requiredScope ? [d.requiredScope] : []);
    add(d, [`${d.kind}:draft`, ...extra], ROUTES.LEDGER_DRAFT, ledgerLabels(d.kind, extra).review);
  }
  for (const d of members)
    add(
      d,
      ['members:draft'],
      ROUTES.MEMBER_DRAFT,
      d.proposal && 'memberId' in d.proposal ? 'reviewRename' : 'reviewVirtual'
    );
  for (const d of trips) {
    if (d.kind === 'trip-create' && !d.tripId)
      add(d, ['trip-create:draft'], ROUTES.TRIP_DRAFT, 'trip.reviewCreate');
    if (d.kind === 'trip-settings' && d.tripId)
      add(d, ['trip-settings:draft'], ROUTES.TRIP_DRAFT, 'trip.reviewUpdate');
  }
  for (const d of checklists)
    add(
      d,
      ['checklists:draft'],
      ROUTES.CHECKLIST_DRAFT,
      d.proposal && 'checklistId' in d.proposal
        ? 'checklist.reviewUpdate'
        : 'checklist.reviewCreate'
    );
  for (const d of notes)
    add(
      d,
      ['notes:draft'],
      ROUTES.NOTE_DRAFT,
      d.proposal && 'noteId' in d.proposal ? 'note.reviewUpdate' : 'note.reviewCreate'
    );
  return links.sort((a, b) =>
    tripId
      ? a.expiresAt.getTime() - b.expiresAt.getTime()
      : b.createdAt.getTime() - a.createdAt.getTime()
  );
}
