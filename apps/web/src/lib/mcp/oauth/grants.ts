import { createHmac } from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';
import { mongo } from 'mongoose';
import { z } from 'zod';
import { idSchema } from '@travel-budget/contracts';
import { getEnv } from '@/lib/env';
import { toDateOnly } from '@/lib/itineraryDayTarget';
import { logger } from '@/lib/logger';
import {
  allTripAccess,
  scopeList,
  mutationScope,
  type MutationKind,
  type TripScope,
  requiresAdmin,
  requiresAcknowledgement,
  hasScope,
  tripAccess,
  tripScopes,
  type ReadGrant,
} from '../access';
import { consentLifetimeMs, hash, type Authorization, type OAuthConfig } from './config';

const accessSeconds = 900;
const grantMs = 30 * 24 * 60 * 60 * 1000;
type Grant = ReadGrant & {
  _id: string;
  clientId: string;
  clientName: string;
  redirectUri: string;
  resource: string;
  challenge: string;
  scope: string;
  authVersion: number;
  generation: number;
  draftFence?: number;
  // Absent on trip-specific grants. An empty list still shares basic trip information.
  allTripScopes?: TripScope[];
  permissionRevision?: number;
  expiresAt: Date;
  createdAt: Date;
  lastUsedAt?: Date;
  revokedAt: Date | null;
};
const grants = (db: mongo.Db) => db.collection<Grant>('mcpoauthgrants');

export async function withinLimit(db: mongo.Db, key: string, maximum: number) {
  const minute = Math.floor(Date.now() / 60000);
  const row = await db
    .collection<{ _id: string; count: number; expiresAt: Date }>('mcpoauthlimits')
    .findOneAndUpdate(
      { _id: hash(key) + ':' + minute },
      { $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date((minute + 2) * 60000) } },
      { upsert: true, returnDocument: 'after' }
    );
  return !!row && row.count <= maximum;
}

export async function memberTrips(
  db: mongo.Db,
  actorId: string,
  ids?: string[],
  session?: mongo.ClientSession
) {
  const rows = await db
    .collection('trips')
    .find(
      {
        'members.user': new mongo.ObjectId(actorId),
        expenseDeliveryDeleting: { $ne: true },
        ...(ids ? { _id: { $in: ids.map((id) => new mongo.ObjectId(id)) } } : {}),
      },
      {
        session,
        projection: {
          name: 1,
          startDate: 1,
          members: { $elemMatch: { user: new mongo.ObjectId(actorId) } },
        },
      }
    )
    .sort({ startDate: -1, _id: 1 })
    .toArray();
  return rows.map((row) => ({
    id: row._id.toHexString(),
    name: String(row.name),
    isAdmin: row.members?.[0]?.role === 'admin',
    startDate: toDateOnly(row.startDate) ?? undefined,
  }));
}

function allTripSelection(data: FormData, allowed: readonly string[]) {
  const raw = data.get('permissions');
  if (
    data.has('trip') ||
    data.getAll('allTrips').length !== 1 ||
    data.get('allTrips') !== 'on' ||
    data.getAll('permissions').length !== 1 ||
    typeof raw !== 'string' ||
    raw.length > 512
  )
    return null;
  try {
    const parsed = scopeList.safeParse(JSON.parse(raw));
    if (!parsed.success || parsed.data.some((s) => !allowed.includes(s))) return null;
    for (const scope of parsed.data) {
      if (
        requiresAcknowledgement(scope) &&
        (data.getAll('ack:' + scope).length !== 1 || data.get('ack:' + scope) !== 'on')
      )
        return null;
    }
    return { allTripScopes: parsed.data };
  } catch {
    return null;
  }
}

export function selection(data: FormData, request: Authorization) {
  if (data.has('allTrips') || data.has('permissions'))
    return allTripSelection(data, request.requested);
  const ids = data.getAll('trip');
  if (!ids.length || ids.length > 20 || !ids.every((id) => idSchema.safeParse(id).success))
    return null;
  for (const tripId of ids) {
    for (const scope of tripScopes) {
      const key = scope + ':' + tripId;
      if (
        requiresAcknowledgement(scope) &&
        data.has(key) &&
        (data.getAll(key).length !== 1 || data.get(key) !== 'on')
      )
        return null;
    }
  }
  const parsed = tripAccess.safeParse(
    ids.map((tripId) => ({
      tripId,
      scopes: tripScopes.filter(
        (scope) => request.requested.includes(scope) && data.has(scope + ':' + tripId)
      ),
    }))
  );
  return parsed.success ? parsed.data : null;
}

