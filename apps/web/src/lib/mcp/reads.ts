import { mongo } from 'mongoose';
import {
  featuredJourney,
  journeyConnections,
  todayItinerary,
  travelTimeSchema,
} from '@travel-budget/contracts';
import { readBudget } from '@/lib/budgetRead';
import { sortActivities } from '@/lib/itineraryActivities';
import { dateForDayNumber, dayNumberForDate, toDateOnly } from '@/lib/itineraryDayTarget';
import type { LeanDay } from '@/lib/itineraryRead';
import { findItineraryPlaces, itineraryPlace, namedPlace, savedPlace } from './itineraryPlaces';
import { baseCurrency, validateLedgerChildrenBatch } from '@/lib/ledger';
import { TripWriteError, withTripReadInDatabase } from '@/lib/tripWriteTransaction';
import type { ReadGrant, OAuthGrant } from './access';
import { canReadItineraryDetails } from './oauth/grants';
import { ticketMetadata, ticketProjection } from './itineraryTickets';

export async function listTrips(db: mongo.Db, grant: ReadGrant, today?: string) {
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
          'members.archivedAt': 1,
        },
      }
    )
    .sort({ startDate: -1, createdAt: -1, _id: 1 })
    .toArray();
  await validateLedgerChildrenBatch(db, rows);
  const trips = rows.map((row) => {
    const tripId = row._id.toHexString();
    const membership = row.members?.find(
      (m: { user: mongo.ObjectId }) => m.user.toString() === grant.actorId
    );
    return {
      tripId,
      name: row.name,
      role: membership?.role === 'admin' ? 'admin' : 'member',
      archived: membership?.archivedAt != null,
      startDate: toDateOnly(row.startDate),
      endDate: toDateOnly(row.endDate),
      baseCurrency: baseCurrency(row),
      scopes: access.get(tripId),
    };
  });
  if (!today) return { trips };
  const journey = featuredJourney(trips, (t) => t, today);
  return {
    trips,
    featured: journey
      ? {
          tripId: journey.trip.tripId,
          phase: journey.phase,
          days: journey.days,
          dayNumber: journey.phase === 'ongoing' ? journey.day : null,
        }
      : null,
  };
}

type DayRange = {
  tripId: string;
  from?: string;
  to?: string;
  afterDay?: number;
  placeQuery?: string;
  includePlaceCoordinates?: boolean;
  includeAttachments?: boolean;
  includeConfirmationStatus?: boolean;
  today?: string;
  localTime?: string;
};
const pageSize = 14;

