import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { mongo } from 'mongoose';
import { ROUTES } from '@/constants/routes';
import { getEnv } from '@/lib/env';
import { withLedgerV2 } from '@/lib/ledger';
import { applyNoteProposalInTransaction, readTripNotes } from '@/lib/noteManagement';
import { TripWriteError, withTripWriteInDatabase } from '@/lib/tripWriteTransaction';
import { hasScope, mutationScope, type OAuthGrant } from './access';
import { auditChanges, type ActivityChange, type Audit } from './activityChanges';
import { directResult, operationIdentity } from './direct';
import { collectionPage } from './collectionPage';
import { insertOnce } from './insertOnce';
import {
  MAX_NOTES_PER_TRIP,
  noteCreateProposal,
  noteDraftId,
  noteStatusSchema,
  noteUpdateProposal,
  parseNoteReview,
  type NoteProposal,
} from './noteProposal';
import { hash, oauthConfig } from './oauth/config';
import { draftGrant, memberTrips, withinLimit } from './oauth/grants';

type BeforeNote = { id: string; text: string; pinned: boolean };

type Draft = {
  direct?: boolean;
  _id: string;
  actorId: string;
  tripId: string;
  grantId: string;
  clientId: string;
  proposal: NoteProposal;
  before: BeforeNote | null;
  operationId: string;
  decidedAt?: Date;
  status: 'pending' | 'applied' | 'discarded' | 'conflict';
  createdAt: Date;
  expiresAt: Date;
  purgeAt: Date;
};

const drafts = (db: mongo.Db) => db.collection<Draft>('mcpnotedrafts');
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
    reviewUrl: issuer + ROUTES.NOTE_DRAFT(row._id),
    expiresAt: row.expiresAt.toISOString(),
  };
}

export async function listNotes(db: mongo.Db, actorId: string, tripId: string, cursor?: string) {
  const secret = getEnv().JWT_SECRET;
  const data = await readTripNotes(db, actorId, tripId, secret);
  return collectionPage('notes', data, actorId, secret, cursor);
}

function noteAudit(proposal: NoteProposal, before: BeforeNote | null): Audit {
  const changes: ActivityChange[] = [];
  if (!('noteId' in proposal)) {
    changes.push({ field: 'noteText', before: null, after: proposal.text });
    if (proposal.pinned) {
      changes.push({ field: 'notePinned', before: 0, after: 1 });
    }
    return auditChanges(changes);
  }
  if (proposal.text !== undefined) {
    changes.push({
      field: 'noteText',
      before: before?.text ?? null,
      after: proposal.text,
    });
  }
  if (proposal.pinned !== undefined) {
    changes.push({
      field: 'notePinned',
      before: before ? (before.pinned ? 1 : 0) : null,
      after: proposal.pinned ? 1 : 0,
    });
  }
  return auditChanges(changes);
}

export async function noteDraftTool(
  db: mongo.Db,
  grant: OAuthGrant,
  action: 'propose_note' | 'propose_note_update' | 'get_draft_status',
  args: unknown,
  direct = false
) {
  const parsed = (
    action === 'propose_note'
      ? noteCreateProposal
      : action === 'propose_note_update'
        ? noteUpdateProposal
        : noteStatusSchema
  ).safeParse(args);
  if (!parsed.success) return { error: 'INVALID_ARGUMENTS' };
  const input = parsed.data;
  const { actorId, clientId, grantId } = grant;
  const { tripId } = input;
  const ref = { actorId, clientId, grantId, tripId };
  const config = oauthConfig();
  const needed = mutationScope('notes', direct);
  if (!config || !grant.trips.some((t) => t.tripId === tripId && hasScope(t.scopes, needed)))
    return hidden;
  const access = await draftGrant(db, config, 'notes', { ...ref, direct });
  if (!access || !(await memberTrips(db, actorId, [tripId])).length) return hidden;

  if ('draftId' in input) {
    const found = await drafts(db).findOne({ ...ref, _id: input.draftId });
    return found && !found.direct ? summary(found, config.issuer) : hidden;
  }

  const _id = 'n_' + hash(JSON.stringify([grantId, tripId, input.requestId]));
  const response = async (row: Draft) => {
    if (!!row.direct !== direct || !isDeepStrictEqual(row.proposal, input))
      return { error: 'REQUEST_ID_REUSED' };
    if (direct) return directResult(row, await decideNote(db, operationIdentity(row), null));
    return summary(row, config.issuer);
  };
  const lookup = () => drafts(db).findOne({ _id, ...ref });
  // An identical write may commit between the initial lookup and the resource read.
  const onRevisionMismatch = async () => {
    const stored = await lookup();
    return stored ? response(stored) : { error: 'RESOURCE_CHANGED' };
  };
  const previous = await lookup();
  if (previous) return response(previous);
  if (!(await withinLimit(db, 'notes:' + actorId + ':' + clientId, 20)))
    return { error: 'RATE_LIMITED' };

  const current = await readTripNotes(db, actorId, tripId, getEnv().JWT_SECRET);
  let before: BeforeNote | null = null;
  if (!('noteId' in input)) {
    if (current.revision !== input.expectedRevision) return onRevisionMismatch();
    if (current.notes.length >= MAX_NOTES_PER_TRIP) return { error: 'INVALID_ARGUMENTS' };
  } else {
    const target = current.notes.find((n) => n.id === input.noteId);
    if (!target) return hidden;
    if (target.revision !== input.expectedRevision) return onRevisionMismatch();
    const textChanged = input.text !== undefined && input.text !== target.text;
    const pinnedChanged = input.pinned !== undefined && input.pinned !== target.pinned;
    if (!textChanged && !pinnedChanged) return { error: 'NO_CHANGES' };
    before = { id: target.id, text: target.text, pinned: target.pinned };
  }

  const now = Date.now();
  const draft: Draft = {
    _id,
    ...ref,
    ...(direct ? { direct: true } : {}),
    proposal: input,
    before,
    operationId: randomUUID(),
    status: 'pending',
    createdAt: new Date(now),
    expiresAt: new Date(Math.min(now + day, access.expiresAt.getTime())),
    purgeAt: new Date(now + 31 * day),
  };
  const stored = await insertOnce<Draft>(draft, (value) => drafts(db).insertOne(value), lookup);
  return response(stored);
}

