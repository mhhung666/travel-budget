import type { TransactionOptions } from '@/lib/mongoDeadline';
import { dayChanges, batchChanges, type Audit } from './activityChanges';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { mongo } from 'mongoose';
import { directResult, operationIdentity } from './direct';
import { requestGuard } from './insertOnce';
import {
  editScope,
  editScopes,
  editUploadIds,
  ticketRemovalIds,
  hasTicketSuggestions,
  itineraryEditsSchema,
  planEdits,
  reviewedEdits,
  type EditLabel,
  type ItineraryEdits,
  type EditSource,
  type EditContext,
  type PlannedDay,
} from './itineraryEdits';
import { writeEdits } from './itineraryEditWrite';
import { routeTicketFields } from '@/lib/places/itineraryRoute';
import {
  editedRoutes,
  proposedRoutes,
  reviewRoutes,
  type RouteReview,
} from './itineraryRouteReview';
import { sameEndpoint } from '@/lib/places/transport';
import { placeComparison, type PlaceComparison } from './itineraryPlaces';
import { loadSelections, pointIndex, pointPreviews, type SelectedPoint } from './placeSearch';
import { z } from 'zod';
import { idSchema, type TravelTime } from '@travel-budget/contracts';
import { ROUTES } from '@/constants/routes';
import { withLedgerV2 } from '@/lib/ledger';
import { dayNumberForDate, toDateOnly } from '@/lib/itineraryDayTarget';
import {
  withTripWriteInDatabase,
  TripWriteError,
  type TripTransactionOptions,
} from '@/lib/tripWriteTransaction';
import { hash, oauthConfig } from './oauth/config';
import { ticketsForReview, ticketReceipts, type TicketReceipt } from './itineraryTickets';
import { hasMisplacedCode, transformDraftCodes } from './itineraryConfirmation';
import { canReadItineraryDetails, draftGrant, memberTrips, withinLimit } from './oauth/grants';
import { hasScope, mutationScope, type ExtraScope, type OAuthGrant } from './access';
import {
  finalizeDraftUploads,
  insertDraftWithUploads,
  signDraftAttachments,
  type StoredDraftAttachment,
} from './attachments';
import {
  checkDay,
  dayUploadIds,
  editDay,
  itineraryProposalSchema,
  itineraryProposalUploadIds,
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
type Row = RouteReview & {
  date: string;
  updateId: string;
  status: Result;
  decidedAt?: Date;
  overlap: boolean;
  labels?: EditLabel[];
  area?: PlaceComparison;
  original?: {
    title: string;
    time: string | null;
    endTime: string | null;
    endDayOffset: number | null;
    travelTime?: TravelTime;
  };
};
type Draft = {
  direct?: boolean;
  // Used only to filter pending links. Authorization always derives from the stored changes.
  requiredScope?: ReturnType<typeof editScope>;
  requiredScopes?: ExtraScope[];
  attachments?: StoredDraftAttachment[];
  points?: SelectedPoint[];
  ticketReceipts?: TicketReceipt[];
  _id: string;
  actorId: string;
  clientId: string;
  grantId: string;
  tripId: string;
  proposal: ItineraryProposal | ItineraryEdits;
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
function requestedPlaces(proposal: Draft['proposal']) {
  const activities =
    'edits' in proposal
      ? proposal.edits.flatMap((day) => day.changes.filter((c) => c.kind !== 'delete'))
      : proposal.days.flatMap((day) => (day.kind === 'append' ? day.activities : []));
  return activities.flatMap((a) => [
    ...(a.fromPlace ? [a.fromPlace] : []),
    ...(a.place ? [a.place] : []),
  ]);
}

function extraScopes(proposal: Draft['proposal']): ExtraScope[] {
  if ('edits' in proposal) return editScopes(proposal);
  const scopes: ExtraScope[] = [];
  if (requestedPlaces(proposal).length) scopes.push('itinerary:places:write');
  if (itineraryProposalUploadIds(proposal).length) scopes.push('itinerary:attach');
  if (
    proposal.days.some(
      (d) => d.kind === 'append' && d.activities.some((a) => a.confirmationCode !== undefined)
    )
  )
    scopes.push('itinerary:confirmation:write');
  return scopes;
}
function extraScope(proposal: Draft['proposal']) {
  return 'edits' in proposal ? editScope(proposal) : undefined;
}
function proposalUploadIds(proposal: Draft['proposal']): string[] {
  return 'edits' in proposal ? editUploadIds(proposal) : itineraryProposalUploadIds(proposal);
}
function datesOf(parent: mongo.Document): EditContext {
  return {
    startDate: toDateOnly(parent.startDate),
    endDate: toDateOnly(parent.endDate),
    destinationLocation: parent.destinationLocation,
  };
}
function datesMatch(p: ItineraryProposal, dates: DayDates) {
  return p.expectedStartDate === dates.startDate && p.expectedEndDate === dates.endDate;
}
async function calendar(
  db: mongo.Db,
  trip: mongo.ObjectId,
  options: mongo.FindOptions,
  {
    includeTickets,
    includePlaces,
    includeRoutes,
  }: {
    includeTickets?: boolean;
    includePlaces?: boolean;
    includeRoutes?: boolean;
  } = {}
) {
  return db
    .collection<EditSource & { _id: mongo.ObjectId; trip: mongo.ObjectId }>('itinerarydays')
    .find(
      { trip },
      {
        ...options,
        projection: {
          dayNumber: 1,
          title: 1,
          revision: 1,
          'activities._id': 1,
          'activities.revision': 1,
          'activities.title': 1,
          'activities.type': 1,
          'activities.locationName': 1,
          'activities.time': 1,
          'activities.endTime': 1,
          'activities.endDayOffset': 1,
          'activities.travelTime.mode': 1,
          'activities.travelTime.minutes': 1,
          'activities.attachments.key': 1,
          ...(includeTickets
            ? { 'activities.ticketDetails': 1 }
            : includeRoutes
              ? Object.fromEntries(routeTicketFields.map((k) => [k, 1]))
              : {}),
          ...((includePlaces || includeRoutes) && {
            location: 1,
            'activities.fromLocation': 1,
            'activities.location': 1,
          }),
        },
      }
    )
    .toArray();
}
type Preview = { rows: Row[] } | { error: string };
export function inspectProposal(
  proposal: ItineraryProposal,
  dates: DayDates,
  days: CalendarDay[],
  previewDays = proposal.days,
  points: EditContext['points'] = new Map()
): Preview {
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
      overlap: overlaps(day, n, days, previewDays),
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
        ...(target.travelTime && { travelTime: target.travelTime }),
      };
    }
    rows.push(row);
  }
  const routes = reviewRoutes(
    days,
    proposedRoutes(proposal.expectedStartDate, days, proposal.days, points),
    dates
  );
  for (const row of rows)
    Object.assign(row, routes.get(dayNumberForDate(proposal.expectedStartDate, row.date)));
  return { rows };
}

