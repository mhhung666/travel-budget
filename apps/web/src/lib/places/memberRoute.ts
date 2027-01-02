import { createHash } from 'node:crypto';
import { mongo } from 'mongoose';
import type { TransactionOptions } from '@/lib/mongoDeadline';
import { TripWriteError, withTripWriteInDatabase } from '@/lib/tripWriteTransaction';
import type { RouteIssuePreference } from '@/lib/validation';
import { itineraryRoute, routeTicketFields, type RouteDay } from './itineraryRoute';

const projection = Object.fromEntries(
  [
    'dayNumber',
    'location',
    'activities._id',
    'activities.revision',
    'activities.type',
    'activities.title',
    'activities.time',
    'activities.endTime',
    'activities.endDayOffset',
    'activities.locationName',
    'activities.fromLocation',
    'activities.location',
    ...routeTicketFields,
  ].map((key) => [key, 1])
);

export async function readMemberRoute(
  db: mongo.Db,
  actor: string,
  tripId: string,
  options?: TransactionOptions
) {
  const trip = new mongo.ObjectId(tripId);
  const parent = await db.collection('trips').findOne(
    {
      _id: trip,
      'members.user': new mongo.ObjectId(actor),
      expenseDeliveryDeleting: { $ne: true },
    },
    { ...options?.(), projection: { 'members.$': 1, startDate: 1, endDate: 1 } }
  );
  if (!parent) throw new TripWriteError('NOT_FOUND');
  const ignored = new Set<string>(parent.members[0].ignoredRouteIssues);
  const days = await db
    .collection<RouteDay & { trip: mongo.ObjectId }>('itinerarydays')
    .find({ trip }, { ...options?.(), projection })
    .toArray();
  const ids = new Map(days.map((d) => [d.dayNumber, d._id]));
  const seen = new Map<string, number>();
  // Include the involved activities (with revisions) or stay points only.
  // Editing another activity on the same day must not revive this warning.
  return itineraryRoute(days, {
    startDate: parent.startDate,
    endDate: parent.endDate,
    onIssue(issue, ...sources) {
      const evidence = [
        actor,
        tripId,
        ids.get(issue.day),
        ids.get(issue.fromDay ?? issue.day),
        // Additional conflict labels are display-only. The same activity and
        // revision must still respect a member's earlier dismissal.
        issue.kind === 'conflict'
          ? { kind: issue.kind, day: issue.day, title: issue.title }
          : issue,
        sources,
      ];
      const key = createHash('sha256').update(JSON.stringify(evidence)).digest('hex');
      // Legacy activities without IDs can be identical within a day.
      const occurrence = seen.get(key) ?? 0;
      seen.set(key, occurrence + 1);
      issue.fingerprint = occurrence
        ? createHash('sha256')
            .update(key + occurrence)
            .digest('hex')
        : key;
      issue.ignored = ignored.has(issue.fingerprint);
    },
  });
}

export function saveRouteIssuePreference(db: mongo.Db, actor: string, input: RouteIssuePreference) {
  const { tripId, fingerprint, ignored } = input;
  return withTripWriteInDatabase(db, tripId, actor, async (_, options) => {
    const route = await readMemberRoute(db, actor, tripId, options);
    const target = route.issues.find((issue) => issue.fingerprint === fingerprint);
    if (!target) throw new TripWriteError('CONFLICT');
    target.ignored = ignored;
    // Prune stale fingerprints on each write, without changing the itinerary.
    const current = route.issues.flatMap((i) =>
      i.ignored && i.fingerprint ? [i.fingerprint] : []
    );
    const saved = await db
      .collection('trips')
      .updateOne(
        { _id: new mongo.ObjectId(tripId), 'members.user': new mongo.ObjectId(actor) },
        current.length
          ? { $set: { 'members.$.ignoredRouteIssues': current } }
          : { $unset: { 'members.$.ignoredRouteIssues': '' } },
        options()
      );
    if (!saved.matchedCount) throw new TripWriteError('FORBIDDEN');
    return route;
  });
}
