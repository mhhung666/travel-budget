import { createHash, randomBytes } from 'node:crypto';
import mongoose, { mongo } from 'mongoose';
import type { FriendLink, FriendLinkChange, FriendLookup, FriendProfile } from '@/types';
import { friendshipPairKey } from '@/models';
import { tripInviterMarker } from './tripInviter';
import { lockRealAccounts, withAccountWrite } from './accountWriteTransaction';
import type { TransactionOptions } from './mongoDeadline';
import { dbConnect } from './mongodb';

export class FriendshipError extends Error {
  constructor(
    public code:
      | 'VALIDATION_ERROR'
      | 'NOT_FOUND'
      | 'ALREADY_FRIENDS'
      | 'REQUEST_PENDING'
      | 'RATE_LIMITED'
      | 'INVITATION_INVALID'
      | 'CONFLICT',
    public retryAfter?: number
  ) {
    super(code);
  }
}

const hour = 3_600_000;
const day = 24 * hour;
type StoredLink = { code: string; expiresAt: Date } | null;
type Preferences = {
  _id: mongo.ObjectId;
  link?: StoredLink;
  blocked?: mongo.ObjectId[];
  prompted?: mongo.ObjectId[];
};
type Counter = { _id: string; count: number; expiresAt: Date };
type Profile = { _id: mongo.ObjectId; username: string; displayName: string; avatarUrl?: string };
const preferences = () => mongoose.connection.db!.collection<Preferences>('friendpreferences');
const profileFields = { username: 1, displayName: 1, avatarUrl: 1 };
const profiles = () => mongoose.connection.db!.collection<Profile>('users');
function profile(user: Profile): FriendProfile {
  return {
    id: user._id.toHexString(),
    username: user.username,
    display_name: user.displayName,
    avatar_url: user.avatarUrl ?? null,
  };
}

// Shared across workers. Fixed windows, independent of TTL cleanup. Never log/store the search term.
async function takeQuota(
  key: string,
  windowMs: number,
  limit: number,
  options?: TransactionOptions
) {
  const now = Date.now();
  const window = Math.floor(now / windowMs);
  const expiresAt = new Date((window + 1) * windowMs);
  const _id = createHash('sha256')
    .update(key + ':' + window)
    .digest('hex');
  const row = await mongoose.connection
    .db!.collection<Counter>('friendlimits')
    .findOneAndUpdate(
      { _id },
      { $inc: { count: 1 }, $setOnInsert: { expiresAt } },
      { ...options?.(), upsert: true, returnDocument: 'after' }
    );
  if (!row || row.count > limit)
    throw new FriendshipError('RATE_LIMITED', Math.ceil((expiresAt.getTime() - now) / 1000));
}

/** Absent on first visit, null after explicit revocation. A stale tab cannot rotate a newer link. */
export async function ownFriendLink(
  actorId: string,
  change?: FriendLinkChange
): Promise<FriendLink | null> {
  await dbConnect();
  const _id = new mongo.ObjectId(actorId);
  const read = async (options?: TransactionOptions) =>
    (await preferences().findOne({ _id }, { ...options?.(), projection: { link: 1 } }))?.link;
  const reusable = (link?: StoredLink): link is StoredLink =>
    link === null || (link !== undefined && link.expiresAt.getTime() > Date.now());
  const dto = (link: StoredLink) =>
    link && { code: link.code, expires_at: link.expiresAt.toISOString() };
  // A tab regaining focus should not write to the account. Recheck after locking
  // before issuing a first or replacement link in case another tab got there first.
  if (!change) {
    const link = await read();
    if (reusable(link)) return dto(link);
  }
  const result = await withAccountWrite([actorId], async (options) => {
    const previous = await read(options);
    if (change && (previous?.code ?? null) !== change.previous)
      throw new FriendshipError('CONFLICT');
    if (!change && reusable(previous)) return { link: previous };
    const link =
      change?.action === 'revoke'
        ? null
        : {
            code: randomBytes(32).toString('base64url'),
            expiresAt: new Date(Date.now() + 7 * day),
          };
    await preferences().updateOne({ _id }, { $set: { link } }, { ...options(), upsert: true });
    return { link };
  });
  if (!result) throw new FriendshipError('NOT_FOUND');
  return dto(result.link);
}

async function blocked(actor: mongo.ObjectId, peer: mongo.ObjectId, options?: TransactionOptions) {
  return preferences().findOne(
    {
      $or: [
        { _id: actor, blocked: peer },
        { _id: peer, blocked: actor },
      ],
    },
    { ...options?.(), projection: { _id: 1 } }
  );
}

export async function lookupFriend(actorId: string, lookup: FriendLookup): Promise<FriendProfile> {
  await dbConnect();
  await takeQuota('lookup:' + actorId, 60_000, 20);
  const byLink = 'code' in lookup;
  const missing = new FriendshipError(byLink ? 'INVITATION_INVALID' : 'NOT_FOUND');
  const owner = byLink
    ? await preferences().findOne(
        { 'link.code': lookup.code, 'link.expiresAt': { $gt: new Date() } },
        { projection: { _id: 1 } }
      )
    : null;
  if (byLink && !owner) throw missing;
  const user = await profiles().findOne(
    { ...(byLink ? { _id: owner!._id } : { username: lookup.username }), isVirtual: { $ne: true } },
    { projection: profileFields, ...(!byLink && { collation: { locale: 'en', strength: 2 } }) }
  );
  if (!user || (await blocked(new mongo.ObjectId(actorId), user._id))) throw missing;
  return profile(user);
}

