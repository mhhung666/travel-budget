import { isValidObjectId } from 'mongoose';
import { dbConnect } from '@/lib/mongodb';
import { withAccountWrite } from './accountWriteTransaction';
import { Friendship, friendshipPairKey, User } from '@/models';
import type { FriendItem, FriendsData, FriendshipStatus } from '@/types';
import { logger } from '@/lib/logger';
import { notify } from '@/lib/notify';
import { FRIEND_REMINDER_INTERVAL } from '@/constants/friends';
import { FriendshipError, requireFriendLink, reserveInvitation } from './friendInvitations';

export { FriendshipError };

type FriendUser = {
  _id: { toString(): string };
  username: string;
  displayName: string;
  avatarUrl?: string | null;
  isVirtual?: boolean | null;
} | null;
type FriendRow = {
  _id: { toString(): string };
  requester: FriendUser;
  recipient: FriendUser;
  status: FriendshipStatus;
  createdAt: Date;
  lastSentAt?: Date;
};
/** Authenticated actor only; friendships grant no trip authorization. Two batched populates. */
export async function readFriends(actorId: string): Promise<FriendsData> {
  await dbConnect();
  const rows = await Friendship.find({ $or: [{ requester: actorId }, { recipient: actorId }] })
    .populate('requester', 'username displayName avatarUrl isVirtual')
    .populate('recipient', 'username displayName avatarUrl isVirtual')
    .sort({ createdAt: -1, _id: -1 })
    .lean<FriendRow[]>();
  const data: FriendsData = { friends: [], incoming: [], outgoing: [] };
  for (const row of rows) {
    if (!row.requester || !row.recipient || row.requester.isVirtual || row.recipient.isVirtual)
      continue;
    const requestedByMe = row.requester._id.toString() === actorId;
    const other = requestedByMe ? row.recipient : row.requester;
    const item: FriendItem = {
      id: row._id.toString(),
      status: row.status,
      requested_by_me: requestedByMe,
      user: {
        id: other._id.toString(),
        username: other.username,
        display_name: other.displayName,
        avatar_url: other.avatarUrl ?? null,
      },
      created_at: row.createdAt.toISOString(),
      ...(requestedByMe &&
        row.status === 'pending' &&
        row.lastSentAt && {
          last_sent_at: row.lastSentAt.toISOString(),
        }),
    };
    if (row.status === 'accepted') data.friends.push(item);
    else if (requestedByMe) data.outgoing.push(item);
    else data.incoming.push(item);
  }
  return data;
}
async function sendNotice(
  actorId: string,
  recipientId: string,
  type: 'friend_request' | 'friend_accepted'
) {
  // The relationship is already committed. Secondary failures must not encourage resubmission.
  try {
    await notify({ actorId, type, recipientIds: [recipientId] });
  } catch {
    logger.error('Friend notification failed');
  }
}
type Existing = {
  _id: { toString(): string };
  status: FriendshipStatus;
  requester: { toString(): string };
};
async function resolveInvitation(
  actorId: string,
  pairKey: string,
  existing: Existing,
  code?: string
) {
  if (existing.status === 'accepted') throw new FriendshipError('ALREADY_FRIENDS');
  if (existing.requester.toString() === actorId) throw new FriendshipError('REQUEST_PENDING');
  const filter = { _id: existing._id, pairKey, status: 'pending', recipient: actorId } as const;
  const update = { $set: { status: 'accepted' } } as const;
  const sender = existing.requester.toString();
  const changed = code
    ? await withAccountWrite([actorId, sender], async (options) => {
        await requireFriendLink(sender, code, options);
        return Friendship.updateOne(filter, update, options());
      })
    : await Friendship.updateOne(filter, update);
  // A parallel cancellation/acceptance must not be reported as our success or notify again.
  if (changed?.matchedCount !== 1) throw new FriendshipError('NOT_FOUND');
  await sendNotice(actorId, existing.requester.toString(), 'friend_accepted');
  return { status: 'accepted' as const };
}
export async function inviteFriend(
  actorId: string,
  targetUserId: string,
  code?: string
): Promise<{ status: FriendshipStatus }> {
  if (typeof targetUserId !== 'string' || !isValidObjectId(targetUserId))
    throw new FriendshipError('VALIDATION_ERROR');
  targetUserId = targetUserId.toLowerCase();
  if (targetUserId === actorId.toLowerCase()) throw new FriendshipError('VALIDATION_ERROR');
  await dbConnect();
  if (code) await requireFriendLink(targetUserId, code);
  const target = await User.findById(targetUserId)
    .select('isVirtual')
    .lean<{ isVirtual?: boolean | null } | null>();
  if (!target) throw new FriendshipError('NOT_FOUND');
  if (target.isVirtual) throw new FriendshipError('VALIDATION_ERROR');
  const pairKey = friendshipPairKey(actorId, targetUserId);
  const existing = await Friendship.findOne({ pairKey })
    .select('status requester')
    .lean<Existing | null>();
  if (existing) return resolveInvitation(actorId, pairKey, existing, code);
  try {
    const created = await withAccountWrite([actorId, targetUserId], async (options) => {
      await reserveInvitation(actorId, targetUserId, options, code);
      return Friendship.create([{ requester: actorId, recipient: targetUserId }], options());
    });
    if (!created) throw new FriendshipError('NOT_FOUND');
  } catch (error) {
    if ((error as { code?: number }).code !== 11000) throw error;
    // Both directions may race on the unique pair. Re-read and follow the same state machine.
    const winner = await Friendship.findOne({ pairKey })
      .select('status requester')
      .lean<Existing | null>();
    if (!winner) throw new FriendshipError('NOT_FOUND');
    return resolveInvitation(actorId, pairKey, winner, code);
  }
  await sendNotice(actorId, targetUserId, 'friend_request');
  return { status: 'pending' };
}
export async function acceptFriend(actorId: string, friendshipId: string) {
  if (typeof friendshipId !== 'string' || !isValidObjectId(friendshipId))
    throw new FriendshipError('NOT_FOUND');
  await dbConnect();
  const updated = await Friendship.findOneAndUpdate(
    { _id: friendshipId, recipient: actorId, status: 'pending' },
    { $set: { status: 'accepted' } },
    { returnDocument: 'after' }
  )
    .select('requester')
    .lean<{ requester: { toString(): string } } | null>();
  if (!updated) throw new FriendshipError('NOT_FOUND');
  await sendNotice(actorId, updated.requester.toString(), 'friend_accepted');
  return { status: 'accepted' as const };
}
export async function deleteFriend(
  actorId: string,
  friendshipId: string,
  action: 'decline' | 'withdraw' | 'cancel' | 'remove'
) {
  if (typeof friendshipId !== 'string' || !isValidObjectId(friendshipId))
    throw new FriendshipError('NOT_FOUND');
  await dbConnect();
  const result = await Friendship.deleteOne({
    _id: friendshipId,
    status: action === 'remove' ? 'accepted' : 'pending',
    ...(action === 'decline'
      ? { recipient: actorId }
      : action === 'withdraw'
        ? { requester: actorId }
        : { $or: [{ requester: actorId }, { recipient: actorId }] }),
  });
  if (result.deletedCount !== 1) throw new FriendshipError('NOT_FOUND');
  return { deleted: true as const };
}

