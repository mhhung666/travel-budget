import type { ClientSession, QueryFilter } from 'mongoose';
import {
  friendNotificationTypes,
  tripNotificationTypes,
  inboxLimit,
  type Inbox,
  type InboxItem,
  type InboxCommand,
  type InboxResult,
} from '@travel-budget/contracts';
import { Notification, Trip, type NotificationDoc } from '@/models';
import { dbConnect } from '@/lib/mongodb';

// Membership and notifications must describe the same point in time. A stale row
// (for example from an older delivery worker) is not evidence of trip access.
async function withInbox<T>(
  user: string,
  work: (scope: QueryFilter<NotificationDoc>, session: ClientSession) => Promise<T>
): Promise<T> {
  const db = await dbConnect();
  return db.connection.transaction(
    async (session) => {
      const trips = await Trip.find({
        'members.user': user,
        expenseDeliveryDeleting: { $ne: true },
      })
        .select('_id')
        .session(session)
        .lean();
      return work(
        {
          user,
          $or: [
            { type: { $in: [...friendNotificationTypes] }, trip: null },
            { type: { $in: [...tripNotificationTypes] }, trip: { $in: trips.map((t) => t._id) } },
          ],
        },
        session
      );
    },
    { readConcern: { level: 'snapshot' }, readPreference: 'primary' }
  );
}

export function countUnreadNotifications(user: string) {
  return withInbox(user, async (scope, session) => ({
    count: await Notification.countDocuments({ ...scope, read: false }).session(session),
  }));
}

export function readInbox(user: string): Promise<Inbox> {
  return withInbox(user, async (scope, session) => {
    const docs = await Notification.find(scope)
      .select('type trip tripName actorName meta.description createdAt read')
      .sort({ createdAt: -1, _id: -1 })
      .limit(inboxLimit)
      .session(session)
      .lean();
    const unreadCount = await Notification.countDocuments({ ...scope, read: false }).session(
      session
    );
    const items = docs.map((n): InboxItem => {
      const summary = {
        id: n._id.toString(),
        createdAt: n.createdAt.toISOString(),
        actorName: n.actorName ?? '',
        read: n.read,
      };
      if (n.type === 'friend_request' || n.type === 'friend_accepted')
        return { ...summary, type: n.type, tripId: null };
      const description = (n.meta as { description?: unknown } | null)?.description;
      return {
        ...summary,
        type: n.type,
        tripId: n.trip!.toString(),
        tripName: n.tripName ?? '',
        description:
          (n.type === 'expense_added' || n.type === 'expense_comment_added') &&
          typeof description === 'string'
            ? description
            : '',
      };
    });
    return { items, unreadCount };
  });
}

/** A tap is authorized by the server, including repeat taps on already read entries. */
export function markInboxRead(user: string, command: InboxCommand): Promise<InboxResult | null> {
  return withInbox<InboxResult | null>(user, async (scope, session) => {
    if (command.action === 'all') {
      // Bound retries to the head seen by this reader. An arrival after it stays unread.
      const head = await Notification.findOne({ ...scope, _id: command.throughId })
        .select('createdAt')
        .session(session)
        .lean();
      if (!head) return null;
      await Notification.updateMany(
        {
          ...scope,
          read: false,
          $and: [
            {
              $or: [
                { createdAt: { $lt: head.createdAt } },
                { createdAt: head.createdAt, _id: { $lte: head._id } },
              ],
            },
          ],
        },
        { $set: { read: true } },
        { session }
      );
      return { target: 'all' };
    }
    const row = await Notification.findOneAndUpdate(
      { ...scope, _id: command.id },
      { $set: { read: true } },
      { session }
    )
      .select('type trip')
      .lean();
    if (!row) return null;
    if (row.type === 'friend_request' || row.type === 'friend_accepted')
      return { target: 'friends' };
    const target =
      row.type === 'payment_recorded'
        ? 'settlement'
        : row.type === 'member_joined'
          ? 'trip'
          : 'expenses';
    return { target, tripId: row.trip!.toString() };
  });
}
