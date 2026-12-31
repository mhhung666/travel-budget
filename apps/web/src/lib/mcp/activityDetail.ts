import type { TransactionOptions } from '@/lib/mongoDeadline';
import { mongo } from 'mongoose';
import { dateSchema } from '@travel-budget/contracts';
import { z } from 'zod';
import { getEnv } from '@/lib/env';
import { restoreExpense } from '@/lib/expenseMaintenance';
import { dateForDayNumber, toDateOnly } from '@/lib/itineraryDayTarget';
import type { LeanActivity } from '@/lib/itineraryRead';
import { syncDayPhotoLocations } from '@/lib/photoItineraryTransaction';
import { rescheduleInTransaction } from '@/lib/itineraryWrite';
import { withLedgerV2 } from '@/lib/ledger';
import { manageMember } from '@/lib/memberManagement';
import { TripEntryError } from '@/lib/tripEntry';
import { manageTrip } from '@/lib/tripManagement';
import { TripWriteError, withTripWriteInDatabase } from '@/lib/tripWriteTransaction';
import { writeBudgetInTripTransaction } from '@/lib/webSettingsWrite';
import { requiresAdmin, mutationScope } from './access';
import { activityFeature, activityKind, sources, type HistoryRow } from './activity';
import type { Audit } from './activityChanges';
import { checkTiming } from './itineraryProposal';
import { oauthConfig } from './oauth/config';
import { draftGrant, memberTrips } from './oauth/grants';

type Entry = HistoryRow & {
  actorId: string;
  clientId: string;
  operationId: string;
  purgeAt: Date;
  audit?: Audit;
  auditByDate?: Record<string, Audit>;
};
const targetSchema = z
  .object({
    source: z.enum(sources),
    id: z.string().regex(/^(?:[iemrtcn]_)?[\w-]{43}$/),
    date: dateSchema.optional(),
  })
  .refine((t) => (t.source === 'itinerary') === !!t.date);

async function ownedEntry(db: mongo.Db, actorId: string, input: unknown) {
  const target = targetSchema.safeParse(input).data;
  const config = oauthConfig();
  if (!config || !target) return null;
  const { source, id, date } = target;
  const collection = db.collection<Entry>('mcp' + source + 'drafts');
  const row = await collection.findOne(
    { _id: id, actorId, purgeAt: { $gt: new Date() } },
    {
      projection: {
        actorId: 1,
        clientId: 1,
        grantId: 1,
        tripId: 1,
        kind: 1,
        direct: 1,
        operationId: 1,
        requiredScopes: 1,
        requiredScope: 1,
        status: 1,
        decidedAt: 1,
        restoredAt: 1,
        'rows.date': 1,
        'rows.status': 1,
        'rows.decidedAt': 1,
        'rows.restoredAt': 1,
        ...(date ? { ['auditByDate.' + date]: 1 } : { audit: 1 }),
      },
    }
  );
  if (!row?.tripId) return null;
  const kind = activityKind(source, row);
  const decision = date ? row.rows?.find((r) => r.date === date) : row;
  if (!kind || !decision?.decidedAt || decision.status !== 'applied') return null;
  const extras = row.requiredScopes ?? row.requiredScope;
  const grant = await draftGrant(db, config, kind, row, undefined, extras);
  if (!grant) return null;
  const [trip] = await memberTrips(db, actorId, [row.tripId]);
  if (
    !trip ||
    ((requiresAdmin(mutationScope(kind, row.direct)) || kind === 'trip-create') && !trip.isAdmin)
  )
    return null;
  const audit = date ? row.auditByDate?.[date] : row.audit;
  const restoredAt = date ? (decision.restoredAt ?? row.restoredAt) : row.restoredAt;
  return {
    source,
    date,
    collection,
    row,
    kind,
    extras,
    config,
    trip,
    grant,
    audit,
    decidedAt: decision.decidedAt,
    restoredAt,
  };
}

// Settings-only. Never send the restore payload, revision or full proposal to the client.
export async function activityDetail(db: mongo.Db, actorId: string, input: unknown) {
  const found = await ownedEntry(db, actorId, input);
  if (!found) return null;
  const { source, row, trip, grant, audit, decidedAt, restoredAt } = found;
  return {
    tripId: trip.id,
    tripName: trip.name,
    clientName: grant.clientName,
    feature: activityFeature(source, row),
    direct: !!row.direct,
    decidedAt,
    restoredAt,
    changes: audit?.changes ?? [],
    canUndo: !!audit?.undo && !restoredAt && audit.undo.kind === source,
    undoBlockedReason: !restoredAt && !audit?.undo ? audit?.undoBlockedReason : undefined,
  };
}

