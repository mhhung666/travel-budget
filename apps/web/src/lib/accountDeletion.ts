import { createHash, randomUUID } from 'node:crypto';
import { mongo } from 'mongoose';
import type { WebSessionDoc } from '@/models/WebSession';
import type { SessionPayload } from './auth';
import type { AccountContext } from './accountEntry';
import { AccountManagementError } from './accountManagementError';
import { verifyAccountPassword } from './accountPassword';
import { retireDeletedAvatar } from './avatarWrite';
import { withMongoTransaction, type TransactionOptions } from './mongoDeadline';
import { deleteAccountSchema } from './validation';

type Member = { user: mongo.ObjectId; role: string; archivedAt?: Date | null };
type Receipt = { _id: string; expiresAt: Date };
const receipts = (db: mongo.Db) => db.collection<Receipt>('accountdeletionreceipts');
const receiptId = (owner: string, requestId: string) =>
  createHash('sha256')
    .update(owner + ':' + requestId)
    .digest('hex');

export async function deletionConfirmed(db: mongo.Db, owner: string, requestId: string) {
  return Boolean(
    await receipts(db).findOne(
      {
        _id: receiptId(owner, requestId),
        expiresAt: { $gt: new Date() },
      },
      { readConcern: { level: 'majority' }, readPreference: 'primary' }
    )
  );
}

// Account-wide membership inventory. No trip identifiers or roles from the caller.
export async function deletionPreview(db: mongo.Db, actor: SessionPayload) {
  const user = new mongo.ObjectId(actor.userId);
  const account = await db
    .collection('users')
    .findOne({ _id: user, isVirtual: { $ne: true } }, { projection: { username: 1 } });
  if (!account) throw new AccountManagementError('UNAUTHORIZED');
  const trips = await db
    .collection<{ name: string; hashCode: string; members: Member[] }>('trips')
    .find(
      { 'members.user': user },
      {
        projection: {
          name: 1,
          hashCode: 1,
          'members.user': 1,
          'members.role': 1,
          'members.archivedAt': 1,
        },
      }
    )
    .sort({ name: 1, _id: 1 })
    .toArray();
  const others = trips.flatMap((trip) =>
    trip.members.filter((m) => m.role === 'admin' && !m.user.equals(user)).map((m) => m.user)
  );
  const admins = new Set(
    (
      await db
        .collection('users')
        .distinct('_id', { _id: { $in: others }, isVirtual: { $ne: true } })
    ).map((id) => id.toHexString())
  );
  return {
    username: String(account.username),
    trips: trips.map((trip) => {
      const self = trip.members.find((m) => m.user.equals(user))!;
      return {
        name: trip.name,
        code: trip.hashCode,
        archived: !!self.archivedAt,
        soleAdmin:
          self.role === 'admin' &&
          !trip.members.some((m) => m.role === 'admin' && admins.has(m.user.toHexString())),
      };
    }),
  };
}

export type DeletionPreview = Awaited<ReturnType<typeof deletionPreview>>;

// Match by identity, even if the author renamed their account or two people
// shared a display name. Keep the original records, amounts and uploaded files.
async function anonymizeSharedNames(
  db: mongo.Db,
  options: TransactionOptions,
  user: mongo.ObjectId,
  deletedName: string
) {
  const id = user.toHexString();
  for (const [collection, owner, name, value] of [
    ['notifications', 'actor', 'actorName', user],
    ['activitylogs', 'actor', 'actorName', user],
    ['comments', 'author', 'authorName', user],
    ['notes', 'createdBy', 'authorName', user],
    ['photos', 'uploadedBy', 'uploadedByName', user],
    ['expenses', 'expenseDeliveryEvent.actorId', 'expenseDeliveryEvent.actorName', id],
    ['mutationrequests', 'payment.fromId', 'payment.fromName', id],
    ['mutationrequests', 'payment.toId', 'payment.toName', id],
    ['mcpledgerdrafts', 'before.payerId', 'before.payerName', id],
  ] as const) {
    await db
      .collection(collection)
      .updateMany({ [owner]: value }, { $set: { [name]: deletedName } }, options());
  }

  // Other members' drafts keep a roster and the pre-edit state. Only touch
  // existing references so we never add this account to an unrelated draft.
  for (const [collection, array, owner, name] of [
    ['mcpledgerdrafts', 'members', 'id', 'displayName'],
    ['mcpledgerdrafts', 'before.splits', 'userId', 'displayName'],
    ['mcpchecklistdrafts', 'before.items', 'assigneeId', 'assigneeName'],
  ] as const) {
    await db
      .collection(collection)
      .updateMany(
        { [`${array}.${owner}`]: id },
        { $set: { [`${array}.$[item].${name}`]: deletedName } },
        { ...options(), arrayFilters: [{ [`item.${owner}`]: id }] }
      );
  }
  const storedName = `memberNames.${id}`;
  await db
    .collection('mcpchecklistdrafts')
    .updateMany(
      { [storedName]: { $exists: true } },
      { $set: { [storedName]: deletedName } },
      options()
    );
}

