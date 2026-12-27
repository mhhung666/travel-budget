import { auditChanges, type ActivityChange, type Audit } from './activityChanges';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { mongo } from 'mongoose';
import { withMongoTransaction, type TransactionOptions } from '@/lib/mongoDeadline';
import { z } from 'zod';
import {
  clientRequestIdSchema,
  dateSchema,
  idSchema,
  resourceRevisionSchema,
  tripFieldsSchema,
  tripLocationSchema,
} from '@travel-budget/contracts';
import { getAllCurrencyCodes } from '@/constants/currencies';
import { ROUTES } from '@/constants/routes';
import { getEnv } from '@/lib/env';
import { currentLedger, withLedgerV2 } from '@/lib/ledger';
import { enterTrip } from '@/lib/tripEntry';
import { manageTrip, readTripSettings } from '@/lib/tripManagement';
import { TripWriteError, withTripWriteInDatabase } from '@/lib/tripWriteTransaction';
import { hasScope, mutationScope, type OAuthGrant } from './access';
import { directResult } from './direct';
import { requestGuard } from './insertOnce';
import { hash, oauthConfig } from './oauth/config';
import { draftGrant, withinLimit } from './oauth/grants';

const location = z.strictObject({
  name: tripLocationSchema.shape.name,
  displayName: tripLocationSchema.shape.display_name,
  lat: tripLocationSchema.shape.lat,
  lon: tripLocationSchema.shape.lon,
});
const fields = z.strictObject({
  name: tripFieldsSchema.shape.name,
  description: tripFieldsSchema.shape.description.removeDefault(),
  startDate: dateSchema.nullable(),
  endDate: dateSchema.nullable(),
  destination: location.nullable(),
});
type Fields = z.infer<typeof fields>;
const currency = z.enum(getAllCurrencyCodes());
export const tripCreateProposal = fields
  .partial()
  .extend({
    requestId: clientRequestIdSchema.toLowerCase(),
    name: fields.shape.name,
    baseCurrency: currency,
  })
  .refine((p) => !p.startDate || !p.endDate || p.startDate <= p.endDate);
export const tripUpdateProposal = z.strictObject({
  requestId: clientRequestIdSchema.toLowerCase(),
  tripId: idSchema.toLowerCase(),
  expectedRevision: resourceRevisionSchema,
  changes: fields.partial().refine((v) => Object.keys(v).length > 0),
});
export const tripDraftId = z.string().regex(/^t_[\w-]{43}$/);
export const tripStatusSchema = z.strictObject({
  tripId: idSchema.toLowerCase().optional(),
  draftId: tripDraftId,
});

type Proposal = z.infer<typeof tripCreateProposal> | z.infer<typeof tripUpdateProposal>;
type Draft = {
  _id: string;
  actorId: string;
  clientId: string;
  grantId: string;
  tripId: string | null;
  kind: 'trip-create' | 'trip-settings';
  direct: boolean;
  proposal: Proposal;
  before: Fields | null;
  baseCurrency: string;
  operationId: string;
  status: 'pending' | 'applied' | 'discarded' | 'conflict';
  createdAt: Date;
  decidedAt?: Date;
  expiresAt: Date;
  purgeAt: Date;
};
const drafts = (db: mongo.Db) => db.collection<Draft>('mcptripdrafts');
const hidden = { error: 'NOT_FOUND' } as const;
const day = 86400000;
function status(row: Draft) {
  return row.status === 'pending' && row.expiresAt.getTime() <= Date.now() ? 'expired' : row.status;
}
function summary(row: Draft, issuer: string) {
  return {
    tripId: row.tripId,
    draftId: row._id,
    status: status(row),
    reviewUrl: issuer + ROUTES.TRIP_DRAFT(row._id),
    expiresAt: row.expiresAt.toISOString(),
  };
}
export async function getTripSettings(db: mongo.Db, actorId: string, tripId: string) {
  const current = await readTripSettings(db, actorId, tripId, getEnv().JWT_SECRET);
  if (current.role !== 'admin') return null;
  const { name, description, startDate, endDate, destination, revision } = current;
  return {
    tripId,
    revision,
    baseCurrency: currentLedger().baseCurrency,
    name,
    description,
    startDate,
    endDate,
    destination: destination && {
      name: destination.name,
      displayName: destination.display_name,
      lat: destination.lat,
      lon: destination.lon,
    },
  };
}