function areaChange(day: PlannedDay) {
  return day.location !== undefined
    ? placeComparison(day.source?.location, day.location)
    : undefined;
}

function previewEdits(
  proposal: ItineraryEdits,
  dates: EditContext,
  calendar: EditSource[],
  grantId: string
): Preview {
  const plan = planEdits(proposal, dates, calendar, undefined, grantId);
  if (!('days' in plan) || !plan.days) return { error: plan.error };
  const routes = reviewRoutes(calendar, editedRoutes(plan.days), dates);
  const rows: Row[] = plan.days.map((day) => ({
    ...routes.get(day.dayNumber),
    date: day.edit.date,
    updateId: randomUUID(),
    status: 'pending',
    overlap: day.overlap,
    ...(day.location !== undefined && { area: areaChange(day) }),
    labels: (day.source?.activities ?? []).map((a) => {
      const id = a._id.toString();
      const change = day.edit.changes.find((c) => c.kind === 'update' && c.activityId === id);
      const previousPlace =
        change?.kind === 'update' && change.place !== undefined
          ? a.location
            ? a.fromLocation
              ? a.fromLocation.name + ' → ' + a.location.name
              : [a.location.picker?.city ?? a.location.place?.city?.name, a.location.name]
                  .filter(Boolean)
                  .join(' · ')
            : a.locationName
          : undefined;
      const offered = change?.kind === 'update' && change.ticketDetails;
      // Preserve only proposed fields for comparison, never the rest of a booking.
      const ticketFields =
        offered &&
        a.ticketDetails &&
        Object.fromEntries(
          Object.entries(a.ticketDetails.fields).filter(([key]) =>
            Object.hasOwn(offered.fields, key)
          )
        );
      return {
        id,
        title: a.title,
        time: a.time ?? null,
        ...(a.travelTime && { travelTime: a.travelTime }),
        ...(previousPlace && { previousPlace }),
        ...(ticketFields && { ticketFields }),
      };
    }),
  }));
  return { rows };
}