export async function pendingNoteDrafts(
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
          'proposal.noteId': 1,
        },
      }
    )
    .sort({ createdAt: -1 })
    .limit(50)
    .toArray();
}

async function ownedDraft(db: mongo.Db, actorId: string, id: string) {
  const config = oauthConfig();
  if (!config || !noteDraftId.safeParse(id).success) return null;
  const draft = await drafts(db).findOne({ _id: id, actorId });
  if (!draft || draft.direct) return null;
  const access = await draftGrant(db, config, 'notes', draft);
  if (!access) return null;
  const [trip] = await memberTrips(db, actorId, [draft.tripId]);
  if (!trip) return null;
  return { draft, tripName: trip.name, clientName: access.clientName };
}

export async function noteReview(db: mongo.Db, actorId: string, id: string) {
  const found = await ownedDraft(db, actorId, id);
  if (!found) return null;
  const { draft, clientName, tripName } = found;
  return {
    id,
    tripId: draft.tripId,
    tripName,
    clientName,
    proposal: draft.proposal,
    before: draft.before,
    expiresAt: draft.expiresAt,
    operationId: draft.operationId,
    status: status(draft),
  };
}

type Identity = { actorId: string; tripId: string; id: string; operationId: string };
export async function decideNote(db: mongo.Db, identity: Identity, form: FormData | null) {
  const { id, actorId, tripId, operationId } = identity;
  const config = oauthConfig();
  if (!config || !noteDraftId.safeParse(id).success) throw new TripWriteError('FORBIDDEN');
  const decision = form === null ? 'apply' : form.get('decision');
  if (
    (form !== null && form.getAll('decision').length !== 1) ||
    (decision !== 'apply' && decision !== 'discard')
  )
    return 'invalid';

  return withLedgerV2(() =>
    withTripWriteInDatabase(db, tripId, actorId, async (session) => {
      // A competing decision may have committed while waiting for the trip lock.
      const key = { _id: id, actorId, tripId, operationId };
      const draft = await drafts(db).findOne(key, { session });
      if (
        !draft ||
        !!draft.direct !== (form === null) ||
        !(await draftGrant(db, config, 'notes', draft, session))
      )
        throw new TripWriteError('FORBIDDEN');
      const current = status(draft);
      if (current !== 'pending') return current;

      let next: Draft['status'] = 'discarded';
      let audit: Audit | undefined;
      if (decision === 'apply') {
        let reviewed: NoteProposal | null = draft.proposal;
        if (form !== null) {
          const raw = form.get('proposal');
          if (typeof raw !== 'string' || raw.length > 32768 || form.getAll('proposal').length !== 1)
            return 'invalid';
          let value: unknown;
          try {
            value = JSON.parse(raw);
          } catch {
            return 'invalid';
          }
          reviewed = parseNoteReview(draft.proposal, value);
        }
        if (!reviewed) return 'invalid';
        const outcome = await applyNoteProposalInTransaction(
          db,
          session,
          actorId,
          tripId,
          reviewed,
          getEnv().JWT_SECRET
        );
        if (outcome === 'invalid') return 'invalid';
        next = outcome;
        if (next === 'applied') audit = noteAudit(reviewed, draft.before);
      }
      const saved = await drafts(db).updateOne(
        { ...key, status: 'pending', expiresAt: { $gt: new Date() } },
        { $set: { status: next, decidedAt: new Date(), ...(audit && { audit }) } },
        { session }
      );
      if (!saved.matchedCount) throw new TripWriteError('CONFLICT');
      return next;
    })
  );
}
