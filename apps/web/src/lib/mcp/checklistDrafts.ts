import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { mongo } from 'mongoose';
import { ROUTES } from '@/constants/routes';
import { applyChecklistProposalInTransaction, readTripChecklists } from '@/lib/checklistManagement';
import { getEnv } from '@/lib/env';
import { withLedgerV2 } from '@/lib/ledger';
import { roster } from '@/lib/memberManagement';
import {
  TripWriteError,
  withTripReadInDatabase,
  withTripWriteInDatabase,
} from '@/lib/tripWriteTransaction';
import { hasScope, mutationScope, type OAuthGrant } from './access';
import { auditChanges, type ActivityChange, type Audit } from './activityChanges';
import { directResult, operationIdentity } from './direct';
import { collectionPage } from './collectionPage';
import { insertOnce } from './insertOnce';
import {
  assigneeChange,
  checklistCreateProposal,
  checklistDraftId,
  checklistStatusSchema,
  checklistUpdateProposal,
  MAX_CHECKLISTS_PER_TRIP,
  MAX_CHECKLIST_ITEMS,
  parseChecklistReview,
  type ChecklistKind,
  type ChecklistProposal,
} from './checklistProposal';
import { hash, oauthConfig } from './oauth/config';
import { draftGrant, memberTrips, withinLimit } from './oauth/grants';

type BeforeItem = {
  id: string;
  text: string;
  done: boolean;
  doneCount: number;
  assigneeId: string | null;
  assigneeName: string | null;
};

type BeforeChecklist = {
  id: string;
  title: string;
  kind: ChecklistKind;
  items: BeforeItem[];
};

type Draft = {
  direct?: boolean;
  _id: string;
  actorId: string;
  tripId: string;
  grantId: string;
  clientId: string;
  proposal: ChecklistProposal;
  before: BeforeChecklist | null;
  kind: ChecklistKind;
  memberNames: Record<string, string>;
  operationId: string;
  decidedAt?: Date;
  status: 'pending' | 'applied' | 'discarded' | 'conflict';
  createdAt: Date;
  expiresAt: Date;
  purgeAt: Date;
};

const drafts = (db: mongo.Db) => db.collection<Draft>('mcpchecklistdrafts');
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
    reviewUrl: issuer + ROUTES.CHECKLIST_DRAFT(row._id),
    expiresAt: row.expiresAt.toISOString(),
  };
}

export async function listChecklists(
  db: mongo.Db,
  actorId: string,
  tripId: string,
  cursor?: string
) {
  const secret = getEnv().JWT_SECRET;
  const data = await readTripChecklists(db, actorId, tripId, secret);
  return collectionPage('checklists', data, actorId, secret, cursor);
}

function checklistAudit(
  proposal: ChecklistProposal,
  before: BeforeChecklist | null,
  memberNames: Record<string, string>
): Audit {
  const changes: ActivityChange[] = [];
  if (!('checklistId' in proposal)) {
    changes.push({ field: 'checklistTitle', before: null, after: proposal.title });
    for (const item of proposal.items) {
      changes.push({ field: 'checklistItem', before: null, after: item });
    }
    return auditChanges(changes);
  }

  const prevItems = new Map((before?.items ?? []).map((item) => [item.id, item]));
  if (proposal.title !== undefined) {
    changes.push({
      field: 'checklistTitle',
      before: before?.title ?? null,
      after: proposal.title,
    });
  }
  for (const patch of proposal.updateItems ?? []) {
    const prev = prevItems.get(patch.itemId);
    const label = patch.text ?? prev?.text ?? patch.itemId.slice(-6);
    if (patch.text !== undefined) {
      changes.push({
        field: 'checklistItem',
        label,
        before: prev?.text ?? null,
        after: patch.text,
      });
    }
    if (patch.done !== undefined) {
      changes.push({
        field: 'checklistItem',
        label,
        before: prev ? (prev.done ? '✓' : '○') : null,
        after: patch.done ? '✓' : '○',
      });
    }
    if (patch.assigneeId !== undefined && patch.assigneeId !== prev?.assigneeId) {
      changes.push({
        field: 'checklistItem',
        label,
        ...assigneeChange(prev, patch.assigneeId, memberNames),
      });
    }
  }
  for (const addition of proposal.addItems ?? []) {
    changes.push({
      field: 'checklistItem',
      before: null,
      after: addition.assigneeId
        ? `${addition.text} · ${memberNames[addition.assigneeId] ?? addition.assigneeId.slice(-6)}`
        : addition.text,
    });
  }
  return auditChanges(changes);
}