export async function itineraryDraftTool(
  db: mongo.Db,
  grant: OAuthGrant,
  name: 'propose_itinerary' | 'propose_itinerary_edits' | 'get_draft_status',
  args: unknown,
  direct = false,
  previewDays?: DayProposal[]
) {
  const parsed =
    name === 'propose_itinerary_edits'
      ? itineraryEditsSchema.safeParse(args)
      : name === 'propose_itinerary'
        ? (direct ? itineraryWriteSchema : itineraryProposalSchema).safeParse(args)
        : itineraryStatusSchema.safeParse(args);
  if (!parsed.success) return { error: 'INVALID_ARGUMENTS' };
  const input = parsed.data;
  if (direct && 'edits' in input && (ticketRemovalIds(input).length || hasTicketSuggestions(input)))
    return { error: 'REVIEW_REQUIRED' };
  if (
    'edits' in input &&
    input.edits.some((day) =>
      day.changes.some(
        (item) =>
          item.kind === 'update' &&
          item.ticketDetails &&
          Date.parse(item.ticketDetails.source.checkedAt) > Date.now() + 60_000
      )
    )
  )
    return { error: 'INVALID_ARGUMENTS' };
  if (!('draftId' in input) && hasMisplacedCode(input))
    return { error: 'CONFIRMATION_CODE_IN_TEXT' };
  const tripId = input.tripId.toLowerCase();
  const { actorId, clientId, grantId } = grant;
  const ref = { actorId, clientId, grantId, tripId };
  const config = oauthConfig();
  const needed = mutationScope('itinerary', direct);
  const extras = 'draftId' in input ? [] : extraScopes(input);
  const extra = 'draftId' in input ? undefined : extraScope(input);
  if (
    !config ||
    !grant.trips.some(
      (t) =>
        t.tripId === tripId &&
        hasScope(t.scopes, needed) &&
        extras.every((s) => hasScope(t.scopes, s))
    )
  )
    return hidden;
  const authorize = (options?: TransactionOptions) =>
    draftGrant(db, config, 'itinerary', { ...ref, direct }, options, extras);
  const access = await authorize();
  if (!access) return hidden;
  async function receipts(row: Draft) {
    if (
      !row.ticketReceipts?.length ||
      !(await canReadItineraryDetails(db, grant, tripId, ['itinerary:attachments:read']))
    )
      return {};
    return {
      ticketReceipts: row.ticketReceipts.map(({ uploadId, activityId, attachmentId }) => ({
        uploadId,
        activityId,
        attachmentId,
      })),
    };
  }
  if ('draftId' in input) {
    const row = await drafts(db).findOne({ ...ref, _id: input.draftId });
    if (!row || row.direct) return hidden;
    const rowExtras = extraScopes(row.proposal);
    if (
      rowExtras.length &&
      (!grant.trips.some(
        (t) => t.tripId === tripId && rowExtras.every((s) => hasScope(t.scopes, s))
      ) ||
        !(await draftGrant(db, config, 'itinerary', row, undefined, rowExtras)))
    )
      return hidden;
    return { ...summary(row, config.issuer), ...(await receipts(row)) };
  }
  const proposal = { ...input, tripId, requestId: input.requestId.toLowerCase() };
  const _id = 'i_' + hash(JSON.stringify([grantId, tripId, proposal.requestId]));
  async function response(row: Draft) {
    // Older schemas serialized the same activity fields in a different order.
    if (
      !!row.direct !== direct ||
      !isDeepStrictEqual(transformDraftCodes(row.proposal, row._id, 'open'), proposal)
    )
      return { error: 'REQUEST_ID_REUSED' };
    if (direct) {
      const result = directResult(
        row,
        await decideItinerary(db, { ...operationIdentity(row), date: row.rows[0].date }, null)
      );
      if (
        result.status !== 'applied' ||
        !row.attachments?.length ||
        !grant.trips.some(
          (t) => t.tripId === tripId && hasScope(t.scopes, 'itinerary:attachments:read')
        )
      )
        return result;
      const saved = row.ticketReceipts
        ? row
        : await drafts(db).findOne({ _id: row._id, ...ref }, { projection: { ticketReceipts: 1 } });
      return { ...result, ...(saved && (await receipts(saved))) };
    }
    return {
      ...summary(row, config!.issuer),
      ...(await receipts(row)),
      changes:
        'edits' in row.proposal
          ? row.proposal.edits.map((e) => ({ date: e.date, kind: 'edit', count: e.changes.length }))
          : row.proposal.days.map((day) => ({
              date: day.date,
              kind: day.kind,
              count: day.kind === 'append' ? day.activities.length : 1,
            })),
    };
  }
  const lookup = () => drafts(db).findOne({ _id, ...ref });
  const previous = await lookup();
  if (previous) return response(previous);
  const guard = requestGuard(db, lookup, authorize, response);
  if (!(await withinLimit(db, 'itinerary:' + actorId + ':' + clientId, 20)))
    return guard.recover('RATE_LIMITED');
  const selected = await loadSelections(db, ref, requestedPlaces(proposal), direct);
  if (selected.error) return guard.recover(selected.error);
  const points = pointIndex(selected.points);
  if (
    'days' in proposal &&
    proposal.days.some(
      (day) =>
        day.kind === 'append' &&
        day.activities.some(
          (a) =>
            a.fromPlace &&
            a.place &&
            sameEndpoint(points.get(a.fromPlace.id), points.get(a.place.id))
        )
    )
  )
    return guard.recover('INVALID_ARGUMENTS');
  const { readItineraryAdmin } = await import('@/lib/itineraryWrite');
  const preview = await readItineraryAdmin(db, actorId, tripId, async (_, parent, options) => {
    const days = await calendar(db, parent._id, options(), {
      includeTickets: 'edits' in proposal && hasTicketSuggestions(proposal),
      includeRoutes: true,
    });
    return 'edits' in proposal
      ? previewEdits(proposal, { ...datesOf(parent), points }, days, grantId)
      : inspectProposal(proposal, datesOf(parent), days, previewDays, points);
  });
  if ('error' in preview) return guard.recover(preview.error);
  const routeError = preview.rows.find((r) => r.routeError)?.routeError;
  if (direct && routeError) return guard.recover(routeError);
  if (direct && preview.rows.some((r) => r.overlap)) return guard.recover('ITINERARY_OVERLAP');
  const now = Date.now();
  const expiresAt = new Date(Math.min(now + dayMs, access.expiresAt.getTime()));
  const uploadIds = proposalUploadIds(proposal);
  const draft: Draft = {
    _id,
    ...ref,
    ...(direct ? { direct: true } : {}),
    ...(extra ? { requiredScope: extra } : {}),
    ...(extras.length ? { requiredScopes: extras } : {}),
    operationId: randomUUID(),
    proposal: transformDraftCodes(proposal, _id, 'seal'),
    ...(selected.points.length && { points: selected.points }),
    rows: preview.rows,
    createdAt: new Date(now),
    expiresAt,
    purgeAt: new Date(now + 31 * dayMs),
  };
  const stored = await insertDraftWithUploads<Draft>(
    db,
    draft,
    'itinerary',
    uploadIds,
    (value, options) => drafts(db).insertOne(value, options),
    guard
  );
  return 'error' in stored ? stored : response(stored);
}