function values(proposal: Proposal, before: Fields | null): Fields {
  if ('changes' in proposal && before) return { ...before, ...proposal.changes };
  if ('changes' in proposal) throw new TripWriteError('CONFLICT');
  return {
    name: proposal.name,
    description: proposal.description ?? '',
    startDate: proposal.startDate ?? null,
    endDate: proposal.endDate ?? null,
    destination: proposal.destination ?? null,
  };
}
function validateChanges(before: Fields | null, next: Fields) {
  if (next.startDate && next.endDate && next.startDate > next.endDate) return 'INVALID_ARGUMENTS';
  if (before && isDeepStrictEqual(before, next)) return 'NO_CHANGES';
}

export async function tripDraftTool(
  db: mongo.Db,
  grant: OAuthGrant,
  action: 'propose_trip_create' | 'propose_trip_update' | 'get_draft_status',
  args: unknown,
  direct = false
) {
  const parsed = (
    action === 'propose_trip_create'
      ? tripCreateProposal
      : action === 'propose_trip_update'
        ? tripUpdateProposal
        : tripStatusSchema
  ).safeParse(args);
  if (!parsed.success) return { error: 'INVALID_ARGUMENTS' };
  const input = parsed.data;
  const { actorId, clientId, grantId } = grant;
  const ref = { actorId, clientId, grantId };
  const config = oauthConfig();
  if (!config) return hidden;
  const allowed = (kind: Draft['kind'], tripId: string | null) => {
    const scopes =
      kind === 'trip-create'
        ? grant.creationScopes
        : grant.trips.find((t) => t.tripId === tripId)?.scopes;
    return scopes && hasScope(scopes, mutationScope(kind, direct));
  };
  if ('draftId' in input) {
    const row = await drafts(db).findOne({ _id: input.draftId, ...ref, direct: false });
    if (
      !row ||
      (input.tripId !== undefined && input.tripId !== row.tripId) ||
      (row.kind === 'trip-settings' && !input.tripId) ||
      !allowed(row.kind, row.tripId) ||
      !(await draftGrant(db, config, row.kind, row))
    )
      return hidden;
    return summary(row, config.issuer);
  }

  const kind = 'tripId' in input ? 'trip-settings' : 'trip-create';
  const tripId = 'tripId' in input ? input.tripId : null;
  if (!allowed(kind, tripId)) return hidden;
  const authorize = (options?: TransactionOptions) =>
    draftGrant(db, config, kind, { ...ref, tripId, direct }, options);
  const access = await authorize();
  if (!access) return hidden;
  // The request key must survive allocation of a new trip ID.
  const _id = 't_' + hash(JSON.stringify([grantId, input.requestId]));
  const load = () => drafts(db).findOne({ _id, ...ref });
  const respond = async (row: Draft) => {
    if (row.direct !== direct || !isDeepStrictEqual(row.proposal, input))
      return { error: 'REQUEST_ID_REUSED' };
    if (!direct) {
      if (row.kind === 'trip-create' && row.tripId && !(await draftGrant(db, config, kind, row)))
        return hidden;
      return summary(row, config.issuer);
    }
    const result = await decideTrip(db, { actorId, id: _id, operationId: row.operationId }, null);
    if (result === 'invalid') return { error: 'INVALID_ARGUMENTS' };
    return directResult({ tripId: result.tripId, proposal: input }, result.status);
  };
  const previous = await load();
  if (previous) return respond(previous);
  const guard = requestGuard(db, load, authorize, respond);
  if (!(await withinLimit(db, 'trip:' + actorId + ':' + clientId, 20)))
    return guard.recover('RATE_LIMITED');
  let before: Fields | null = null;
  let baseCurrency: string;
  if ('tripId' in input) {
    const current = await getTripSettings(db, actorId, input.tripId);
    if (!current) return hidden;
    if (current.revision !== input.expectedRevision) return guard.recover('RESOURCE_CHANGED');
    baseCurrency = current.baseCurrency;
    const { name, description, startDate, endDate, destination } = current;
    before = { name, description, startDate, endDate, destination };
  } else baseCurrency = input.baseCurrency;
  const error = validateChanges(before, values(input, before));
  if (error) return { error };
  const now = Date.now();
  const draft: Draft = {
    _id,
    ...ref,
    tripId,
    kind,
    direct,
    proposal: input,
    before,
    baseCurrency,
    operationId: randomUUID(),
    status: 'pending',
    createdAt: new Date(now),
    expiresAt: new Date(Math.min(now + day, access.expiresAt.getTime())),
    purgeAt: new Date(now + 31 * day),
  };
  const stored = await guard.insert(draft, (value, options) =>
    drafts(db).insertOne(value, options())
  );
  return respond(stored);
}