// A code, an access token and a refresh token each have their own signing domain.
// Only the grant and its current generation live in MongoDB, never bearer values.
type Kind = 'code' | 'access' | 'refresh';
const key = (kind: Kind) =>
  createHmac('sha256', getEnv().JWT_SECRET)
    .update('travel-budget/mcp/' + kind)
    .digest();
const claims = z.object({
  sub: z.uuid(),
  clientId: z.string(),
  generation: z.number().int().nonnegative(),
  exp: z.number(),
});
async function sign(config: OAuthConfig, grant: Grant, kind: Kind) {
  const limit = Math.floor(grant.expiresAt.getTime() / 1000);
  const ttl = kind === 'code' ? 120 : accessSeconds;
  const expiry = kind === 'refresh' ? limit : Math.min(limit, Math.floor(Date.now() / 1000) + ttl);
  return new SignJWT({ clientId: grant.clientId, generation: grant.generation })
    .setProtectedHeader({ alg: 'HS256', typ: 'mcp-' + kind + '+jwt' })
    .setSubject(grant._id)
    .setIssuer(config.issuer)
    .setAudience(config.resource)
    .setIssuedAt()
    .setExpirationTime(expiry)
    .sign(key(kind));
}
async function verify(config: OAuthConfig, token: string, kind: Kind) {
  try {
    const { payload } = await jwtVerify(token, key(kind), {
      algorithms: ['HS256'],
      typ: 'mcp-' + kind + '+jwt',
      issuer: config.issuer,
      audience: config.resource,
    });
    return claims.parse(payload);
  } catch {
    return null;
  }
}
export async function approve(
  db: mongo.Db,
  config: OAuthConfig,
  request: Authorization,
  actor: { userId: string; authVersion?: number },
  selection: ReadGrant['trips'] | { allTripScopes: TripScope[] },
  id: string
) {
  const client = config.clients.find((c) => c.id === request.clientId);
  const trips = Array.isArray(selection) ? selection : [];
  const allTripScopes = Array.isArray(selection) ? undefined : selection.allTripScopes;
  const selected = allTripScopes ?? trips.flatMap((t) => t.scopes);
  if (
    !client?.redirectUris.includes(request.redirectUri) ||
    request.resource !== config.resource ||
    !(
      allTripScopes === undefined ? tripAccess.safeParse(trips) : scopeList.safeParse(allTripScopes)
    ).success ||
    selected.some((s) => !request.requested.includes(s))
  )
    return null;
  if (!(await withinLimit(db, 'consent:' + actor.userId, 20))) return null;
  if (allTripScopes === undefined) {
    const allowed = await memberTrips(
      db,
      actor.userId,
      trips.map((t) => t.tripId)
    );
    if (
      allowed.length !== trips.length ||
      trips.some(
        (t) => t.scopes.some(requiresAdmin) && !allowed.some((a) => a.id === t.tripId && a.isAdmin)
      )
    )
      return null;
  }
  const scope = request.requested
    .filter((s) => s === 'trips:read' || s === 'offline_access' || selected.some((v) => v === s))
    .join(' ');
  const grant: Grant = {
    _id: id,
    actorId: actor.userId,
    authVersion: actor.authVersion ?? 0,
    trips,
    ...(allTripScopes !== undefined ? { allTripScopes } : {}),
    permissionRevision: 0,
    scope,
    clientId: client.id,
    clientName: client.name,
    redirectUri: request.redirectUri,
    resource: config.resource,
    challenge: request.challenge,
    generation: 0,
    createdAt: new Date(),
    expiresAt: new Date(Date.now() + consentLifetimeMs),
    revokedAt: null,
  };
  try {
    await grants(db).insertOne(grant);
  } catch (error) {
    if (error instanceof mongo.MongoServerError && error.code === 11000) return null;
    throw error;
  }
  return sign(config, grant, 'code');
}