export async function pendingItineraries(
  db: mongo.Db,
  actorId: string,
  grantIds: string[],
  tripId?: string
) {
  if (!grantIds.length) return [];
  return drafts(db)
    .find(
      {
        actorId,
        ...(tripId ? { tripId } : {}),
        grantId: { $in: grantIds },
        direct: { $ne: true },
        'rows.status': 'pending',
        expiresAt: { $gt: new Date() },
      },
      {
        projection: {
          grantId: 1,
          tripId: 1,
          createdAt: 1,
          clientId: 1,
          expiresAt: 1,
          requiredScope: 1,
          requiredScopes: 1,
        },
      }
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
  const grant = await draftGrant(
    db,
    config,
    'itinerary',
    draft,
    undefined,
    extraScopes(draft.proposal)
  );
  if (!grant) return null;
  const [trip] = await memberTrips(db, actorId, [draft.tripId]);
  if (!trip?.isAdmin) return null;
  const proposal = transformDraftCodes(draft.proposal, id, 'open');
  const pendingIds = new Set(
    'edits' in proposal
      ? rowStatus(draft.rows[0], draft.expiresAt) === 'pending'
        ? editUploadIds(proposal)
        : []
      : proposal.days.flatMap((day, index) =>
          rowStatus(draft.rows[index], draft.expiresAt) === 'pending' ? dayUploadIds(day) : []
        )
  );
  const previous =
    'edits' in proposal && rowStatus(draft.rows[0], draft.expiresAt) === 'pending'
      ? await ticketsForReview(db, draft.grantId, proposal)
      : [];
  const attachments = await signDraftAttachments([
    ...(draft.attachments?.filter((item) => pendingIds.has(item.uploadId)) ?? []),
    ...previous,
  ]);
  return {
    id,
    tripId: trip.id,
    tripName: trip.name,
    clientName: grant.clientName,
    attachments,
    places: pointPreviews(draft.points),
    expiresAt: draft.expiresAt,
    operationId: draft.operationId,
    days:
      'edits' in proposal
        ? [
            {
              date: draft.rows[0].date,
              original: undefined,
              overlap: draft.rows.some((row) => row.overlap),
              routeIssues: draft.rows.flatMap((r) => r.routeIssues ?? []),
              invalidArea: draft.rows.some((r) => r.routeError === 'INVALID_DAY_PLACE'),
              status: rowStatus(draft.rows[0], draft.expiresAt),
              proposal: {
                kind: 'batch' as const,
                edits: proposal.edits,
                areas: draft.rows.map((row) => row.area ?? null),
                labels: draft.rows.flatMap((r) => r.labels ?? []),
              },
            },
          ]
        : draft.rows.map((row, index) => ({
            date: row.date,
            original: row.original,
            overlap: row.overlap,
            routeIssues: row.routeIssues ?? [],
            invalidArea: false,
            status: rowStatus(row, draft.expiresAt),
            proposal: proposal.days[index],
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
          !(await draftGrant(db, config, 'itinerary', draft, options, extraScopes(draft.proposal)))
        )
          throw new TripWriteError('FORBIDDEN');
        const index = draft.rows.findIndex((r) => r.date === date);
        if (index < 0 || ('edits' in draft.proposal && index !== 0))
          throw new TripWriteError('FORBIDDEN');
        const state = rowStatus(draft.rows[index], draft.expiresAt);
        if (state !== 'pending') return state;
        if (decision === 'apply') draft.proposal = transformDraftCodes(draft.proposal, id, 'open');
        const trip = new mongo.ObjectId(tripId);
        const points = pointIndex(draft.points);
        const byUploadId = new Map((draft.attachments ?? []).map((a) => [a.uploadId, a]));
        const scopedUploads =
          'edits' in draft.proposal
            ? (draft.attachments ?? [])
            : dayUploadIds(draft.proposal.days[index])
                .map((uploadId) => byUploadId.get(uploadId))
                .filter((a): a is StoredDraftAttachment => !!a);
        const history: Record<string, Audit> = {};
        let next: Result = 'discarded';
        if (decision === 'apply' && 'edits' in draft.proposal) {
          if (
            form &&
            editScope(draft.proposal) === 'itinerary:delete' &&
            (form.getAll('acceptDeletion').length !== 1 || form.get('acceptDeletion') !== 'on')
          )
            return 'invalid';
          if (
            ticketRemovalIds(draft.proposal).length &&
            (!form ||
              form.getAll('acceptTicketRemoval').length !== 1 ||
              form.get('acceptTicketRemoval') !== 'on')
          )
            return 'invalid';
          if (!form && hasTicketSuggestions(draft.proposal)) return 'invalid';
          const input = form ? reviewedEdits(draft.proposal, form) : draft.proposal;
          if (!input || hasMisplacedCode(input)) return 'invalid';
          const parent = await db.collection('trips').findOne({ _id: trip }, options());
          if (!parent) throw new TripWriteError('FORBIDDEN');
          const ids = input.edits.flatMap((e) =>
            e.expectedDay ? [new mongo.ObjectId(e.expectedDay.id)] : []
          );
          // Never write a projected activity back. Read complete documents only for affected days.
          const full = await db
            .collection<EditSource & { _id: mongo.ObjectId; trip: mongo.ObjectId }>('itinerarydays')
            .find({ trip, _id: { $in: ids } }, options())
            .toArray();
          const existing = await calendar(db, trip, options(), {
            includePlaces: input.edits.some((edit) => edit.place !== undefined),
          });
          const byId = new Map(full.map((day) => [day._id.toString(), day]));
          const days = existing.map((day) => byId.get(day._id.toString()) ?? day);
          const plan = planEdits(
            input,
            { ...datesOf(parent), points },
            days,
            { actorId, byId: byUploadId },
            draft.grantId,
            draft.proposal
          );
          // A destination or activity can change without incrementing the edited
          // day's revision. Apply only the exact pick that was reviewed.
          if (
            'error' in plan ||
            plan.days.some((day, i) => !isDeepStrictEqual(areaChange(day), draft.rows[i]?.area))
          )
            next = 'conflict';
          else if (plan.days.some((d) => d.source && !byId.has(d.source._id.toString())))
            throw new TripWriteError('CONFLICT');
          else if (
            [...reviewRoutes(days, editedRoutes(plan.days), false).values()].some(
              (r) => r.routeError
            )
          )
            return 'routeInvalid';
          else if (plan.days.some((d) => d.overlap) && form?.get('acceptOverlap') !== 'on') {
            if (form) return 'overlap';
            next = 'conflict';
          } else {
            await writeEdits(
              db,
              actorId,
              input,
              plan,
              { startDate: parent.startDate, endDate: parent.endDate },
              session,
              options
            );
            // P10 edits commit as a unit. Never offer a partial inverse for a
            // batch containing structural edits, even on a different date.
            const allowUndo = input.edits.every(
              (d) =>
                !d.order &&
                d.changes.every(
                  (c) =>
                    c.kind === 'update' &&
                    !c.toDate &&
                    !c.uploadIds?.length &&
                    !c.removeAttachmentIds?.length &&
                    !c.ticketDetails &&
                    c.confirmationCode === undefined
                )
            );
            for (const item of plan.days)
              history['auditByDate.' + item.edit.date] = batchChanges(item, allowUndo);
            next = 'applied';
          }
        } else if (decision === 'apply' && 'days' in draft.proposal) {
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
            (day.kind === 'append' &&
              day.activities.some(
                (a) =>
                  (a.place && !points.has(a.place.id)) ||
                  (a.fromPlace && !points.has(a.fromPlace.id))
              )) ||
            error === 'RESOURCE_CHANGED' ||
            error === 'ACTIVITY_LIMIT'
          )
            next = 'conflict';
          else if (error) return 'invalid';
          else if (
            reviewRoutes(
              days,
              proposedRoutes(draft.proposal.expectedStartDate, days, [day], points),
              false
            ).get(n)?.routeError
          )
            return 'routeInvalid';
          else if (overlaps(day, n, days) && form?.get('acceptOverlap') !== 'on') {
            if (form) return 'overlap';
            next = 'conflict';
          } else if (day.kind === 'append') {
            const { appendImportDay } = await import('@/lib/itineraryAppend');
            if (scopedUploads.length) {
              const { assertBlobsAvailable } = await import('@/lib/blobReferences');
              await assertBlobsAvailable(
                db,
                session,
                scopedUploads.map((a) => a.key),
                options
              );
            }
            const activities = day.activities.map(
              ({ uploadIds: activityUploads, place, fromPlace, ...rest }) => ({
                ...rest,
                ...(fromPlace && { fromLocation: points.get(fromPlace.id) }),
                ...(place && { location: points.get(place.id) }),
                ...(activityUploads?.length
                  ? {
                      attachments: activityUploads.map((uploadId) => {
                        const item = byUploadId.get(uploadId)!;
                        return {
                          key: item.key,
                          contentType: item.contentType,
                          size: item.size,
                          uploadedBy: actorId,
                          uploadedAt: new Date(),
                        };
                      }),
                    }
                  : {}),
              })
            );
            const result = await appendImportDay(
              db,
              {
                tripId,
                operationId,
                startDate: draft.proposal.expectedStartDate,
                endDate: dates.endDate,
                session,
                day: { date, title: day.dayTitle, activities },
              },
              { startDate: parent.startDate, endDate: parent.endDate },
              options
            );
            if (result.status === 'failed' && result.errorCode === 'INTERNAL_ERROR')
              throw new TripWriteError('CONFLICT');
            next = result.status === 'failed' ? 'conflict' : 'applied';
          } else {
            const rescheduled = await reschedule(
              db,
              { ...identity, operationId: draft.rows[index].updateId },
              day,
              session,
              options
            );
            next = rescheduled ? 'applied' : 'conflict';
            if (rescheduled) {
              history['auditByDate.' + date] = dayChanges(
                day,
                draft.rows[index].original,
                rescheduled
              );
            }
          }
          if (next === 'applied' && day.kind === 'append')
            history['auditByDate.' + date] = dayChanges(day, draft.rows[index].original);
        }
        const path = 'edits' in draft.proposal ? 'rows.$[]' : 'rows.$';
        const receipts =
          next === 'applied' && scopedUploads.length
            ? await ticketReceipts(db, draft.grantId, tripId, scopedUploads, options())
            : [];
        const saved = await drafts(db).updateOne(
          {
            ...key,
            expiresAt: { $gt: new Date() },
            rows: { $elemMatch: { date, status: 'pending' } },
          },
          {
            $set: { [path + '.status']: next, [path + '.decidedAt']: new Date(), ...history },
            ...(receipts.length && { $push: { ticketReceipts: { $each: receipts } } }),
          },
          options()
        );
        if (!saved.matchedCount) throw new TripWriteError('CONFLICT');
        await finalizeDraftUploads(
          db,
          session,
          tripId,
          id,
          scopedUploads,
          next === 'applied' ? 'committed' : 'retired',
          options
        );
        return next;
      },
      'admin'
    )
  );
}

async function reschedule(
  db: mongo.Db,
  identity: ItineraryIdentity,
  day: Extract<DayProposal, { kind: 'reschedule' }>,
  session: mongo.ClientSession,
  options: () => TripTransactionOptions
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
  if (terminal.status !== 'committed') return null;
  return {
    dayId,
    activityId,
    dayRevision: terminal.result?.dayRevision ?? day.expectedDay.revision + 1,
    activityRevision: terminal.result?.activityRevision ?? day.expectedActivityRevision + 1,
    previous: {
      time: (target.time as string | null | undefined) ?? null,
      endTime: (target.endTime as string | null | undefined) ?? null,
      endDayOffset: (target.endDayOffset as number | null | undefined) ?? null,
    },
  };
}