export async function pendingTripDrafts(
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
        direct: false,
        grantId: { $in: grantIds },
        status: 'pending',
        expiresAt: { $gt: new Date() },
      },
      { projection: { grantId: 1, tripId: 1, createdAt: 1, clientId: 1, expiresAt: 1, kind: 1 } }
    )
    .sort({ createdAt: -1 })
    .limit(50)
    .toArray();
}

async function ownedDraft(db: mongo.Db, actorId: string, id: string, direct: boolean) {
  if (!tripDraftId.safeParse(id).success) return null;
  const draft = await drafts(db).findOne({ _id: id, actorId, direct });
  if (!draft) return null;
  const config = oauthConfig();
  if (!config) return null;
  const access = await draftGrant(db, config, draft.kind, draft);
  return access && { config, clientName: access.clientName, draft };
}
export async function tripReview(db: mongo.Db, actorId: string, id: string) {
  const found = await ownedDraft(db, actorId, id, false);
  if (!found) return null;
  const { draft, clientName } = found;
  const { operationId, tripId, expiresAt, baseCurrency, before, proposal } = draft;
  return {
    operationId,
    tripId,
    expiresAt,
    clientName,
    baseCurrency,
    before,
    status: status(draft),
    next: values(proposal, before),
    keys: 'changes' in proposal ? Object.keys(proposal.changes) : Object.keys(fields.shape),
  };
}