async function activeGrant(
  db: mongo.Db,
  config: OAuthConfig,
  id: string,
  identity: string | { actorId: string },
  session?: mongo.ClientSession
) {
  const row = await grants(db).findOne(
    {
      _id: id,
      ...(typeof identity === 'string' ? { clientId: identity } : { actorId: identity.actorId }),
      resource: config.resource,
      revokedAt: null,
      expiresAt: { $gt: new Date() },
    },
    { session }
  );
  if (
    !row ||
    !config.clients.some(
      (c) => c.id === row.clientId && c.redirectUris.includes(row.redirectUri)
    ) ||
    (row.allTripScopes !== undefined &&
      (!scopeList.safeParse(row.allTripScopes).success ||
        row.allTripScopes.some((s) => !row.scope.split(' ').includes(s))))
  )
    return null;
  const user = await db
    .collection('users')
    .findOne(
      { _id: new mongo.ObjectId(row.actorId), isVirtual: { $ne: true } },
      { session, projection: { authVersion: 1 } }
    );
  if (!user || (user.authVersion ?? 0) !== row.authVersion) return null;
  return row;
}
// A write to the same authorization document serializes confirmation with revocation.
export async function draftGrant(
  db: mongo.Db,
  config: OAuthConfig,
  kind: MutationKind,
  ref: { grantId: string; actorId: string; clientId: string; tripId: string; direct?: boolean },
  session?: mongo.ClientSession,
  extra?: 'itinerary:edit' | 'itinerary:delete' | 'expenses:edit' | 'expenses:delete'
) {
  const row = await activeGrant(db, config, ref.grantId, ref.clientId, session);
  if (!row || !row.generation || row.actorId !== ref.actorId) return null;
  const needed = mutationScope(kind, ref.direct);
  if (ref.direct && !row.scope?.split(' ').includes(needed)) return null;
  if (extra && (!extra.startsWith(kind + ':') || !row.scope?.split(' ').includes(extra)))
    return null;
  const covers = (scopes: TripScope[]) =>
    hasScope(scopes, needed) && (!extra || hasScope(scopes, extra));
  if (row.allTripScopes !== undefined) {
    if (!covers(row.allTripScopes)) return null;
    const [membership] = await memberTrips(db, row.actorId, [ref.tripId], session);
    if (!membership || (requiresAdmin(needed) && !membership.isAdmin)) return null;
  } else if (!row.trips.some((t) => t.tripId === ref.tripId && covers(t.scopes))) return null;
  if (session) {
    const result = await grants(db).updateOne(
      { _id: row._id, revokedAt: null, expiresAt: { $gt: new Date() } },
      { $inc: { draftFence: 1 } },
      { session }
    );
    if (!result.matchedCount) return null;
  }
  return { clientName: row.clientName, expiresAt: row.expiresAt };
}

// Keep the OAuth scope ceiling and token generation intact. A settings edit may only
// enable permissions that this connection already received in its OAuth exchange.
export async function editPermissions(
  db: mongo.Db,
  config: OAuthConfig,
  actor: { userId: string; authVersion?: number },
  grantId: string,
  revision: number,
  data: FormData
) {
  if (!z.uuid().safeParse(grantId).success || !Number.isSafeInteger(revision) || revision < 0)
    return false;
  const row = await activeGrant(db, config, grantId, { actorId: actor.userId });
  if (
    !row ||
    !row.generation ||
    row.actorId !== actor.userId ||
    row.authVersion !== (actor.authVersion ?? 0) ||
    (row.permissionRevision ?? 0) !== revision
  )
    return false;
  const chosen = allTripSelection(data, row.scope.split(' '));
  if (!chosen) return false;
  const result = await grants(db).updateOne(
    {
      _id: grantId,
      actorId: actor.userId,
      authVersion: row.authVersion,
      revokedAt: null,
      expiresAt: { $gt: new Date() },
      permissionRevision: row.permissionRevision ?? { $exists: false },
    },
    { $set: { trips: [], allTripScopes: chosen.allTripScopes, permissionRevision: revision + 1 } }
  );
  if (result.modifiedCount)
    logger.info('MCP permissions updated', { grantId, revision: revision + 1 });
  return !!result.modifiedCount;
}

