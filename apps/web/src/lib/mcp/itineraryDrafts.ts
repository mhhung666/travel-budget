import { randomUUID } from 'node:crypto';
import { mongo } from 'mongoose';
import { directResult, operationIdentity } from './direct';
import { insertOnce } from './insertOnce';
import { z } from 'zod';
import { idSchema } from '@travel-budget/contracts';
import { ROUTES } from '@/constants/routes';
import { withLedgerV2 } from '@/lib/ledger';
import { dayNumberForDate, toDateOnly } from '@/lib/itineraryDayTarget';
import { withTripWriteInDatabase, TripWriteError } from '@/lib/tripWriteTransaction';
import { hash, oauthConfig } from './oauth/config';
import { draftGrant, memberTrips, withinLimit } from './oauth/grants';
import { hasScope, mutationScope, type OAuthGrant } from './access';
import {
  checkDay,
  editDay,
  itineraryProposalSchema,
  itineraryWriteSchema,
  overlaps,
  type CalendarDay,
  type DayProposal,
  type DayDates,
  type ItineraryProposal,
} from './itineraryProposal';

export const itineraryDraftId = z.string().regex(/^i_[\w-]{43}$/);
export const itineraryStatusSchema = z.strictObject({
  tripId: idSchema,
  draftId: itineraryDraftId,
});
type Result = 'pending' | 'applied' | 'discarded' | 'conflict';
type Row = {
  date: string;
  updateId: string;
  status: Result;
  decidedAt?: Date;
  overlap: boolean;
  original?: {
    title: string;
    time: string | null;
    endTime: string | null;
    endDayOffset: number | null;
  };
};
type Draft = {
  direct?: boolean;
  _id: string;
  actorId: string;
  clientId: string;
  grantId: string;
  tripId: string;
  proposal: ItineraryProposal;
  operationId: string;
  rows: Row[];
  createdAt: Date;
  expiresAt: Date;
  purgeAt: Date;
};
const drafts = (db: mongo.Db) => db.collection<Draft>('mcpitinerarydrafts');
const hidden = { error: 'NOT_FOUND' } as const;
const dayMs = 86400000;
function rowStatus(row: Row, expiresAt: Date) {
  return row.status === 'pending' && expiresAt.getTime() <= Date.now() ? 'expired' : row.status;
}
function summary(draft: Draft, issuer: string) {
  const days = draft.rows.map((row) => ({
    date: row.date,
    status: rowStatus(row, draft.expiresAt),
    overlap: row.overlap,
  }));
  const states = new Set(days.map((d) => d.status));
  const status =
    states.size === 1
      ? days[0].status
      : states.has('applied')
        ? 'partial'
        : states.has('pending')
          ? 'pending'
          : states.has('conflict')
            ? 'conflict'
            : states.has('expired')
              ? 'expired'
              : 'discarded';
  return {
    draftId: draft._id,
    tripId: draft.tripId,
    reviewUrl: issuer + ROUTES.ITINERARY_DRAFT(draft._id),
    status,
    days,
    expiresAt: draft.expiresAt.toISOString(),
  };
}
function datesOf(parent: mongo.Document): DayDates {
  return { startDate: toDateOnly(parent.startDate), endDate: toDateOnly(parent.endDate) };
}
function datesMatch(p: ItineraryProposal, dates: DayDates) {
  return p.expectedStartDate === dates.startDate && p.expectedEndDate === dates.endDate;
}
async function calendar(db: mongo.Db, trip: mongo.ObjectId, options: mongo.FindOptions) {
  return db
    .collection<CalendarDay & { trip: mongo.ObjectId }>('itinerarydays')
    .find(
      { trip },
      {
        ...options,
        projection: {
          dayNumber: 1,
          revision: 1,
          'activities._id': 1,
          'activities.revision': 1,
          'activities.title': 1,
          'activities.time': 1,
          'activities.endTime': 1,
          'activities.endDayOffset': 1,
        },
      }
    )
    .toArray();
}
export function inspectProposal(proposal: ItineraryProposal, dates: DayDates, days: CalendarDay[]) {
  if (!datesMatch(proposal, dates)) return { error: 'TRIP_DATES_CHANGED' } as const;
  const rows: Row[] = [];
  for (const day of proposal.days) {
    const n = dayNumberForDate(proposal.expectedStartDate, day.date);
    const current = days.find((d) => d.dayNumber === n);
    const error = checkDay(day, dates, current);
    if (error) return { error };
    const row: Row = {
      date: day.date,
      updateId: randomUUID(),
      status: 'pending',
      overlap: overlaps(day, n, days, proposal.days),
    };
    if (day.kind === 'reschedule') {
      const target = current!.activities!.find(
        (a) => a._id.toString() === day.activityId.toLowerCase()
      )!;
      row.original = {
        title: target.title,
        time: target.time ?? null,
        endTime: target.endTime ?? null,
        endDayOffset: target.endDayOffset ?? null,
      };
    }
    rows.push(row);
  }
  return { rows };
}