type Identity = { actorId: string; id: string; operationId: string };
export async function decideTrip(db: mongo.Db, identity: Identity, form: FormData | null) {
  const { actorId, id, operationId } = identity;
  const found = await ownedDraft(db, actorId, id, form === null);
  if (!found || found.draft.operationId !== operationId) throw new TripWriteError('FORBIDDEN');
  const { draft, config } = found;
  const { proposal, before, tripId } = draft;
  const result = (row: Draft) => ({ status: status(row), tripId: row.tripId });
  if (status(draft) !== 'pending') return result(draft);
  const decision = form === null ? 'apply' : form.get('decision');
  if (
    (form && form.getAll('decision').length !== 1) ||
    (decision !== 'apply' && decision !== 'discard')
  )
    return 'invalid' as const;

  async function finish(
    options: TransactionOptions,
    next: Exclude<Draft['status'], 'pending'>,
    target = tripId,
    audit?: Audit
  ) {
    if (!(await draftGrant(db, config, draft.kind, draft, options)))
      throw new TripWriteError('FORBIDDEN');
    const saved = await drafts(db).updateOne(
      {
        _id: id,
        actorId,
        operationId,
        tripId,
        direct: draft.direct,
        status: 'pending',
        expiresAt: { $gt: new Date() },
      },
      { $set: { status: next, decidedAt: new Date(), tripId: target, ...(audit && { audit }) } },
      options()
    );
    if (!saved.matchedCount) throw new TripWriteError('CONFLICT');
  }
  return withLedgerV2(async () => {
    try {
      if (decision === 'discard') {
        if (tripId)
          await withTripWriteInDatabase(
            db,
            tripId,
            actorId,
            (_, options) => finish(options, 'discarded'),
            'admin'
          );
        else
          await db.client.withSession((s) =>
            withMongoTransaction(s, (_, options) => finish(options, 'discarded'), {
              readConcern: { level: 'snapshot' },
              writeConcern: { w: 'majority' },
              budgetMS: 20_000,
            })
          );
      } else {
        const next = values(proposal, before);
        const changed = (key: keyof Fields) =>
          !('changes' in proposal) || Object.hasOwn(proposal.changes, key);
        if (form) {
          for (const key of ['name', 'description', 'startDate', 'endDate'] as const) {
            if (!changed(key)) continue;
            const value = form.get(key);
            if (typeof value !== 'string' || form.getAll(key).length !== 1)
              return 'invalid' as const;
            const parsed = fields.shape[key].safeParse(
              key.endsWith('Date') && !value ? null : value
            );
            if (!parsed.success) return 'invalid' as const;
            Object.assign(next, { [key]: parsed.data });
          }
        }
        if (validateChanges(before, next)) return 'invalid' as const;
        const changesForHistory: ActivityChange[] = (
          ['name', 'description', 'startDate', 'endDate'] as const
        ).map((field) => ({ field, before: before?.[field] ?? null, after: next[field] }));
        changesForHistory.push({
          field: 'destination',
          before: before?.destination?.displayName ?? null,
          after: next.destination?.displayName ?? null,
        });
        if (!before)
          changesForHistory.push({ field: 'currency', before: null, after: draft.baseCurrency });
        const previous =
          before && !changed('startDate') && !changed('endDate') && !changed('destination')
            ? {
                kind: 'trip' as const,
                previous: {
                  ...(changed('name') && { name: before.name }),
                  ...(changed('description') && { description: before.description }),
                },
              }
            : undefined;
        const pin = next.destination;
        const destination = pin && {
          name: pin.name,
          display_name: pin.displayName,
          lat: pin.lat,
          lon: pin.lon,
        };
        const changes = {
          ...(changed('name') && { name: next.name }),
          ...(changed('description') && { description: next.description }),
          ...(changed('startDate') && { start_date: next.startDate }),
          ...(changed('endDate') && { end_date: next.endDate }),
        };
        if ('tripId' in proposal) {
          await manageTrip(
            db,
            actorId,
            proposal.tripId,
            'trip.update',
            {
              client_request_id: operationId,
              expected_revision: proposal.expectedRevision,
              changes: {
                ...changes,
                // Preserve rich location metadata when a client echoes the current pin.
                ...(changed('destination') &&
                  !isDeepStrictEqual(before?.destination, pin) && {
                    destination_location: destination,
                  }),
              },
            },
            getEnv().JWT_SECRET,
            (options, committed, revision) =>
              finish(
                options,
                committed ? 'applied' : 'conflict',
                tripId,
                committed ? auditChanges(changesForHistory, previous, revision) : undefined
              )
          );
        } else {
          await enterTrip(
            db,
            actorId,
            'trip.create',
            {
              client_request_id: operationId,
              base_currency: draft.baseCurrency,
              ...changes,
            },
            undefined,
            destination,
            (options, created) =>
              finish(options, 'applied', created, auditChanges(changesForHistory))
          );
        }
      }
    } catch (error) {
      const latest = await ownedDraft(db, actorId, id, form === null);
      if (latest && status(latest.draft) !== 'pending') return result(latest.draft);
      throw error;
    }
    // A concurrent replay may have returned the winning receipt, including a different review decision.
    const latest = await ownedDraft(db, actorId, id, form === null);
    if (!latest) throw new TripWriteError('FORBIDDEN');
    return result(latest.draft);
  });
}
