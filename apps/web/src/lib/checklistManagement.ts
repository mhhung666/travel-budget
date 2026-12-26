import type { TransactionOptions } from '@/lib/mongoDeadline';
import { createHmac } from 'node:crypto';
import { mongo } from 'mongoose';
import { withTripReadInDatabase } from './tripWriteTransaction';
import {
  MAX_CHECKLISTS_PER_TRIP,
  MAX_CHECKLIST_ITEMS,
  type ChecklistKind,
  type ChecklistProposal,
} from './mcp/checklistProposal';

export type RawChecklistItem = {
  _id: mongo.ObjectId;
  text: string;
  doneBy?: mongo.ObjectId[];
  assignee?: mongo.ObjectId | null;
};

export type RawChecklist = {
  _id: mongo.ObjectId;
  trip: mongo.ObjectId;
  title: string;
  kind?: ChecklistKind;
  items?: RawChecklistItem[];
  createdBy: mongo.ObjectId;
  createdAt?: Date;
  updatedAt?: Date;
};

function hmac(secret: string, payload: unknown) {
  return createHmac('sha256', secret).update(JSON.stringify(payload)).digest('hex');
}

export function checklistRevision(secret: string, tripId: string, doc: RawChecklist) {
  return hmac(secret, {
    domain: 'checklist/v1',
    tripId: tripId.toLowerCase(),
    id: doc._id.toString(),
    title: doc.title,
    kind: doc.kind ?? 'todo',
    items: (doc.items ?? []).map((item) => ({
      id: item._id.toString(),
      text: item.text,
      doneBy: (item.doneBy ?? []).map((u) => u.toString()).sort(),
      assignee: item.assignee ? item.assignee.toString() : null,
    })),
  });
}

export function checklistsCollectionRevision(
  secret: string,
  tripId: string,
  docs: readonly RawChecklist[]
) {
  return hmac(secret, {
    domain: 'checklists/v1',
    tripId: tripId.toLowerCase(),
    lists: [...docs]
      .sort((a, b) => a._id.toString().localeCompare(b._id.toString()))
      .map((doc) => ({
        id: doc._id.toString(),
        title: doc.title,
        kind: doc.kind ?? 'todo',
        count: doc.items?.length ?? 0,
      })),
  });
}

export function readTripChecklists(db: mongo.Db, actorId: string, tripId: string, secret: string) {
  return withTripReadInDatabase(db, tripId, actorId, async (_session, options) => {
    const trip = new mongo.ObjectId(tripId);
    const docs = await db
      .collection<RawChecklist>('checklists')
      .find({ trip }, options())
      .sort({ createdAt: 1, _id: 1 })
      .toArray();

    const assigneeIds = new Map<string, mongo.ObjectId>();
    for (const doc of docs) {
      if ((doc.kind ?? 'todo') !== 'todo') continue;
      for (const item of doc.items ?? []) {
        if (item.assignee) assigneeIds.set(item.assignee.toString(), item.assignee);
      }
    }

    const users = assigneeIds.size
      ? await db
          .collection<{ _id: mongo.ObjectId; displayName: string }>('users')
          .find(
            { _id: { $in: [...assigneeIds.values()] } },
            { ...options(), projection: { displayName: 1 } }
          )
          .toArray()
      : [];
    const names = new Map(users.map((u) => [u._id.toString(), u.displayName]));

    const actorHex = actorId.toLowerCase();
    return {
      tripId: tripId.toLowerCase(),
      myMemberId: actorHex,
      revision: checklistsCollectionRevision(secret, tripId, docs),
      checklists: docs.map((doc) => {
        const kind: ChecklistKind = doc.kind ?? 'todo';
        return {
          id: doc._id.toString(),
          title: doc.title,
          kind,
          revision: checklistRevision(secret, tripId, doc),
          items: (doc.items ?? []).map((item) => {
            const doneByIds = (item.doneBy ?? []).map((u) => u.toString());
            const done = kind === 'packing' ? doneByIds.includes(actorHex) : doneByIds.length > 0;
            const assigneeId = kind === 'todo' && item.assignee ? item.assignee.toString() : null;
            return {
              id: item._id.toString(),
              text: item.text,
              done,
              doneCount: doneByIds.length,
              assigneeId,
              assigneeName: assigneeId ? (names.get(assigneeId) ?? null) : null,
            };
          }),
        };
      }),
    };
  });
}

