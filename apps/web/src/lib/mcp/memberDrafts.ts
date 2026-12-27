import type { TransactionOptions } from '@/lib/mongoDeadline';
import { auditChanges, type Audit } from './activityChanges';
import { randomUUID } from 'node:crypto';
import type { mongo } from 'mongoose';
import { directResult, operationIdentity } from './direct';
import { requestGuard } from './insertOnce';
import { z } from 'zod';
import {
  clientRequestIdSchema,
  idSchema,
  resourceRevisionSchema,
  virtualMemberNameSchema,
} from '@travel-budget/contracts';
import { ROUTES } from '@/constants/routes';
import { getEnv } from '@/lib/env';
import { withLedgerV2 } from '@/lib/ledger';
import { manageMember } from '@/lib/memberManagement';
import { TripWriteError, withTripWriteInDatabase } from '@/lib/tripWriteTransaction';
import { hasScope, mutationScope, type OAuthGrant } from './access';
import { listMembers } from './ledgerReads';
import { hash, oauthConfig } from './oauth/config';
import { draftGrant, memberTrips, withinLimit } from './oauth/grants';

export const virtualProposal = z.strictObject({
  tripId: idSchema.toLowerCase(),
  requestId: clientRequestIdSchema.toLowerCase(),
  expectedRevision: resourceRevisionSchema,
  displayName: virtualMemberNameSchema,
});
export const renameProposal = virtualProposal.extend({ memberId: idSchema.toLowerCase() });
export const memberDraftId = z.string().regex(/^m_[\w-]{43}$/);
export const memberStatusSchema = z.strictObject({
  tripId: idSchema.toLowerCase(),
  draftId: memberDraftId,
});

type Draft = {
  direct?: boolean;
  _id: string;
  actorId: string;
  tripId: string;
  grantId: string;
  clientId: string;
  proposal: z.infer<typeof virtualProposal> | z.infer<typeof renameProposal>;
  previousName: string | null;
  operationId: string;
  decidedAt?: Date;
  status: 'pending' | 'applied' | 'discarded' | 'conflict';
  createdAt: Date;
  expiresAt: Date;
  purgeAt: Date;
};
const drafts = (db: mongo.Db) => db.collection<Draft>('mcpmemberdrafts');
const hidden = { error: 'NOT_FOUND' } as const;
const day = 86400000;
function status(row: Draft) {
  return row.status === 'pending' && row.expiresAt.getTime() <= Date.now() ? 'expired' : row.status;
}
function summary(row: Draft, issuer: string) {
  return {
    tripId: row.tripId,
    draftId: row._id,
    status: status(row),
    reviewUrl: issuer + ROUTES.MEMBER_DRAFT(row._id),
    expiresAt: row.expiresAt.toISOString(),
  };
}

export async function memberDraftTool(
  db: mongo.Db,
  grant: OAuthGrant,
  name: 'propose_virtual_member' | 'propose_rename_member' | 'get_draft_status',
  args: unknown,
  direct = false
) {
  const parsed = (
    name === 'propose_virtual_member'
      ? virtualProposal
      : name === 'propose_rename_member'
        ? renameProposal
        : memberStatusSchema
  ).safeParse(args);
  if (!parsed.success) return { error: 'INVALID_ARGUMENTS' };
  const input = parsed.data;
  const { actorId, clientId, grantId } = grant;
  const { tripId } = input;
  const ref = { actorId, clientId, grantId, tripId };
  const config = oauthConfig();
  const needed = mutationScope('members', direct);
  if (!config || !grant.trips.some((t) => t.tripId === tripId && hasScope(t.scopes, needed)))
    return hidden;
  const authorize = (options?: TransactionOptions) =>
    draftGrant(db, config, 'members', { ...ref, direct }, options);
  const access = await authorize();
  if (!access) return hidden;
  if ('draftId' in input) {
    const found = await drafts(db).findOne({ ...ref, _id: input.draftId });
    return found && !found.direct ? summary(found, config.issuer) : hidden;
  }

  // Share one request ID namespace for create and rename, independent of the final mutation UUID.
  const _id = 'm_' + hash(JSON.stringify([grantId, tripId, input.requestId]));
  const response = async (row: Draft) => {
    if (!!row.direct !== direct || JSON.stringify(row.proposal) !== JSON.stringify(input))
      return { error: 'REQUEST_ID_REUSED' };
    if (direct) return directResult(row, await decideMember(db, operationIdentity(row), null));
    return summary(row, config.issuer);
  };
  const lookup = () => drafts(db).findOne({ _id, ...ref });
  const previous = await lookup();
  if (previous) return response(previous);
  const guard = requestGuard(db, lookup, authorize, response);
  if (!(await withinLimit(db, 'members:' + actorId + ':' + clientId, 20)))
    return guard.recover('RATE_LIMITED');
  const context = await listMembers(db, actorId, tripId);
  if (context.revision !== input.expectedRevision) return guard.recover('RESOURCE_CHANGED');
  let previousName = null;
  if ('memberId' in input) {
    const target = context.members.find((m) => m.id === input.memberId && m.isVirtual);
    if (!target) return hidden;
    previousName = target.displayName;
    if (previousName === input.displayName) return guard.recover('NO_CHANGES');
  }
  const now = Date.now();
  const draft: Draft = {
    _id,
    ...ref,
    ...(direct ? { direct: true } : {}),
    proposal: input,
    previousName,
    operationId: randomUUID(),
    status: 'pending',
    createdAt: new Date(now),
    expiresAt: new Date(Math.min(now + day, access.expiresAt.getTime())),
    purgeAt: new Date(now + 31 * day),
  };
  const stored = await guard.insert(draft, (value, options) =>
    drafts(db).insertOne(value, options())
  );
  return response(stored);
}

