import type { TransactionOptions } from '@/lib/mongoDeadline';
import { createHmac } from 'node:crypto';
import { mongo } from 'mongoose';
import { withTripReadInDatabase } from './tripWriteTransaction';
import { MAX_NOTES_PER_TRIP, type NoteProposal } from './mcp/noteProposal';

export type RawNote = {
  _id: mongo.ObjectId;
  trip: mongo.ObjectId;
  text: string;
  createdBy: mongo.ObjectId;
  authorName?: string;
  attachments?: { key: string }[];
  pinned?: boolean;
  plannedAt?: Date | null;
  plannedDayNumber?: number | null;
  createdAt?: Date;
  updatedAt?: Date;
};

function hmac(secret: string, payload: unknown) {
  return createHmac('sha256', secret).update(JSON.stringify(payload)).digest('hex');
}

export function noteRevision(secret: string, tripId: string, doc: RawNote) {
  return hmac(secret, {
    domain: 'note/v1',
    tripId: tripId.toLowerCase(),
    id: doc._id.toString(),
    text: doc.text,
    pinned: doc.pinned === true,
    plannedAt: doc.plannedAt ? doc.plannedAt.toISOString() : null,
    plannedDayNumber: doc.plannedDayNumber ?? null,
    attachmentKeys: (doc.attachments ?? []).map((a) => a.key).sort(),
  });
}

export function notesCollectionRevision(secret: string, tripId: string, docs: readonly RawNote[]) {
  return hmac(secret, {
    domain: 'notes/v1',
    tripId: tripId.toLowerCase(),
    notes: [...docs]
      .sort((a, b) => a._id.toString().localeCompare(b._id.toString()))
      .map((doc) => ({
        id: doc._id.toString(),
        pinned: doc.pinned === true,
        updatedAt: doc.updatedAt ? doc.updatedAt.toISOString() : null,
      })),
  });
}

export function readTripNotes(db: mongo.Db, actorId: string, tripId: string, secret: string) {
  return withTripReadInDatabase(db, tripId, actorId, async (_session, options) => {
    const trip = new mongo.ObjectId(tripId);
    const docs = await db
      .collection<RawNote>('notes')
      .find(
        { trip },
        {
          ...options(),
          // Read attachments.key only for revision integrity; never expose keys or attachment objects.
          projection: {
            text: 1,
            authorName: 1,
            pinned: 1,
            plannedAt: 1,
            plannedDayNumber: 1,
            createdAt: 1,
            updatedAt: 1,
            'attachments.key': 1,
          },
        }
      )
      .sort({ pinned: -1, createdAt: -1, _id: -1 })
      .toArray();

    return {
      tripId: tripId.toLowerCase(),
      revision: notesCollectionRevision(secret, tripId, docs),
      notes: docs.map((doc) => ({
        id: doc._id.toString(),
        text: doc.text,
        authorName: doc.authorName ?? '',
        pinned: doc.pinned === true,
        plannedAt: doc.plannedAt ? doc.plannedAt.toISOString() : null,
        plannedDayNumber: doc.plannedDayNumber ?? null,
        updatedAt: (doc.updatedAt ?? doc.createdAt ?? new Date(0)).toISOString(),
        revision: noteRevision(secret, tripId, doc),
      })),
    };
  });
}

export async function applyNoteProposalInTransaction(
  db: mongo.Db,
  options: TransactionOptions,
  actorId: string,
  tripId: string,
  proposal: NoteProposal,
  secret: string
): Promise<'applied' | 'conflict' | 'invalid'> {
  const tripObj = new mongo.ObjectId(tripId);
  const actorObj = new mongo.ObjectId(actorId);
  const col = db.collection<RawNote>('notes');

  if (!('noteId' in proposal)) {
    const docs = await col
      .find({ trip: tripObj }, { ...options(), projection: { _id: 1, pinned: 1, updatedAt: 1 } })
      .toArray();
    if (notesCollectionRevision(secret, tripId, docs) !== proposal.expectedRevision)
      return 'conflict';
    if (docs.length >= MAX_NOTES_PER_TRIP) return 'invalid';

    const author = await db
      .collection<{ displayName?: string }>('users')
      .findOne({ _id: actorObj }, { ...options(), projection: { displayName: 1 } });
    const now = new Date();
    await col.insertOne(
      {
        _id: new mongo.ObjectId(),
        trip: tripObj,
        text: proposal.text,
        createdBy: actorObj,
        authorName: author?.displayName ?? '',
        attachments: [],
        pinned: proposal.pinned ?? false,
        plannedAt: null,
        plannedDayNumber: null,
        createdAt: now,
        updatedAt: now,
      },
      options()
    );
    return 'applied';
  }

  const targetObj = new mongo.ObjectId(proposal.noteId);
  const current = await col.findOne(
    { _id: targetObj, trip: tripObj },
    {
      ...options(),
      projection: {
        text: 1,
        pinned: 1,
        plannedAt: 1,
        plannedDayNumber: 1,
        'attachments.key': 1,
      },
    }
  );
  if (!current || noteRevision(secret, tripId, current) !== proposal.expectedRevision)
    return 'conflict';

  const set: Record<string, unknown> = { updatedAt: new Date() };
  if (proposal.text !== undefined) set.text = proposal.text;
  if (proposal.pinned !== undefined) set.pinned = proposal.pinned;
  await col.updateOne({ _id: targetObj, trip: tripObj }, { $set: set }, options());
  return 'applied';
}