export async function itineraryDraftTool(
  db: mongo.Db,
  grant: OAuthGrant,
  name: 'propose_itinerary' | 'get_draft_status',
  args: unknown,
  direct = false
) {
  const parsed =
    name === 'propose_itinerary'
      ? (direct ? itineraryWriteSchema : itineraryProposalSchema).safeParse(args)
      : itineraryStatusSchema.safeParse(args);
  if (!parsed.success) return { error: 'INVALID_ARGUMENTS' };
  const input = parsed.data;
  const tripId = input.tripId.toLowerCase();
  const { actorId, clientId, grantId } = grant;
  const ref = { actorId, clientId, grantId, tripId };
  const config = oauthConfig();
  const needed = mutationScope('itinerary', direct);
  if (!config || !grant.trips.some((t) => t.tripId === tripId && hasScope(t.scopes, needed)))
    return hidden;
  const access = await draftGrant(db, config, 'itinerary', { ...ref, direct });
  if (!access || !(await memberTrips(db, actorId, [tripId]))[0]?.isAdmin) return hidden;
  if ('draftId' in input) {
    const row = await drafts(db).findOne({ ...ref, _id: input.draftId });
    return row && !row.direct ? summary(row, config.issuer) : hidden;
  }
  const proposal = { ...input, tripId, requestId: input.requestId.toLowerCase() };
  const _id = 'i_' + hash(JSON.stringify([grantId, tripId, proposal.requestId]));
  async function response(row: Draft) {
    if (!!row.direct !== direct || JSON.stringify(row.proposal) !== JSON.stringify(proposal))
      return { error: 'REQUEST_ID_REUSED' };
    if (direct)
      return directResult(
        row,
        await decideItinerary(db, { ...operationIdentity(row), date: row.rows[0].date }, null)
      );
    return {
      ...summary(row, config!.issuer),
      changes: row.proposal.days.map((day) => ({
        date: day.date,
        kind: day.kind,
        count: day.kind === 'append' ? day.activities.length : 1,
      })),
    };
  }
  const previous = await drafts(db).findOne({ _id, ...ref });
  if (previous) return response(previous);
  if (!(await withinLimit(db, 'itinerary:' + actorId + ':' + clientId, 20)))
    return { error: 'RATE_LIMITED' };
  const { readItineraryAdmin } = await import('@/lib/itineraryWrite');
  const preview = await readItineraryAdmin(db, actorId, tripId, async (_, parent, options) =>
    inspectProposal(proposal, datesOf(parent), await calendar(db, parent._id, options()))
  );
  if (!preview.rows) return { error: preview.error };
  if (direct && preview.rows.some((r) => r.overlap)) return { error: 'ITINERARY_OVERLAP' };
  const now = Date.now();
  const draft: Draft = {
    _id,
    ...ref,
    ...(direct ? { direct: true } : {}),
    operationId: randomUUID(),
    proposal,
    rows: preview.rows,
    createdAt: new Date(now),
    expiresAt: new Date(Math.min(now + dayMs, access.expiresAt.getTime())),
    purgeAt: new Date(now + 31 * dayMs),
  };
  const stored = await insertOnce<Draft>(
    draft,
    (value) => drafts(db).insertOne(value),
    () => drafts(db).findOne({ _id, ...ref })
  );
  return response(stored);
}

export async function pendingItineraries(db: mongo.Db, actorId: string, grantIds: string[]) {
  if (!grantIds.length) return [];
  return drafts(db)
    .find(
      {
        actorId,
        grantId: { $in: grantIds },
        direct: { $ne: true },
        'rows.status': 'pending',
        expiresAt: { $gt: new Date() },
      },
      { projection: { grantId: 1, tripId: 1, createdAt: 1 } }
    )
    .sort({ createdAt: -1 })
    .limit(50)
    .toArray();
}
export async function itineraryReview(db: mongo.Db, actorId: string, id: string) {
  const config = oauthConfig();
  if (!config || !itineraryDraftId.safeParse(id).success) return null;
  const draft = await drafts(db).findOne({ _id: id, actorId });
  if (!draft || draft.direct) return null;
  const grant = await draftGrant(db, config, 'itinerary', draft);
  if (!grant) return null;
  const [trip] = await memberTrips(db, actorId, [draft.tripId]);
  if (!trip?.isAdmin) return null;
  return {
    id,
    tripId: trip.id,
    tripName: trip.name,
    clientName: grant.clientName,
    expiresAt: draft.expiresAt,
    operationId: draft.operationId,
    days: draft.rows.map((row, index) => ({
      date: row.date,
      original: row.original,
      overlap: row.overlap,
      status: rowStatus(row, draft.expiresAt),
      proposal: draft.proposal.days[index],
    })),
  };
}

