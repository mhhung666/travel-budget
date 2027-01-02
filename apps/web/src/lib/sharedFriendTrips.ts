import mongoose, { mongo } from 'mongoose';
import { dbConnect } from '@/lib/mongodb';
import { toDateOnly } from '@/lib/itineraryDayTarget';
import type { SharedFriendTrips } from '@/types';

type Trip = {
  name: string;
  startDate?: Date | null;
  shared: mongo.ObjectId[];
};

type Match = { name: string; date: string | null; count: number };

/** Keep the latest started trip, otherwise the nearest planned one, then the newest undated one. */
function moreRecent(date: string | null, previous: string | null, today: string) {
  if (!date) return false;
  if (!previous) return true;
  if (previous > today) return date < previous;
  return date <= today && date > previous;
}

/** A viewer-scoped list, with no client-supplied trip or friend IDs. Project only mutual
 * membership and the display fields. No per-trip/member queries or public share codes. */
export async function readSharedFriendTrips(
  actorId: string,
  today: string
): Promise<SharedFriendTrips> {
  await dbConnect();
  const db = mongoose.connection.db!;
  const actor = new mongo.ObjectId(actorId);
  const friends = await db
    .collection('friendships')
    .aggregate<{ peer: mongo.ObjectId }>([
      { $match: { status: 'accepted', $or: [{ requester: actor }, { recipient: actor }] } },
      {
        $project: { peer: { $cond: [{ $eq: ['$requester', actor] }, '$recipient', '$requester'] } },
      },
      {
        $lookup: {
          from: 'users',
          localField: 'peer',
          foreignField: '_id',
          pipeline: [{ $match: { isVirtual: { $ne: true } } }, { $project: { _id: 1 } }],
          as: 'account',
        },
      },
      { $match: { 'account.0': { $exists: true } } },
      { $project: { _id: 0, peer: 1 } },
    ])
    .toArray();
  if (!friends.length) return {};
  const peers = friends.map(({ peer }) => peer);
  const trips = db.collection('trips').aggregate<Trip>([
    { $match: { 'members.user': actor, expenseDeliveryDeleting: { $ne: true } } },
    {
      $project: {
        name: 1,
        startDate: 1,
        createdAt: 1,
        shared: { $setIntersection: ['$members.user', peers] },
      },
    },
    { $match: { 'shared.0': { $exists: true } } },
    { $sort: { createdAt: -1, _id: -1 } },
  ]);
  const matches = new Map<string, Match>();
  for await (const trip of trips) {
    const date = toDateOnly(trip.startDate);
    for (const peer of trip.shared) {
      const key = peer.toHexString();
      const previous = matches.get(key);
      if (!previous || moreRecent(date, previous.date, today)) {
        matches.set(key, { name: trip.name, date, count: (previous?.count ?? 0) + 1 });
      } else previous.count++;
    }
  }
  return Object.fromEntries(
    [...matches].map(([id, { count, name, date }]) => [
      id,
      {
        count,
        name,
        when: !date ? 'undated' : date > today ? 'next' : 'latest',
      },
    ])
  );
}
