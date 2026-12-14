import type { mongo } from 'mongoose';
import { dateSchema } from '@travel-budget/contracts';
import { z } from 'zod';
import { getEnv } from '@/lib/env';
import { withLedgerV2 } from '@/lib/ledger';
import { manageMember } from '@/lib/memberManagement';
import { manageTrip } from '@/lib/tripManagement';
import { TripWriteError, withTripWriteInDatabase } from '@/lib/tripWriteTransaction';
import { writeBudgetInTripTransaction } from '@/lib/webSettingsWrite';
import { type MutationKind, requiresAdmin, mutationScope } from './access';
import { activityFeature, sources, type HistoryRow } from './activity';
import type { Audit } from './activityChanges';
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
    id: z.string().regex(/^(?:[iemrt]_)?[\w-]{43}$/),
    date: dateSchema.optional(),
  })
  .refine((t) => (t.source === 'itinerary') === !!t.date);

function kindOf(source: (typeof sources)[number], row: Entry): MutationKind | null {
  switch (source) {
    case 'ledger':
      return row.kind === 'expenses' || row.kind === 'repayment' ? row.kind : null;
    case 'trip':
      return row.kind === 'trip-create' || row.kind === 'trip-settings' ? row.kind : null;
    case 'member':
      return 'members';
    default:
      return source;
  }
}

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
        ...(date ? { ['auditByDate.' + date]: 1 } : { audit: 1 }),
      },
    }
  );
  if (!row?.tripId) return null;
  const kind = kindOf(source, row);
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
  return {
    source,
    collection,
    row,
    kind,
    extras,
    config,
    trip,
    grant,
    audit,
    decidedAt: decision.decidedAt,
  };
}

// Settings-only. Never send the restore payload, revision or full proposal to the client.
export async function activityDetail(db: mongo.Db, actorId: string, input: unknown) {
  const found = await ownedEntry(db, actorId, input);
  if (!found) return null;
  const { source, row, trip, grant, audit, decidedAt } = found;
  return {
    tripId: trip.id,
    tripName: trip.name,
    clientName: grant.clientName,
    feature: activityFeature(source, row),
    direct: !!row.direct,
    decidedAt,
    restoredAt: row.restoredAt,
    changes: audit?.changes ?? [],
    canUndo: !!audit?.undo && !row.restoredAt && audit.undo.kind === source,
  };
}

// The original outcome remains immutable for MCP request replays. The inverse has a separate,
// server-generated idempotency key. Each writer checks its own post-write revision and role.
export async function undoActivity(db: mongo.Db, actorId: string, input: unknown) {
  const found = await ownedEntry(db, actorId, input);
  const undo = found?.audit?.undo;
  if (!found || !undo || undo.kind !== found.source) throw new TripWriteError('FORBIDDEN');
  const { row, kind, config, extras, collection, trip } = found;
  if (row.restoredAt) return;
  const { id: tripId } = trip;
  const identity = { client_request_id: undo.requestId, expected_revision: undo.revision };
  async function finish(session: mongo.ClientSession, committed: boolean) {
    if (!(await draftGrant(db, config, kind, row, session, extras)))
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
      { session }
    );
    if (!saved.matchedCount) throw new TripWriteError('CONFLICT');
  }
  await withLedgerV2(async () => {
    switch (undo.kind) {
      case 'budget':
        await withTripWriteInDatabase(db, tripId, actorId, async (session) => {
          // A concurrent restore may have committed while this transaction waited for the trip.
          const latest = await collection.findOne(
            {
              _id: row._id,
              actorId,
              tripId,
              operationId: row.operationId,
              purgeAt: { $gt: new Date() },
            },
            { session, projection: { restoredAt: 1 } }
          );
          if (!latest) throw new TripWriteError('FORBIDDEN');
          if (latest.restoredAt) return;
          const result = await writeBudgetInTripTransaction(db, session, actorId, tripId, {
            ...identity,
            base_currency: undo.currency,
            ...(undo.previous ?? { total: null, categories: [] }),
          });
          await finish(session, result.status === 'committed');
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
    }
  });
}