export type ItineraryIdentity = {
  actorId: string;
  tripId: string;
  id: string;
  operationId: string;
  date: string;
};
export async function decideItinerary(
  db: mongo.Db,
  identity: ItineraryIdentity,
  form: FormData | null
) {
  const { actorId, tripId, id, operationId, date } = identity;
  const config = oauthConfig();
  const decision = form === null ? 'apply' : form.get('decision');
  if (
    !config ||
    (form !== null && form.getAll('decision').length !== 1) ||
    (decision !== 'discard' && decision !== 'apply')
  )
    return 'invalid';
  return withLedgerV2(() =>
    withTripWriteInDatabase(
      db,
      tripId,
      actorId,
      async (session, options) => {
        const key = { _id: id, actorId, tripId, operationId };
        const draft = await drafts(db).findOne(key, options());
        if (
          !draft ||
          !!draft.direct !== (form === null) ||
          !(await draftGrant(db, config, 'itinerary', draft, session))
        )
          throw new TripWriteError('FORBIDDEN');
        const index = draft.rows.findIndex((r) => r.date === date);
        if (index < 0) throw new TripWriteError('FORBIDDEN');
        const state = rowStatus(draft.rows[index], draft.expiresAt);
        if (state !== 'pending') return state;
        const trip = new mongo.ObjectId(tripId);
        let next: Result = 'discarded';
        if (decision === 'apply') {
          const day =
            form === null ? draft.proposal.days[index] : editDay(draft.proposal.days[index], form);
          if (!day) return 'invalid';
          const parent = await db.collection('trips').findOne({ _id: trip }, options());
          if (!parent) throw new TripWriteError('FORBIDDEN');
          const dates = datesOf(parent);
          const n = dayNumberForDate(draft.proposal.expectedStartDate, date);
          const days = await calendar(db, trip, options());
          const current = days.find((d) => d.dayNumber === n);
          const error = checkDay(day, dates, current);
          if (
            !datesMatch(draft.proposal, dates) ||
            error === 'RESOURCE_CHANGED' ||
            error === 'ACTIVITY_LIMIT'
          )
            next = 'conflict';
          else if (error) return 'invalid';
          else if (overlaps(day, n, days) && form?.get('acceptOverlap') !== 'on') {
            if (form) return 'overlap';
            next = 'conflict';
          } else if (day.kind === 'append') {
            const { appendImportDay } = await import('@/lib/ai/itineraryImportDay');
            const result = await appendImportDay(
              db,
              {
                tripId,
                operationId,
                startDate: draft.proposal.expectedStartDate,
                endDate: dates.endDate,
                session,
                day: { date, title: day.dayTitle, activities: day.activities },
              },
              { startDate: parent.startDate, endDate: parent.endDate },
              options
            );
            if (result.status === 'failed' && result.errorCode === 'INTERNAL_ERROR')
              throw new TripWriteError('CONFLICT');
            next = result.status === 'failed' ? 'conflict' : 'applied';
          } else {
            const updated = await reschedule(
              db,
              { ...identity, operationId: draft.rows[index].updateId },
              day,
              session,
              options
            );
            next = updated ? 'applied' : 'conflict';
          }
        }
        const saved = await drafts(db).updateOne(
          {
            ...key,
            expiresAt: { $gt: new Date() },
            rows: { $elemMatch: { date, status: 'pending' } },
          },
          { $set: { 'rows.$.status': next, 'rows.$.decidedAt': new Date() } },
          options()
        );
        if (!saved.matchedCount) throw new TripWriteError('CONFLICT');
        return next;
      },
      'admin',
      true
    )
  );
}

async function reschedule(
  db: mongo.Db,
  identity: ItineraryIdentity,
  day: Extract<DayProposal, { kind: 'reschedule' }>,
  session: mongo.ClientSession,
  options: () => { session: mongo.ClientSession; timeoutMS?: number }
) {
  const { actorId, tripId, operationId } = identity;
  const dayId = day.expectedDay.id.toLowerCase(),
    activityId = day.activityId.toLowerCase();
  // Load the authoritative private fields only inside the write transaction. They never enter a proposal.
  const source = await db.collection('itinerarydays').findOne(
    { _id: new mongo.ObjectId(dayId), trip: new mongo.ObjectId(tripId) },
    {
      ...options(),
      projection: { activities: { $elemMatch: { _id: new mongo.ObjectId(activityId) } } },
    }
  );
  const target = source?.activities?.[0];
  if (!target || target.revision !== day.expectedActivityRevision) return false;
  const { rescheduleInTransaction } = await import('@/lib/itineraryWrite');
  const terminal = await rescheduleInTransaction(
    db,
    actorId,
    tripId,
    {
      operation: 'activity.update',
      client_request_id: operationId,
      dayId,
      activityId,
      expected_activity_revision: day.expectedActivityRevision,
      activity: {
        title: target.title,
        type: target.type,
        location: target.location ?? null,
        locationName: target.locationName ?? '',
        note: target.note ?? '',
        confirmationCode: target.confirmationCode ?? '',
        time: day.time,
        endTime: day.endTime,
        endDayOffset: day.endDayOffset,
      },
    },
    session,
    options
  );
  return terminal.status === 'committed';
}