// Build from a fixed allowlist even when the database driver returns additional fields.
function assistantDay(
  day: LeanDay,
  startDate: string | null,
  details: { tripId: string; ticketGrantId?: string; confirmation?: boolean; coordinates?: boolean }
) {
  const place = savedPlace(day.location);
  const activities = sortActivities(
    (day.activities ?? []).map((a) => {
      const stop = savedPlace(a.location);
      const departure = savedPlace(a.fromLocation);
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
        ...(departure && { fromPlace: namedPlace(departure) }),
        ...(stop && { place: namedPlace(stop) }),
        ...(estimate?.success && { travelTime: estimate.data }),
        ...(details.ticketGrantId && {
          attachments: (a.attachments ?? []).flatMap((file) => {
            const ticket = ticketMetadata(
              details.ticketGrantId!,
              details.tripId,
              a._id.toString(),
              file
            );
            return ticket ? [ticket] : [];
          }),
        }),
        ...(details.confirmation && { hasConfirmationCode: !!a.confirmationCode?.trim() }),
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
    place: itineraryPlace(place, details.coordinates === true),
    ...(day.location && !place && { placeNeedsReview: true }),
    activities: activities.map((a) => {
      const connection = connections.get(a.id);
      return connection?.departure
        ? { ...a, departure: { time: connection.departure, previousDay: connection.previousDay } }
        : a;
    }),
  };
}

// The shared calendar also supports ticket prompts. Supply no private fields and return only
// today's stops, never ticket availability or a previous day's entire itinerary.
function localSchedule(
  days: ReturnType<typeof assistantDay>[],
  startDate: string,
  endDate: string,
  date: string,
  localTime: string
) {
  const view = todayItinerary(
    {
      startDate,
      endDate,
      days: days.map((d) => ({
        id: d.id,
        dayNumber: d.dayNumber,
        activities: d.activities.map((a) => ({ ...a, confirmationCode: '', attachments: [] })),
      })),
    },
    date,
    localTime
  );
  if (!view) return null;
  const stop = (entry: typeof view.next) => {
    if (!entry) return null;
    const { activity, dayId, dayNumber, continuation } = entry;
    const { id, title, time, endTime, endDayOffset, travelTime } = activity;
    const link = view.connections.get(id);
    return {
      dayId,
      dayNumber,
      activityId: id,
      continuation,
      title,
      time,
      endTime,
      endDayOffset,
      ...(travelTime && { travelTime }),
      ...(link?.departure && {
        departure: { time: link.departure, previousDay: link.previousDay },
      }),
      ...(link && { bufferMinutes: link.buffer, overlapMinutes: link.overlap }),
    };
  };
  return {
    date,
    localTime,
    dayNumber: view.dayNumber,
    dayId: view.dayId ?? null,
    active: stop(view.active),
    next: stop(view.next),
    untimed: stop(view.untimed),
    finished: !view.active && !view.next && !view.untimed && view.schedule.length > 0,
  };
}

// Normal pages are ordered by start day. The local-day view reads earlier continuations
// in the same authorized snapshot, including those whose start falls outside a 14-day page.
export function getItinerary(db: mongo.Db, actorId: string, range: DayRange, grant?: OAuthGrant) {
  const { tripId } = range;
  return withTripReadInDatabase(db, tripId, actorId, async (_, options) => {
    const needed: (
      'itinerary:places:read' | 'itinerary:attachments:read' | 'itinerary:confirmation:write'
    )[] = [];
    if (range.includePlaceCoordinates) needed.push('itinerary:places:read');
    if (range.includeAttachments) needed.push('itinerary:attachments:read');
    if (range.includeConfirmationStatus) needed.push('itinerary:confirmation:write');
    if (
      needed.length &&
      (!grant ||
        grant.actorId !== actorId ||
        !(await canReadItineraryDetails(db, grant, tripId, needed, options)))
    )
      throw new TripWriteError('FORBIDDEN');
    const details = {
      tripId,
      coordinates: range.includePlaceCoordinates,
      ticketGrantId: range.includeAttachments ? grant?.grantId : undefined,
      confirmation: range.includeConfirmationStatus,
    };
    const trip = new mongo.ObjectId(tripId);
    const parent = await db.collection('trips').findOne(
      { _id: trip },
      {
        ...options(),
        projection: {
          startDate: 1,
          endDate: 1,
          ...(!range.today && { destinationLocation: 1 }),
          ...(range.today && { 'members.user': 1, 'members.archivedAt': 1 }),
        },
      }
    );
    const startDate = toDateOnly(parent?.startDate);
    const endDate = toDateOnly(parent?.endDate);
    if (!startDate && range.from) return { error: 'TRIP_START_DATE_REQUIRED' } as const;
    const collection = db.collection<
      Omit<LeanDay, '_id' | 'trip'> & { _id: mongo.ObjectId; trip: mongo.ObjectId }
    >('itinerarydays');
    const projection = {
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
      // Picker fields are resolver input only. assistantDay always projects
      // an explicit allowlist, including in the local-day view.
      location: 1,
      'activities.fromLocation': 1,
      'activities.location': 1,
      'activities.travelTime.mode': 1,
      'activities.travelTime.minutes': 1,
      ...(details.ticketGrantId && ticketProjection),
      ...(details.confirmation && { 'activities.confirmationCode': 1 }),
    };
    const { today, localTime } = range;
    if (today && localTime) {
      const me = parent?.members?.find(
        (m: { user: mongo.ObjectId }) => m.user.toString() === actorId
      );
      const base = { tripId, startDate, endDate, nextAfterDay: null };
      if (
        !startDate ||
        !endDate ||
        today < startDate ||
        today > endDate ||
        me?.archivedAt != null
      ) {
        return { ...base, days: [], today: null };
      }
      const n = dayNumberForDate(startDate, today);
      const matching = await collection
        .find(
          {
            trip,
            $or: [
              { dayNumber: n },
              {
                dayNumber: { $gte: 1, $lt: n },
                'activities.endDayOffset': { $gt: 0 },
                $expr: {
                  $gte: [{ $max: '$activities.endDayOffset' }, { $subtract: [n, '$dayNumber'] }],
                },
              },
            ],
          },
          { ...options(), projection }
        )
        .sort({ dayNumber: 1 })
        .toArray();
      const days = matching.map((d) => assistantDay(d, startDate, details));
      return {
        ...base,
        days: days.filter((d) => d.dayNumber === n),
        today: localSchedule(days, startDate, endDate, today, localTime),
      };
    }
    const days = await collection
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
        { ...options(), projection }
      )
      .sort({ dayNumber: 1 })
      .limit(pageSize + 1)
      .toArray();
    const visible = days.slice(0, pageSize);
    const destination = savedPlace(parent?.destinationLocation);
    return {
      tripId,
      startDate,
      endDate,
      ...(destination && { destinationPlace: namedPlace(destination) }),
      ...(range.placeQuery && {
        placeMatches: findItineraryPlaces(range.placeQuery, visible, parent?.destinationLocation),
      }),
      nextAfterDay: days.length > pageSize ? days[pageSize - 1].dayNumber : null,
      days: visible.map((day) => assistantDay(day, startDate, details)),
    };
  });
}

export async function getMyBudget(db: mongo.Db, actorId: string, tripId: string, today?: string) {
  const context = await readBudget(db, actorId, tripId, today);
  const { ledger, revision, budget, progress } = context;
  // A zero share with no personal budget can otherwise disclose a peer's spending category.
  const categories = progress.categories.filter((c) => c.budget !== null || c.spent > 0);
  return {
    tripId,
    ledger,
    revision,
    budget,
    progress: { ...progress, categories },
    ...('pace' in context && { pace: context.pace }),
  };
}