export async function checklistDraftTool(
  db: mongo.Db,
  grant: OAuthGrant,
  action: 'propose_checklist' | 'propose_checklist_update' | 'get_draft_status',
  args: unknown,
  direct = false
) {
  const parsed = (
    action === 'propose_checklist'
      ? checklistCreateProposal
      : action === 'propose_checklist_update'
        ? checklistUpdateProposal
        : checklistStatusSchema
  ).safeParse(args);
  if (!parsed.success) return { error: 'INVALID_ARGUMENTS' };
  const input = parsed.data;
  const { actorId, clientId, grantId } = grant;
  const { tripId } = input;
  const ref = { actorId, clientId, grantId, tripId };
  const config = oauthConfig();
  const needed = mutationScope('checklists', direct);
  if (!config || !grant.trips.some((t) => t.tripId === tripId && hasScope(t.scopes, needed)))
    return hidden;
  const access = await draftGrant(db, config, 'checklists', { ...ref, direct });
  if (!access || !(await memberTrips(db, actorId, [tripId])).length) return hidden;

  if ('draftId' in input) {
    const found = await drafts(db).findOne({ ...ref, _id: input.draftId });
    return found && !found.direct ? summary(found, config.issuer) : hidden;
  }

  const _id = 'c_' + hash(JSON.stringify([grantId, tripId, input.requestId]));
  const response = async (row: Draft) => {
    if (!!row.direct !== direct || !isDeepStrictEqual(row.proposal, input))
      return { error: 'REQUEST_ID_REUSED' };
    if (direct) return directResult(row, await decideChecklist(db, operationIdentity(row), null));
    return summary(row, config.issuer);
  };
  const previous = await drafts(db).findOne({ _id, ...ref });
  if (previous) return response(previous);
  if (!(await withinLimit(db, 'checklists:' + actorId + ':' + clientId, 20)))
    return { error: 'RATE_LIMITED' };

  const secret = getEnv().JWT_SECRET;
  const current = await readTripChecklists(db, actorId, tripId, secret);
  let before: BeforeChecklist | null = null;
  let kind: ChecklistKind = 'todo';
  const memberNames: Record<string, string> = {};

  if (!('checklistId' in input)) {
    if (current.revision !== input.expectedRevision) return { error: 'RESOURCE_CHANGED' };
    if (current.checklists.length >= MAX_CHECKLISTS_PER_TRIP) return { error: 'INVALID_ARGUMENTS' };
    kind = input.kind;
  } else {
    const target = current.checklists.find((c) => c.id === input.checklistId);
    if (!target) return hidden;
    if (target.revision !== input.expectedRevision) return { error: 'RESOURCE_CHANGED' };
    kind = target.kind;
    if (target.items.length + (input.addItems?.length ?? 0) > MAX_CHECKLIST_ITEMS)
      return { error: 'INVALID_ARGUMENTS' };

    const assigneeIds = [
      ...(input.addItems ?? []).map((i) => i.assigneeId).filter((id): id is string => !!id),
      ...(input.updateItems ?? []).map((i) => i.assigneeId).filter((id): id is string => !!id),
    ];
    if (assigneeIds.length > 0) {
      if (kind !== 'todo') return { error: 'INVALID_ARGUMENTS' };
      const members = await withTripReadInDatabase(
        db,
        tripId,
        actorId,
        async (session) => (await roster(db, session, actorId, tripId, secret)).members
      );
      const byId = new Map(members.map((m) => [m.id, m.displayName]));
      for (const id of assigneeIds) {
        const name = byId.get(id);
        if (name === undefined) return { error: 'INVALID_ARGUMENTS' };
        memberNames[id] = name;
      }
    }

    const byItem = new Map(target.items.map((item) => [item.id, item]));
    let changed = input.title !== undefined && input.title !== target.title;
    if ((input.addItems?.length ?? 0) > 0) changed = true;
    for (const patch of input.updateItems ?? []) {
      const existing = byItem.get(patch.itemId);
      if (!existing) return hidden;
      if (
        (patch.text !== undefined && patch.text !== existing.text) ||
        (patch.done !== undefined && patch.done !== existing.done) ||
        (patch.assigneeId !== undefined && patch.assigneeId !== existing.assigneeId)
      ) {
        changed = true;
      }
    }
    if (!changed) return { error: 'NO_CHANGES' };

    before = {
      id: target.id,
      title: target.title,
      kind: target.kind,
      items: target.items.map(({ id, text, done, doneCount, assigneeId, assigneeName }) => ({
        id,
        text,
        done,
        doneCount,
        assigneeId,
        assigneeName,
      })),
    };
  }

  const now = Date.now();
  const draft: Draft = {
    _id,
    ...ref,
    ...(direct ? { direct: true } : {}),
    proposal: input,
    before,
    kind,
    memberNames,
    operationId: randomUUID(),
    status: 'pending',
    createdAt: new Date(now),
    expiresAt: new Date(Math.min(now + day, access.expiresAt.getTime())),
    purgeAt: new Date(now + 31 * day),
  };
  const stored = await insertOnce<Draft>(
    draft,
    (value) => drafts(db).insertOne(value),
    () => drafts(db).findOne({ _id, ...ref })
  );
  return response(stored);
}