/** Submit a reminder against the original pending row. Never withdraw and recreate it. */
export async function remindFriend(actorId: string, friendshipId: string) {
  await dbConnect();
  const filter = { _id: friendshipId, requester: actorId, status: 'pending' } as const;
  const request = await Friendship.findOne(filter).select('recipient').lean();
  if (!request) throw new FriendshipError('NOT_FOUND');
  const recipient = request.recipient.toString();
  const sent = await withAccountWrite([actorId, recipient], async (options) => {
    const now = new Date();
    const before = new Date(now.getTime() - FRIEND_REMINDER_INTERVAL);
    const result = await Friendship.updateOne(
      {
        ...filter,
        recipient,
        createdAt: { $lte: before },
        $or: [{ lastSentAt: { $exists: false } }, { lastSentAt: { $lte: before } }],
      },
      { $set: { lastSentAt: now } },
      options()
    );
    if (!result.modifiedCount) {
      const pending = await Friendship.exists(filter).setOptions(options());
      throw new FriendshipError(pending ? 'RATE_LIMITED' : 'NOT_FOUND');
    }
    await reserveInvitation(actorId, recipient, options);
    return now;
  });
  if (!sent) throw new FriendshipError('NOT_FOUND');
  await sendNotice(actorId, recipient, 'friend_request');
  return { last_sent_at: sent.toISOString() };
}