export async function permanentlyDeleteAccount(
  db: mongo.Db,
  actor: SessionPayload,
  context: AccountContext,
  raw: unknown,
  deletedName: string
) {
  const parsed = deleteAccountSchema.safeParse(raw);
  if (!parsed.success) throw new AccountManagementError('VALIDATION_ERROR');
  if (!actor.jti) throw new AccountManagementError('UNAUTHORIZED');
  const { current_password, requestId } = parsed.data;
  const actorId = actor.userId;
  const user = new mongo.ObjectId(actorId);
  const password = await verifyAccountPassword(db, actorId, current_password, context);
  const authVersion = actor.authVersion ?? 0;
  const alias = 'deleted-' + randomUUID();

  return db.client.withSession((session) =>
    withMongoTransaction(
      session,
      async (_, options) => {
        // Replace, never patch: no login, share code, avatar or profile survives.
        // Existing ledger and attachment references still resolve to the same id.
        // Joining and creating a trip write this user too, preventing write skew.
        const previous = await db.collection('users').findOneAndReplace(
          {
            _id: user,
            isVirtual: { $ne: true },
            password,
            $expr: { $eq: [{ $ifNull: ['$authVersion', 0] }, authVersion] },
          },
          {
            username: alias,
            displayName: deletedName,
            email: alias + '@example.invalid',
            password: '!',
            isVirtual: true,
            notifyByEmail: false,
          },
          { ...options(), returnDocument: 'before', projection: { avatarUrl: 1 } }
        );
        if (!previous) throw new AccountManagementError('UNAUTHORIZED');
        const caller = await db
          .collection<WebSessionDoc>('websessions')
          .deleteOne(
            { _id: actor.jti, user, authVersion, revokedAt: null, expiresAt: { $gt: new Date() } },
            options()
          );
        if (!caller.deletedCount) throw new AccountManagementError('UNAUTHORIZED');
        if (
          await db
            .collection('trips')
            .findOne({ 'members.user': user }, { ...options(), projection: { _id: 1 } })
        )
          throw new AccountManagementError('RESOURCE_CHANGED');

        await retireDeletedAvatar(db, options, actorId, previous.avatarUrl);
        for (const collection of [
          'websessions',
          'mobilesessions',
          'passwordresetcodes',
          'emailchangecodes',
          'pushsubscriptions',
          'notifications',
          'flightrecords',
          'stayrecords',
        ])
          await db.collection(collection).deleteMany({ user }, options());
        await db.collection('friendpreferences').deleteOne({ _id: user }, options());
        await db
          .collection<{ blocked: mongo.ObjectId[]; prompted: mongo.ObjectId[] }>(
            'friendpreferences'
          )
          .updateMany(
            { $or: [{ blocked: user }, { prompted: user }] },
            { $pull: { blocked: user, prompted: user } },
            options()
          );
        await db
          .collection('friendships')
          .deleteMany({ $or: [{ requester: user }, { recipient: user }] }, options());
        for (const collection of [
          'mcpoauthgrants',
          'mcpbudgetdrafts',
          'mcpchecklistdrafts',
          'mcpitinerarydrafts',
          'mcpledgerdrafts',
          'mcpmemberdrafts',
          'mcpnotedrafts',
          'mcptripdrafts',
        ])
          await db.collection(collection).deleteMany({ actorId }, options());
        await anonymizeSharedNames(db, options, user, deletedName);
        await receipts(db).insertOne(
          {
            _id: receiptId(actorId, requestId),
            expiresAt: new Date(Date.now() + 86400000),
          },
          options()
        );
        return { deleted: true as const };
      },
      {
        readConcern: { level: 'snapshot' },
        writeConcern: { w: 'majority' },
        readPreference: 'primary',
        budgetMS: 20000,
      }
    )
  );
}