export async function pendingChecklistDrafts(db: mongo.Db, actorId: string, grantIds: string[]) {
  if (!grantIds.length) return [];
  return drafts(db)
    .find(
      {
        actorId,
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
          kind: 1,
          'proposal.checklistId': 1,
        },
      }
    )
    .sort({ createdAt: -1 })
    .limit(50)
    .toArray();
}

async function ownedDraft(db: mongo.Db, actorId: string, id: string, direct = false) {
  const config = oauthConfig();
  if (!config || !checklistDraftId.safeParse(id).success) return null;
  const draft = await drafts(db).findOne({ _id: id, actorId });
  if (!draft || !!draft.direct !== direct) return null;
  const access = await draftGrant(db, config, 'checklists', draft);
  if (!access) return null;
  const [trip] = await memberTrips(db, actorId, [draft.tripId]);
  if (!trip) return null;
  return { draft, config, tripName: trip.name, clientName: access.clientName };
}

export async function checklistReview(db: mongo.Db, actorId: string, id: string) {
  const found = await ownedDraft(db, actorId, id);
  if (!found) return null;
  const { draft, clientName, tripName } = found;
  return {
    id,
    tripId: draft.tripId,
    tripName,
    clientName,
    kind: draft.kind,
    proposal: draft.proposal,
    before: draft.before,
    memberNames: draft.memberNames,
    expiresAt: draft.expiresAt,
    operationId: draft.operationId,
    status: status(draft),
  };
}

type Identity = { actorId: string; tripId: string; id: string; operationId: string };
export async function decideChecklist(db: mongo.Db, identity: Identity, form: FormData | null) {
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
    session: mongo.ClientSession,
    next: Exclude<Draft['status'], 'pending'>,
    audit?: Audit
  ) {
    if (!(await draftGrant(db, config, 'checklists', draft, session)))
      throw new TripWriteError('FORBIDDEN');
    const saved = await drafts(db).updateOne(
      { _id: id, actorId, tripId, operationId, status: 'pending', expiresAt: { $gt: new Date() } },
      { $set: { status: next, decidedAt: new Date(), ...(audit && { audit }) } },
      { session }
    );
    if (!saved.matchedCount) throw new TripWriteError('CONFLICT');
  }

  return withLedgerV2(async () => {
    if (decision === 'discard') {
      await withTripWriteInDatabase(db, tripId, actorId, (session) => finish(session, 'discarded'));
      return 'discarded';
    }

    let reviewed: ChecklistProposal | null = draft.proposal;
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
      reviewed = parseChecklistReview(draft.proposal, value);
    }
    if (!reviewed) return 'invalid';

    const secret = getEnv().JWT_SECRET;
    return withTripWriteInDatabase(db, tripId, actorId, async (session) => {
      const outcome = await applyChecklistProposalInTransaction(
        db,
        session,
        actorId,
        tripId,
        reviewed,
        secret
      );
      if (outcome === 'invalid') return 'invalid';
      if (outcome === 'conflict') {
        await finish(session, 'conflict');
        return 'conflict';
      }
      await finish(session, 'applied', checklistAudit(reviewed, draft.before, draft.memberNames));
      return 'applied';
    });
  });
}
