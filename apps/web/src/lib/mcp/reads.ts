import { mongo } from 'mongoose';
import { journeyConnections, travelTimeSchema } from '@travel-budget/contracts';
import { readBudget } from '@/lib/budgetRead';
import { sortActivities } from '@/lib/itineraryActivities';
import { dateForDayNumber, dayNumberForDate, toDateOnly } from '@/lib/itineraryDayTarget';
import type { LeanDay } from '@/lib/itineraryRead';
import { baseCurrency, validateLedgerChildrenBatch } from '@/lib/ledger';
import { withTripReadInDatabase } from '@/lib/tripWriteTransaction';
import type { ReadGrant } from './access';

export async function listTrips(db: mongo.Db, grant: ReadGrant) {
  const access = new Map(grant.trips.map((t) => [t.tripId, t.scopes]));
  const rows = await db
    .collection('trips')
    .find(
      {
        _id: { $in: grant.trips.map((t) => new mongo.ObjectId(t.tripId)) },
        'members.user': new mongo.ObjectId(grant.actorId),
        expenseDeliveryDeleting: { $ne: true },
      },
      {
        projection: {
          name: 1,
          startDate: 1,
          endDate: 1,
          baseCurrency: 1,
          'members.budget.baseCurrency': 1,
          'members.user': 1,
          'members.role': 1,
        },
      }
    )
    .sort({ startDate: -1, _id: 1 })
    .toArray();
  await validateLedgerChildrenBatch(db, rows);
  return {
    trips: rows.map((row) => {
      const tripId = row._id.toHexString();
      return {
        tripId,
        name: row.name,
        role:
          row.members?.find((m: { user: mongo.ObjectId }) => m.user.toString() === grant.actorId)
            ?.role === 'admin'
            ? 'admin'
            : 'member',
        startDate: toDateOnly(row.startDate),
        endDate: toDateOnly(row.endDate),
        baseCurrency: baseCurrency(row),
        scopes: access.get(tripId),
      };
    }),
  };
}

type DayRange = { tripId: string; from?: string; to?: string; afterDay?: number };
const pageSize = 14;

// Build from a fixed allowlist even when the database driver returns additional fields.
function publicDay(day: LeanDay, startDate: string | null) {
  const activities = sortActivities(
    (day.activities ?? []).map((a) => {
      const estimate = a.travelTime && travelTimeSchema.safeParse(a.travelTime);
      return {
        id: a._id.toString(),
        title: a.title,
        type: a.type,
        revision: a.revision,
        time: a.time ?? null,
        endTime: a.endTime ?? null,
        endDayOffset: a.endDayOffset ?? null,
        locationName: a.locationName ?? '',
        ...(estimate?.success && { travelTime: estimate.data }),
      };
    })
  );
  const connections = journeyConnections(activities);
  return {
    id: day._id.toString(),
    dayNumber: day.dayNumber,
    title: day.title,
    revision: day.revision,
    date: startDate ? dateForDayNumber(startDate, day.dayNumber) : null,
    activities: activities.map((a) => {
      const connection = connections.get(a.id);
      return connection?.departure
        ? { ...a, departure: { time: connection.departure, previousDay: connection.previousDay } }
        : a;
    }),
  };
}

// Only activity start days count. A continuation is represented by endDayOffset.
export function getItinerary(db: mongo.Db, actorId: string, range: DayRange) {
  const { tripId } = range;
  return withTripReadInDatabase(
    db,
    tripId,
    actorId,
    async (_, options) => {
      const trip = new mongo.ObjectId(tripId);
      const parent = await db.collection('trips').findOne(
        { _id: trip },
        {
          ...options(),
          projection: { startDate: 1, endDate: 1 },
        }
      );
      const startDate = toDateOnly(parent?.startDate);
      const endDate = toDateOnly(parent?.endDate);
      if (!startDate && range.from) return { error: 'TRIP_START_DATE_REQUIRED' } as const;
      const days = await db
        .collection<Omit<LeanDay, '_id' | 'trip'> & { _id: mongo.ObjectId; trip: mongo.ObjectId }>(
          'itinerarydays'
        )
        .find(
          {
            trip,
            dayNumber: {
              $gt: range.afterDay ?? 0,
              ...(startDate && range.from && range.to
                ? {
                    $gte: dayNumberForDate(startDate, range.from),
                    $lte: dayNumberForDate(startDate, range.to),
                  }
                : {}),
            },
          },
          {
            ...options(),
            projection: {
              dayNumber: 1,
              title: 1,
              revision: 1,
              'activities._id': 1,
              'activities.title': 1,
              'activities.revision': 1,
              'activities.type': 1,
              'activities.time': 1,
              'activities.endTime': 1,
              'activities.endDayOffset': 1,
              'activities.locationName': 1,
              'activities.travelTime.mode': 1,
              'activities.travelTime.minutes': 1,
            },
          }
        )
        .sort({ dayNumber: 1 })
        .limit(pageSize + 1)
        .toArray();
      return {
        tripId,
        startDate,
        endDate,
        nextAfterDay: days.length > pageSize ? days[pageSize - 1].dayNumber : null,
        days: days.slice(0, pageSize).map((day) => publicDay(day, startDate)),
      };
    },
    true
  );
}

export async function getMyBudget(db: mongo.Db, actorId: string, tripId: string) {
  const { ledger, revision, budget, progress } = await readBudget(db, actorId, tripId);
  // A zero share with no personal budget can otherwise disclose a peer's spending category.
  const categories = progress.categories.filter((c) => c.budget !== null || c.spent > 0);
  return { tripId, ledger, revision, budget, progress: { ...progress, categories } };
}