// The original outcome remains immutable for MCP request replays. The inverse has a separate,
// server-generated idempotency key. Each writer checks its own post-write revision and role.
export async function undoActivity(db: mongo.Db, actorId: string, input: unknown) {
  const found = await ownedEntry(db, actorId, input);
  const undo = found?.audit?.undo;
  if (!found || !undo || undo.kind !== found.source) throw new TripWriteError('FORBIDDEN');
  const { row, kind, config, extras, collection, trip, date } = found;
  if (found.restoredAt) return;
  const { id: tripId } = trip;
  const identity = { client_request_id: undo.requestId, expected_revision: undo.revision };
  async function finish(options: TransactionOptions, committed: boolean) {
    if (!(await draftGrant(db, config, kind, row, options, extras)))
      throw new TripWriteError('FORBIDDEN');
    if (!committed) throw new TripWriteError('CONFLICT');
    const saved = await collection.updateOne(
      {
        _id: row._id,
        actorId,
        tripId,
        operationId: row.operationId,
        status: 'applied',
        purgeAt: { $gt: new Date() },
        restoredAt: { $exists: false },
        'audit.undo.requestId': identity.client_request_id,
      },
      { $set: { restoredAt: new Date() } },
      options()
    );
    if (!saved.matchedCount) throw new TripWriteError('CONFLICT');
  }
  await withLedgerV2(async () => {
    switch (undo.kind) {
      case 'budget':
        await withTripWriteInDatabase(db, tripId, actorId, async (_, options) => {
          // A concurrent restore may have committed while this transaction waited for the trip.
          const latest = await collection.findOne(
            {
              _id: row._id,
              actorId,
              tripId,
              operationId: row.operationId,
              purgeAt: { $gt: new Date() },
            },
            { ...options(), projection: { restoredAt: 1 } }
          );
          if (!latest) throw new TripWriteError('FORBIDDEN');
          if (latest.restoredAt) return;
          const result = await writeBudgetInTripTransaction(db, options, actorId, tripId, {
            ...identity,
            base_currency: undo.currency,
            ...(undo.previous ?? { total: null, categories: [] }),
          });
          await finish(options, result.status === 'committed');
        });
        break;
      case 'member':
        await manageMember(
          db,
          actorId,
          tripId,
          'member.rename',
          { ...identity, display_name: undo.previous },
          getEnv().JWT_SECRET,
          undo.memberId,
          finish
        );
        break;
      case 'trip':
        await manageTrip(
          db,
          actorId,
          tripId,
          'trip.update',
          { ...identity, changes: undo.previous },
          getEnv().JWT_SECRET,
          finish
        );
        break;
      case 'itinerary':
        if (!date) throw new TripWriteError('FORBIDDEN');
        await withTripWriteInDatabase(
          db,
          tripId,
          actorId,
          async (session, options) => {
            const latest = await collection.findOne(
              {
                _id: row._id,
                actorId,
                tripId,
                operationId: row.operationId,
                purgeAt: { $gt: new Date() },
              },
              { ...options(), projection: { restoredAt: 1, rows: 1 } }
            );
            const targetRow = latest?.rows?.find((r) => r.date === date);
            if (!latest || !targetRow || targetRow.status !== 'applied')
              throw new TripWriteError('FORBIDDEN');
            if (targetRow.restoredAt || latest.restoredAt) return;
            if (!(await draftGrant(db, config, 'itinerary', row, options, extras)))
              throw new TripWriteError('FORBIDDEN');

            const tripObjectId = new mongo.ObjectId(tripId);
            const dayObjectId = new mongo.ObjectId(undo.dayId);
            const parent = await db
              .collection('trips')
              .findOne(
                { _id: tripObjectId },
                { ...options(), projection: { startDate: 1, endDate: 1 } }
              );
            const fullDay = await db
              .collection<{
                _id: mongo.ObjectId;
                trip: mongo.ObjectId;
                dayNumber: number;
                revision: number;
                title: string;
                updatedAt?: Date;
                activities?: LeanActivity[];
              }>('itinerarydays')
              .findOne({ _id: dayObjectId, trip: tripObjectId }, options());
            if (!parent || !fullDay || fullDay.revision !== undo.dayRevision)
              throw new TripWriteError('CONFLICT');
            const dates = {
              startDate: toDateOnly(parent.startDate),
              endDate: toDateOnly(parent.endDate),
            };
            const dayDate = dates.startDate
              ? dateForDayNumber(dates.startDate, fullDay.dayNumber)
              : null;
            if (dayDate !== date || (dates.endDate && date > dates.endDate))
              throw new TripWriteError('CONFLICT');
            if (undo.mode === 'reschedule') {
              const target = fullDay.activities?.find((a) => a._id.toString() === undo.activityId);
              if (!target || target.revision !== undo.activityRevision)
                throw new TripWriteError('CONFLICT');
              if (checkTiming(undo.previous, date, dates))
                throw new TripWriteError('VALIDATION_ERROR');
              const terminal = await rescheduleInTransaction(
                db,
                actorId,
                tripId,
                {
                  operation: 'activity.update',
                  client_request_id: undo.requestId,
                  dayId: undo.dayId,
                  activityId: undo.activityId,
                  expected_activity_revision: undo.activityRevision,
                  activity: {
                    title: target.title,
                    type: target.type,
                    location: target.location ?? null,
                    locationName: target.locationName ?? '',
                    note: target.note ?? '',
                    confirmationCode: target.confirmationCode ?? '',
                    time: undo.previous.time,
                    endTime: undo.previous.endTime,
                    endDayOffset: undo.previous.endDayOffset,
                  },
                },
                session,
                options
              );
              if (terminal.status !== 'committed') {
                throw new TripWriteError(
                  terminal.status === 'rejected' && terminal.code === 'VALIDATION_ERROR'
                    ? 'VALIDATION_ERROR'
                    : 'CONFLICT'
                );
              }
            } else {
              if (undo.previousDayTitle !== undefined && !undo.previousDayTitle.trim())
                throw new TripWriteError('VALIDATION_ERROR');
              const activities = [...(fullDay.activities ?? [])];
              for (const item of undo.activities) {
                const idx = activities.findIndex((a) => a._id.toString() === item.activityId);
                if (idx < 0 || activities[idx].revision !== item.activityRevision)
                  throw new TripWriteError('CONFLICT');
                if (item.previous.title !== undefined && !item.previous.title.trim())
                  throw new TripWriteError('VALIDATION_ERROR');
                const { travelTime, ...previous } = item.previous;
                const restored = {
                  ...activities[idx],
                  ...previous,
                  revision: activities[idx].revision + 1,
                };
                if (travelTime === null) delete restored.travelTime;
                else if (travelTime) restored.travelTime = travelTime;
                if (
                  ('time' in item.previous ||
                    'endTime' in item.previous ||
                    'endDayOffset' in item.previous) &&
                  checkTiming(restored, date, dates)
                )
                  throw new TripWriteError('VALIDATION_ERROR');
                activities[idx] = restored;
              }
              const updated = await db.collection('itinerarydays').updateOne(
                { _id: dayObjectId, trip: tripObjectId, revision: undo.dayRevision },
                {
                  $set: {
                    activities,
                    ...(undo.previousDayLocation !== undefined && {
                      location: undo.previousDayLocation,
                    }),
                    ...(undo.previousDayTitle !== undefined
                      ? { title: undo.previousDayTitle }
                      : {}),
                  },
                  $inc: { revision: 1 },
                  $max: {
                    updatedAt: new Date(
                      Math.max(Date.now(), (fullDay.updatedAt?.getTime() ?? 0) + 1)
                    ),
                  },
                },
                options()
              );
              if (!updated.matchedCount) throw new TripWriteError('CONFLICT');
              if (undo.previousDayLocation !== undefined)
                await syncDayPhotoLocations(
                  db,
                  tripObjectId,
                  dayObjectId,
                  undo.previousDayLocation,
                  options()
                );
            }

            const saved = await collection.updateOne(
              {
                _id: row._id,
                actorId,
                tripId,
                operationId: row.operationId,
                purgeAt: { $gt: new Date() },
                rows: {
                  $elemMatch: { date, status: 'applied', restoredAt: { $exists: false } },
                },
                ['auditByDate.' + date + '.undo.requestId']: undo.requestId,
              },
              { $set: { 'rows.$.restoredAt': new Date() } },
              options()
            );
            if (!saved.matchedCount) throw new TripWriteError('CONFLICT');
          },
          'admin'
        );
        break;
      case 'ledger':
        try {
          await restoreExpense(
            db,
            actorId,
            tripId,
            undo.expenseId,
            {
              client_request_id: undo.requestId,
              expected_revision: undo.revision,
              base_currency: undo.baseCurrency,
              mode: undo.mode,
              previous: undo.previous,
            },
            getEnv().JWT_SECRET,
            finish
          );
        } catch (error) {
          if (error instanceof TripEntryError) {
            if (error.code === 'VALIDATION_ERROR') throw new TripWriteError('VALIDATION_ERROR');
            if (
              error.code === 'RESOURCE_CHANGED' ||
              error.code === 'RESOURCE_GONE' ||
              error.code === 'LEDGER_CURRENCY_MISMATCH' ||
              error.code === 'IDEMPOTENCY_CONFLICT'
            )
              throw new TripWriteError('CONFLICT');
          }
          throw error;
        }
        break;
    }
  });
}