// The account locks serialize link rotation, blocking, deletion and every new request.
// A failed relationship write rolls back its allowance, including duplicate-key races.
export async function reserveInvitation(
  actorId: string,
  targetId: string,
  options: TransactionOptions,
  code?: string
) {
  const actor = new mongo.ObjectId(actorId);
  const peer = new mongo.ObjectId(targetId);
  if (code) await requireFriendLink(targetId, code, options);
  if (await blocked(actor, peer, options)) throw new FriendshipError('NOT_FOUND');
  await takeQuota('send:' + actorId, hour, 20, options);
  await takeQuota('pair:' + actorId + ':' + targetId, day, 2, options);
}

export async function requireFriendLink(
  targetId: string,
  code: string,
  options?: TransactionOptions
) {
  const match = await preferences().findOne(
    { _id: new mongo.ObjectId(targetId), 'link.code': code, 'link.expiresAt': { $gt: new Date() } },
    { ...options?.(), projection: { _id: 1 } }
  );
  if (!match) throw new FriendshipError('INVITATION_INVALID');
}

/** Block only the sender of a specific, still-pending incoming request. */
export async function blockFriendRequest(actorId: string, id: string) {
  await dbConnect();
  const actor = new mongo.ObjectId(actorId);
  const requests = mongoose.connection.db!.collection('friendships');
  const filter = { _id: new mongo.ObjectId(id), recipient: actor, status: 'pending' };
  const row = await requests.findOne(filter, { projection: { requester: 1 } });
  if (!row) throw new FriendshipError('NOT_FOUND');
  const peer: mongo.ObjectId = row.requester;
  const result = await withAccountWrite([actorId, peer.toHexString()], async (options) => {
    const removed = await requests.deleteOne({ ...filter, requester: peer }, options());
    if (!removed.deletedCount) throw new FriendshipError('NOT_FOUND');
    await preferences().updateOne(
      { _id: actor },
      { $addToSet: { blocked: peer } },
      { ...options(), upsert: true }
    );
    return true;
  });
  if (!result) throw new FriendshipError('NOT_FOUND');
  return { blocked: true };
}

export async function readBlockedFriends(actorId: string) {
  await dbConnect();
  const prefs = await preferences().findOne(
    { _id: new mongo.ObjectId(actorId) },
    { projection: { blocked: 1 } }
  );
  if (!prefs?.blocked?.length) return [];
  const users = await profiles()
    .find({ _id: { $in: prefs.blocked }, isVirtual: { $ne: true } }, { projection: profileFields })
    .toArray();
  return users.map(profile);
}

export async function unblockFriend(actorId: string, peerId: string) {
  await dbConnect();
  const peer = new mongo.ObjectId(peerId);
  const result = await preferences().updateOne(
    { _id: new mongo.ObjectId(actorId), blocked: peer },
    { $pull: { blocked: peer } }
  );
  if (!result.modifiedCount) throw new FriendshipError('NOT_FOUND');
  return { blocked: false };
}

/** One non-blocking suggestion per viewer and sharing member, even across devices.
 * A plain code identifies only the trip. Label the first admin as such, never as the sender. */
export async function claimTripFriendPrompt(actorId: string, tripId: string, by?: string) {
  await dbConnect();
  const db = mongoose.connection.db!;
  const actor = new mongo.ObjectId(actorId);
  return withAccountWrite([actorId], async (options) => {
    // Recheck both current memberships in the snapshot before recording a personal preference.
    const trip = await db
      .collection<{
        hashCode: string;
        members: { user: mongo.ObjectId; role: string }[];
      }>('trips')
      .findOne(
        {
          _id: new mongo.ObjectId(tripId),
          'members.user': actor,
          expenseDeliveryDeleting: { $ne: true },
        },
        { ...options(), projection: { hashCode: 1, 'members.user': 1, 'members.role': 1 } }
      );
    const peer = trip?.members.find((member) =>
      by
        ? tripInviterMarker(trip.hashCode, member.user.toHexString()) === by
        : member.role === 'admin'
    )?.user;
    if (!peer || peer.equals(actor) || (await blocked(actor, peer, options))) return null;
    const pairKey = friendshipPairKey(actorId, peer.toHexString());
    if (
      await db
        .collection('friendships')
        .findOne({ pairKey }, { ...options(), projection: { _id: 1 } })
    )
      return null;
    if (!(await lockRealAccounts(db, [peer.toHexString()], options))) return null;
    const user = await profiles().findOne(
      { _id: peer, isVirtual: { $ne: true } },
      { ...options(), projection: profileFields }
    );
    if (!user) return null;
    const seen = await preferences().updateOne(
      { _id: actor },
      { $addToSet: { prompted: peer } },
      { ...options(), upsert: true }
    );
    if (!seen.modifiedCount && !seen.upsertedCount) return null;
    return { user: profile(user), organizer: !by };
  });
}