export async function pendingMemberDrafts(
  db: mongo.Db,
  actorId: string,
  grantIds: string[],
  tripId?: string
) {
  if (!grantIds.length) return [];
  return drafts(db)
    .find(
      {
        actorId,
        ...(tripId ? { tripId } : {}),
        direct: { $ne: true },
        grantId: { $in: grantIds },
        status: 'pending',
        expiresAt: { $gt: new Date() },
      },
      {
        projection: {
          grantId: 1,
          tripId: 1,
          createdAt: 1,
          clientId: 1,
          expiresAt: 1,
          'proposal.memberId': 1,
        },
      }
    )
    .sort({ createdAt: -1 })
    .limit(50)
    .toArray();
}
async function ownedDraft(db: mongo.Db, actorId: string, id: string, direct = false) {
  const config = oauthConfig();
  if (!config || !memberDraftId.safeParse(id).success) return null;
  const draft = await drafts(db).findOne({ _id: id, actorId });
  if (!draft || !!draft.direct !== direct) return null;
  const access = await draftGrant(db, config, 'members', draft);
  if (!access) return null;
  const [trip] = await memberTrips(db, actorId, [draft.tripId]);
  if (!trip?.isAdmin) return null;
  return { draft, config, tripName: trip.name, clientName: access.clientName };
}
export async function memberReview(db: mongo.Db, actorId: string, id: string) {
  const found = await ownedDraft(db, actorId, id);
  if (!found) return null;
  const { draft, clientName, tripName } = found;
  const { tripId, proposal, previousName, expiresAt, operationId } = draft;
  const memberId = 'memberId' in proposal ? proposal.memberId : null;
  const state = status(draft);
  // Only the authorized, pending Web editor needs comparison names. Keep
  // them out of stored proposals, terminal reviews and MCP tool responses.
  let existingNames: string[] = [];
  if (state === 'pending') {
    try {
      const { members } = await withLedgerV2(() => listMembers(db, actorId, tripId));
      existingNames = members
        .filter((member) => member.id !== memberId)
        .map((member) => member.displayName);
    } catch (error) {
      if (error instanceof TripWriteError && error.code === 'FORBIDDEN') return null;
      throw error;
    }
  }
  return {
    tripId,
    tripName,
    clientName,
    previousName,
    expiresAt,
    operationId,
    memberId,
    existingNames,
    displayName: proposal.displayName,
    status: state,
  };
}

type Identity = { actorId: string; tripId: string; id: string; operationId: string };
export async function decideMember(db: mongo.Db, identity: Identity, form: FormData | null) {
  const { id, actorId, tripId, operationId } = identity;
  const found = await ownedDraft(db, actorId, id, form === null);
  if (!found || found.draft.operationId !== operationId || found.draft.tripId !== tripId)
    throw new TripWriteError('FORBIDDEN');
  const { draft, config } = found;
  if (status(draft) !== 'pending') return status(draft);
  const decision = form === null ? 'apply' : form.get('decision');
  if (
    (form !== null && form.getAll('decision').length !== 1) ||
    (decision !== 'apply' && decision !== 'discard')
  )
    return 'invalid';
  async function finish(
    options: TransactionOptions,
    next: Exclude<Draft['status'], 'pending'>,
    audit?: Audit
  ) {
    if (!(await draftGrant(db, config, 'members', draft, options)))
      throw new TripWriteError('FORBIDDEN');
    const saved = await drafts(db).updateOne(
      { _id: id, actorId, tripId, operationId, status: 'pending', expiresAt: { $gt: new Date() } },
      { $set: { status: next, decidedAt: new Date(), ...(audit && { audit }) } },
      options()
    );
    if (!saved.matchedCount) throw new TripWriteError('CONFLICT');
  }
  return withLedgerV2(async () => {
    if (decision === 'discard') {
      await withTripWriteInDatabase(
        db,
        tripId,
        actorId,
        (_, options) => finish(options, 'discarded'),
        'admin'
      );
      return 'discarded';
    }
    const display = virtualMemberNameSchema.safeParse(
      form === null ? draft.proposal.displayName : form.get('displayName')
    );
    if (
      !display.success ||
      display.data === draft.previousName ||
      (form !== null && form.getAll('displayName').length !== 1)
    )
      return 'invalid';
    const { proposal } = draft;
    const memberId = 'memberId' in proposal ? proposal.memberId : undefined;
    try {
      await manageMember(
        db,
        actorId,
        tripId,
        memberId ? 'member.rename' : 'member.create',
        {
          client_request_id: operationId,
          expected_revision: proposal.expectedRevision,
          display_name: display.data,
        },
        getEnv().JWT_SECRET,
        memberId,
        (options, committed, revision) =>
          finish(
            options,
            committed ? 'applied' : 'conflict',
            committed
              ? auditChanges(
                  [{ field: 'name', before: draft.previousName, after: display.data }],
                  memberId &&
                    draft.previousName &&
                    virtualMemberNameSchema.safeParse(draft.previousName).data ===
                      draft.previousName
                    ? { kind: 'member', memberId, previous: draft.previousName }
                    : undefined,
                  revision
                )
              : undefined
          )
      );
      return 'applied';
    } catch (error) {
      // Rejections and concurrent confirmations may already have saved a terminal result.
      const latest = await ownedDraft(db, actorId, id, form === null);
      if (latest && status(latest.draft) !== 'pending') return status(latest.draft);
      throw error;
    }
  });
}
