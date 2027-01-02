'use server';
import type { z } from 'zod';
import { withAuth } from './withAuth';
import { accountMismatch } from './accountScope';
import type { ActionResult } from './types';
import type { FriendLinkChange, FriendLookup } from '@/types';
import { readSharedFriendTrips } from '@/lib/sharedFriendTrips';
import { getTripMembership } from '@/lib/permissions';
import { logger } from '@/lib/logger';
import {
  FriendshipError,
  readFriends,
  inviteFriend,
  acceptFriend,
  deleteFriend,
  remindFriend,
} from '@/lib/friends';
import {
  blockFriendRequest,
  claimTripFriendPrompt,
  lookupFriend,
  ownFriendLink,
  readBlockedFriends,
  unblockFriend,
} from '@/lib/friendInvitations';
import {
  calendarDateSchema,
  friendLinkChangeSchema,
  friendLinkCodeSchema,
  friendLookupSchema,
  objectIdSchema,
  tripFriendPromptSchema,
} from '@/lib/validation';

function parse<T>(schema: z.ZodType<T>, value: unknown) {
  const checked = schema.safeParse(value);
  if (!checked.success) throw new FriendshipError('VALIDATION_ERROR');
  return checked.data;
}

async function run<T>(work: () => Promise<T>): Promise<ActionResult<T>> {
  try {
    return { success: true, data: await work() };
  } catch (error) {
    if (error instanceof FriendshipError)
      return {
        success: false,
        error: error.code,
        code:
          error.code === 'ALREADY_FRIENDS' || error.code === 'REQUEST_PENDING'
            ? 'CONFLICT'
            : error.code,
        ...(error.retryAfter && { retryAfter: error.retryAfter }),
      };
    logger.error('Friend operation failed');
    return { success: false, error: 'INTERNAL_ERROR', code: 'INTERNAL_ERROR' };
  }
}

export const getFriends = withAuth(
  async (session, expectedAccount?: string) =>
    accountMismatch(session, expectedAccount) ?? run(() => readFriends(session.userId))
);

export const getSharedFriendTrips = withAuth(
  async (session, today: string, expectedAccount: string) =>
    accountMismatch(session, expectedAccount) ??
    run(() => readSharedFriendTrips(session.userId, parse(calendarDateSchema, today)))
);

export const getFriendLink = withAuth(
  async (session, expectedAccount: string) =>
    accountMismatch(session, expectedAccount) ?? run(() => ownFriendLink(session.userId))
);

export const changeFriendLink = withAuth(
  async (session, change: FriendLinkChange, expectedAccount: string) =>
    accountMismatch(session, expectedAccount) ??
    run(() => ownFriendLink(session.userId, parse(friendLinkChangeSchema, change)))
);

export const findFriend = withAuth(
  async (session, lookup: FriendLookup, expectedAccount: string) =>
    accountMismatch(session, expectedAccount) ??
    run(() => lookupFriend(session.userId, parse(friendLookupSchema, lookup)))
);

export const sendFriendRequest = withAuth(
  async (session, targetUserId: string, expectedAccount?: string, code?: string) =>
    accountMismatch(session, expectedAccount) ??
    run(() =>
      inviteFriend(
        session.userId,
        targetUserId,
        code === undefined ? undefined : parse(friendLinkCodeSchema, code)
      )
    )
);

export const resendFriendRequest = withAuth(
  async (session, id: string, expectedAccount: string) =>
    accountMismatch(session, expectedAccount) ??
    run(() => remindFriend(session.userId, parse(objectIdSchema, id)))
);

export const acceptFriendRequest = withAuth(
  async (session, id: string, expectedAccount?: string) =>
    accountMismatch(session, expectedAccount) ?? run(() => acceptFriend(session.userId, id))
);

export const declineFriendRequest = withAuth(
  async (session, id: string, expectedAccount?: string) =>
    accountMismatch(session, expectedAccount) ??
    run(() => deleteFriend(session.userId, id, 'cancel'))
);

export const removeFriend = withAuth(
  async (session, id: string, expectedAccount?: string) =>
    accountMismatch(session, expectedAccount) ??
    run(() => deleteFriend(session.userId, id, 'remove'))
);

export const blockFriendInvites = withAuth(
  async (session, id: string, expectedAccount: string) =>
    accountMismatch(session, expectedAccount) ??
    run(() => blockFriendRequest(session.userId, parse(objectIdSchema, id)))
);

export const getBlockedFriends = withAuth(
  async (session, expectedAccount: string) =>
    accountMismatch(session, expectedAccount) ?? run(() => readBlockedFriends(session.userId))
);

export const unblockFriendInvites = withAuth(
  async (session, id: string, expectedAccount: string) =>
    accountMismatch(session, expectedAccount) ??
    run(() => unblockFriend(session.userId, parse(objectIdSchema, id)))
);

export const takeTripFriendPrompt = withAuth(
  async (session, input: { tripId: string; by?: string }, expectedAccount: string) =>
    accountMismatch(session, expectedAccount) ??
    run(async () => {
      const { tripId, by } = parse(tripFriendPromptSchema, input);
      const membership = await getTripMembership(session.userId, tripId, {
        validateChildren: false,
        excludeDeleting: true,
      });
      if (!membership) throw new FriendshipError('NOT_FOUND');
      return claimTripFriendPrompt(session.userId, membership.tripId, by);
    })
);