export async function revokeGrant(db: mongo.Db, actorId: string, id: string) {
  if (!z.uuid().safeParse(id).success) return;
  const changed = await grants(db).updateOne(
    { _id: id, actorId, revokedAt: null },
    { $set: { revokedAt: new Date() } }
  );
  if (changed.modifiedCount) logger.info('MCP authorization revoked', { grantId: id });
}
export async function revokeToken(
  db: mongo.Db,
  config: OAuthConfig,
  clientId: string,
  token: string
) {
  const payload =
    (await verify(config, token, 'access')) ?? (await verify(config, token, 'refresh'));
  if (!payload || payload.clientId !== clientId) return;
  const row = await activeGrant(db, config, payload.sub, clientId);
  if (row) await revokeGrant(db, row.actorId, row._id);
}
export async function exchange(
  db: mongo.Db,
  config: OAuthConfig,
  clientId: string,
  form: URLSearchParams
) {
  const refresh = form.get('grant_type') === 'refresh_token';
  const value = form.get(refresh ? 'refresh_token' : 'code');
  if (!value || form.get('resource') !== config.resource) return null;
  const payload = await verify(config, value, refresh ? 'refresh' : 'code');
  if (!payload || payload.clientId !== clientId) return null;
  const row = await activeGrant(db, config, payload.sub, clientId);
  if (!row) return null;
  const offline = row.scope.split(' ').includes('offline_access');
  if (refresh) {
    if (!offline || (form.has('scope') && form.get('scope') !== row.scope)) return null;
  } else {
    const verifier = form.get('code_verifier') ?? '';
    if (
      !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier) ||
      hash(verifier) !== row.challenge ||
      form.get('redirect_uri') !== row.redirectUri
    )
      return null;
  }
  const expiresAt = refresh
    ? row.expiresAt
    : new Date(Date.now() + (offline ? grantMs : accessSeconds * 1000));
  // One compare-and-swap consumes the code or rotates the refresh token even under concurrent requests.
  const next = await grants(db).findOneAndUpdate(
    {
      _id: row._id,
      generation: payload.generation,
      revokedAt: null,
      expiresAt: { $gt: new Date() },
    },
    { $inc: { generation: 1 }, $set: { expiresAt } },
    { returnDocument: 'after' }
  );
  if (!next) {
    // Reuse of an authenticated credential invalidates its whole token family.
    await revokeGrant(db, row.actorId, row._id);
    return null;
  }
  logger.info('MCP authorization exchanged', { grantId: row._id, clientId, refresh });
  return {
    access_token: await sign(config, next, 'access'),
    token_type: 'Bearer',
    scope: next.scope,
    expires_in: Math.min(
      accessSeconds,
      Math.floor(expiresAt.getTime() / 1000) - Math.floor(Date.now() / 1000)
    ),
    ...(offline ? { refresh_token: await sign(config, next, 'refresh') } : {}),
  };
}

export async function resolveAccess(db: mongo.Db, config: OAuthConfig, token: string) {
  const payload = await verify(config, token, 'access');
  if (!payload) return null;
  const row = await activeGrant(db, config, payload.sub, payload.clientId);
  if (!row || !row.generation || row.generation !== payload.generation) return null;
  if (!(await withinLimit(db, 'read:' + row.actorId + ':' + row.clientId, 120)))
    return 'limited' as const;
  const touched = await grants(db).updateOne(
    {
      _id: row._id,
      generation: row.generation,
      permissionRevision: row.permissionRevision ?? { $exists: false },
      revokedAt: null,
      expiresAt: { $gt: new Date() },
    },
    { $set: { lastUsedAt: new Date() } }
  );
  if (!touched.matchedCount) return null;
  if (row.allTripScopes !== undefined) {
    const trips = allTripAccess(row.allTripScopes, await memberTrips(db, row.actorId));
    return { actorId: row.actorId, trips, grantId: row._id, clientId: row.clientId };
  }
  const ids = row.trips.filter((t) => t.scopes.some(requiresAdmin)).map((t) => t.tripId);
  if (ids.length) {
    const admins = new Set(
      (await memberTrips(db, row.actorId, ids)).filter((t) => t.isAdmin).map((t) => t.id)
    );
    for (const t of row.trips)
      if (!admins.has(t.tripId)) t.scopes = t.scopes.filter((s) => !requiresAdmin(s));
  }
  return { actorId: row.actorId, trips: row.trips, grantId: row._id, clientId: row.clientId };
}
export async function connections(db: mongo.Db, actorId: string, authVersion: number) {
  return grants(db)
    .find(
      {
        actorId,
        authVersion,
        revokedAt: null,
        generation: { $gt: 0 },
        expiresAt: { $gt: new Date() },
      },
      {
        projection: {
          clientName: 1,
          trips: 1,
          scope: 1,
          allTripScopes: 1,
          permissionRevision: 1,
          lastUsedAt: 1,
          expiresAt: 1,
        },
      }
    )
    .sort({ createdAt: -1 })
    .toArray();
}