export async function applyChecklistProposalInTransaction(
  db: mongo.Db,
  options: TransactionOptions,
  actorId: string,
  tripId: string,
  proposal: ChecklistProposal,
  secret: string
): Promise<'applied' | 'conflict' | 'invalid'> {
  const tripObj = new mongo.ObjectId(tripId);
  const actorObj = new mongo.ObjectId(actorId);
  const col = db.collection<RawChecklist>('checklists');

  if (!('checklistId' in proposal)) {
    const docs = await col.find({ trip: tripObj }, options()).toArray();
    if (checklistsCollectionRevision(secret, tripId, docs) !== proposal.expectedRevision)
      return 'conflict';
    if (docs.length >= MAX_CHECKLISTS_PER_TRIP) return 'invalid';
    const now = new Date();
    const doc: RawChecklist = {
      _id: new mongo.ObjectId(),
      trip: tripObj,
      title: proposal.title,
      kind: proposal.kind,
      items: proposal.items.map((text) => ({
        _id: new mongo.ObjectId(),
        text,
        doneBy: [],
        assignee: null,
      })),
      createdBy: actorObj,
      createdAt: now,
      updatedAt: now,
    };
    await col.insertOne(doc, options());
    return 'applied';
  }

  const targetObj = new mongo.ObjectId(proposal.checklistId);
  const current = await col.findOne({ _id: targetObj, trip: tripObj }, options());
  if (!current || checklistRevision(secret, tripId, current) !== proposal.expectedRevision)
    return 'conflict';

  const kind: ChecklistKind = current.kind ?? 'todo';
  const currentItems = [...(current.items ?? [])];
  if (currentItems.length + (proposal.addItems?.length ?? 0) > MAX_CHECKLIST_ITEMS)
    return 'invalid';

  const requestedAssignees: string[] = [];
  for (const item of proposal.addItems ?? []) {
    if (item.assigneeId) {
      if (kind !== 'todo') return 'invalid';
      requestedAssignees.push(item.assigneeId);
    }
  }
  for (const item of proposal.updateItems ?? []) {
    if (item.assigneeId) {
      if (kind !== 'todo') return 'invalid';
      requestedAssignees.push(item.assigneeId);
    }
  }

  if (requestedAssignees.length > 0) {
    const trip = await db
      .collection<{ members?: { user: mongo.ObjectId }[] }>('trips')
      .findOne({ _id: tripObj }, { ...options(), projection: { members: 1 } });
    const memberIds = new Set((trip?.members ?? []).map((m) => m.user.toString()));
    if (requestedAssignees.some((id) => !memberIds.has(id.toLowerCase()))) return 'invalid';
  }

  const indexById = new Map(currentItems.map((item, idx) => [item._id.toString(), idx]));
  for (const patch of proposal.updateItems ?? []) {
    const idx = indexById.get(patch.itemId);
    if (idx === undefined) return 'conflict';
    const existing = currentItems[idx];
    let nextDoneBy = [...(existing.doneBy ?? [])];
    if (patch.done !== undefined) {
      const actorHex = actorObj.toString();
      if (kind === 'packing') {
        const has = nextDoneBy.some((id) => id.toString() === actorHex);
        if (patch.done && !has) nextDoneBy.push(actorObj);
        if (!patch.done && has) nextDoneBy = nextDoneBy.filter((id) => id.toString() !== actorHex);
      } else if (patch.done !== nextDoneBy.length > 0) {
        // Repeating done=true alongside another edit must not replace the original completer.
        nextDoneBy = patch.done ? [actorObj] : [];
      }
    }
    const nextAssignee =
      patch.assigneeId === undefined
        ? (existing.assignee ?? null)
        : patch.assigneeId === null
          ? null
          : new mongo.ObjectId(patch.assigneeId);
    currentItems[idx] = {
      ...existing,
      text: patch.text ?? existing.text,
      doneBy: nextDoneBy,
      assignee: kind === 'todo' ? nextAssignee : null,
    };
  }

  for (const addition of proposal.addItems ?? []) {
    currentItems.push({
      _id: new mongo.ObjectId(),
      text: addition.text,
      doneBy: [],
      assignee:
        kind === 'todo' && addition.assigneeId ? new mongo.ObjectId(addition.assigneeId) : null,
    });
  }

  const nextTitle = proposal.title ?? current.title;
  await col.updateOne(
    { _id: targetObj, trip: tripObj },
    { $set: { title: nextTitle, items: currentItems, updatedAt: new Date() } },
    options()
  );
  return 'applied';
}
