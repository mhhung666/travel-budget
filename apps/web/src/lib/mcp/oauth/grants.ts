import bcrypt from 'bcryptjs';
import { createHmac, randomUUID } from 'node:crypto';
import { errors, SignJWT, jwtVerify } from 'jose';
import { mongo } from 'mongoose';
import { z } from 'zod';
import { idSchema, passwordChangeInput } from '@travel-budget/contracts';
import { getEnv } from '@/lib/env';
import { toDateOnly } from '@/lib/itineraryDayTarget';
import { logger } from '@/lib/logger';
import { rejected, type OAuthDiagnostic } from './diagnostics';
import {
  allTripAccess,
  isCreationScope,
  scopeList,
  mutationScope,
  type ExtraScope,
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
  // The old token family can only see current scopes, never the requested ones.
  upgrade?: { scopes: TripScope[]; until: Date } | null;
  promptRevision?: number | null;
  family?: string;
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
      { upsert: true, returnDocument: 'after', projection: { _id: 0, count: 1 } }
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
    raw.length > 1024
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
type Kind = 'code' | 'access' | 'refresh' | 'upgrade';
const key = (kind: Kind) =>
  createHmac('sha256', getEnv().JWT_SECRET)
    .update('travel-budget/mcp/' + kind)
    .digest();
const claims = z.object({
  sub: z.uuid(),
  clientId: z.string(),
  generation: z.number().int().nonnegative(),
  exp: z.number(),
  family: z.uuid().optional(),
  step: z
    .strictObject({
      revision: z.number().int().nonnegative(),
      challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
      offline: z.boolean(),
    })
    .optional(),
});
async function sign(
  config: OAuthConfig,
  grant: Pick<Grant, '_id' | 'clientId' | 'generation' | 'family' | 'expiresAt'>,
  kind: Kind,
  step?: z.infer<typeof claims>['step']
) {
  const limit = Math.floor(grant.expiresAt.getTime() / 1000);
  const ttl = kind === 'code' || kind === 'upgrade' ? 120 : accessSeconds;
  const expiry = kind === 'refresh' ? limit : Math.min(limit, Math.floor(Date.now() / 1000) + ttl);
  return new SignJWT({
    clientId: grant.clientId,
    generation: grant.generation,
    family: grant.family,
    step,
  })
    .setProtectedHeader({ alg: 'HS256', typ: 'mcp-' + kind + '+jwt' })
    .setSubject(grant._id)
    .setIssuer(config.issuer)
    .setAudience(config.resource)
    .setIssuedAt()
    .setExpirationTime(expiry)
    .sign(key(kind));
}
async function verify(config: OAuthConfig, token: string, kind: Kind, trace?: OAuthDiagnostic) {
  try {
    const { payload } = await jwtVerify(token, key(kind), {
      algorithms: ['HS256'],
      typ: 'mcp-' + kind + '+jwt',
      issuer: config.issuer,
      audience: config.resource,
    });
    return claims.parse(payload);
  } catch (error) {
    // Only a signature-verified expiration may contribute identifiers to the log.
    if (trace && error instanceof errors.JWTExpired) {
      const expired = claims.safeParse(error.payload);
      if (expired.success) identify(trace, expired.data);
      trace.reason = 'expired_token';
    }
    return null;
  }
}
function identify(trace: OAuthDiagnostic | undefined, payload: z.infer<typeof claims>) {
  if (!trace) return;
  trace.grantId = payload.sub;
  trace.clientId ??= payload.clientId;
  trace.tokenGeneration = payload.generation;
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
  session?: mongo.ClientSession,
  trace?: OAuthDiagnostic
) {
  trace?.refreshPhase('grant');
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
  if (!row) return rejected(trace, 'grant_inactive');
  if (trace) trace.grantGeneration = row.generation;
  if (
    !config.clients.some((c) => c.id === row.clientId && c.redirectUris.includes(row.redirectUri))
  )
    return rejected(trace, 'registration_changed');
  if (
    row.allTripScopes !== undefined &&
    (!scopeList.safeParse(row.allTripScopes).success ||
      row.allTripScopes.some((s) => !row.scope.split(' ').includes(s)))
  )
    return rejected(trace, 'invalid_scopes');
  trace?.refreshPhase('user');
  const user = await db
    .collection('users')
    .findOne(
      { _id: new mongo.ObjectId(row.actorId), isVirtual: { $ne: true } },
      { session, projection: { authVersion: 1 } }
    );
  if (!user) return rejected(trace, 'user_unavailable');
  if ((user.authVersion ?? 0) !== row.authVersion) return rejected(trace, 'auth_version_changed');
  return row;
}
// A write to the same authorization document serializes confirmation with revocation.
export async function draftGrant(
  db: mongo.Db,
  config: OAuthConfig,
  kind: MutationKind,
  ref: {
    grantId: string;
    actorId: string;
    clientId: string;
    tripId: string | null;
    direct?: boolean;
  },
  session?: mongo.ClientSession,
  extra?: ExtraScope | readonly ExtraScope[]
) {
  const row = await activeGrant(db, config, ref.grantId, ref.clientId, session);
  if (!row || !row.generation || row.actorId !== ref.actorId) return null;
  const needed = mutationScope(kind, ref.direct);
  const extras = !extra ? [] : Array.isArray(extra) ? extra : [extra];
  if (ref.direct && !row.scope?.split(' ').includes(needed)) return null;
  const grantedScopeList = row.scope?.split(' ') ?? [];
  if (extras.some((s) => !s.startsWith(kind + ':') || !grantedScopeList.includes(s))) return null;
  const covers = (scopes: TripScope[]) =>
    hasScope(scopes, needed) && extras.every((s) => hasScope(scopes, s));
  if (kind === 'trip-create') {
    // A pending creation has no parent. Replaying the result still requires membership.
    if (!row.allTripScopes || !covers(row.allTripScopes)) return null;
    if (ref.tripId && !(await memberTrips(db, row.actorId, [ref.tripId], session)).length)
      return null;
  } else {
    if (!ref.tripId) return null;
    const scopes = row.allTripScopes ?? row.trips.find((t) => t.tripId === ref.tripId)?.scopes;
    if (!scopes || !covers(scopes)) return null;
    if (row.allTripScopes !== undefined || kind === 'trip-settings') {
      const [membership] = await memberTrips(db, row.actorId, [ref.tripId], session);
      if (!membership || (requiresAdmin(needed) && !membership.isAdmin)) return null;
    }
  }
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

// Only a fresh authorization code with PKCE may replace the OAuth scope ceiling.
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
  const expected = {
    _id: grantId,
    actorId: actor.userId,
    authVersion: row.authVersion,
    revokedAt: null,
    expiresAt: { $gt: new Date() },
    permissionRevision: row.permissionRevision ?? { $exists: false },
  };
  if (data.get('cancelUpgrade') === 'on') {
    if (!row.upgrade) return false;
    const canceled = await grants(db).updateOne(expected, {
      $set: { upgrade: null, promptRevision: null, permissionRevision: revision + 1 },
    });
    return canceled.modifiedCount ? ('canceled' as const) : false;
  }
  const chosen = allTripSelection(data, tripScopes);
  if (!chosen) return false;
  const desired = chosen.allTripScopes;
  const upgrading =
    row.allTripScopes === undefined || desired.some((s) => !row.allTripScopes?.includes(s));
  const external = desired.some((s) => !row.scope.split(' ').includes(s));
  if (external && (data.getAll('reauthorize').length !== 1 || data.get('reauthorize') !== 'on'))
    return false;
  if (upgrading) {
    const parsed = passwordChangeInput.shape.current_password.safeParse(data.get('password'));
    if (!parsed.success || data.getAll('password').length !== 1) return 'password' as const;
    if (!(await withinLimit(db, 'permission-password:' + actor.userId, 5)))
      return 'limited' as const;
    const user = await db
      .collection('users')
      .findOne(
        { _id: new mongo.ObjectId(actor.userId), isVirtual: { $ne: true } },
        { projection: { password: 1, authVersion: 1 } }
      );
    if (
      !user ||
      (user.authVersion ?? 0) !== row.authVersion ||
      typeof user.password !== 'string' ||
      !(await bcrypt.compare(parsed.data, user.password))
    )
      return 'password' as const;
  }
  // Enforce reductions immediately even for mixed edits. Never extend trip coverage
  // or enable additions while waiting for the assistant's new OAuth flow.
  const retain = (scopes: TripScope[]) => scopes.filter((s) => desired.includes(s));
  const rights = external
    ? row.allTripScopes === undefined
      ? { trips: row.trips.map((t) => ({ ...t, scopes: retain(t.scopes) })) }
      : { allTripScopes: retain(row.allTripScopes) }
    : { trips: [], allTripScopes: desired };
  const upgrade = external
    ? {
        scopes: desired,
        until: new Date(Math.min(Date.now() + consentLifetimeMs, row.expiresAt.getTime())),
      }
    : null;
  const result = await grants(db).updateOne(expected, {
    $set: {
      ...rights,
      upgrade,
      promptRevision: external ? revision + 1 : null,
      permissionRevision: revision + 1,
    },
  });
  if (result.modifiedCount)
    logger.info('MCP permissions updated', { grantId, revision: revision + 1 });
  return result.modifiedCount ? (external ? ('reauthorize' as const) : true) : false;
}

export type UpgradeOffer = { id: string; revision: number; scopes: TripScope[]; offline: boolean };
export async function pendingUpgrade(
  db: mongo.Db,
  config: OAuthConfig,
  viewer: { userId: string; authVersion?: number },
  request: Authorization
): Promise<UpgradeOffer | null> {
  const now = new Date();
  const rows = await grants(db)
    .find(
      {
        actorId: viewer.userId,
        authVersion: viewer.authVersion ?? 0,
        clientId: request.clientId,
        redirectUri: request.redirectUri,
        resource: config.resource,
        generation: { $gt: 0 },
        revokedAt: null,
        expiresAt: { $gt: now },
        'upgrade.until': { $gt: now },
      },
      { projection: { upgrade: 1, permissionRevision: 1, scope: 1 } }
    )
    .limit(2)
    .toArray();
  // Never guess which of two connections with the same callback should be replaced.
  const [row] = rows;
  if (
    rows.length !== 1 ||
    !row.upgrade ||
    !row.permissionRevision ||
    !scopeList.safeParse(row.upgrade.scopes).success
  )
    return null;
  return {
    id: row._id,
    revision: row.permissionRevision,
    scopes: row.upgrade.scopes,
    offline: row.scope.split(' ').includes('offline_access'),
  };
}

export async function approveUpgrade(
  db: mongo.Db,
  config: OAuthConfig,
  actor: { userId: string; authVersion?: number },
  request: Authorization,
  offer: UpgradeOffer,
  data: FormData
) {
  const row = await activeGrant(db, config, offer.id, { actorId: actor.userId });
  const chosen = allTripSelection(data, request.requested);
  if (
    !row ||
    !row.generation ||
    row.authVersion !== (actor.authVersion ?? 0) ||
    row.clientId !== request.clientId ||
    row.redirectUri !== request.redirectUri ||
    row.permissionRevision !== offer.revision ||
    !row.upgrade ||
    row.upgrade.until.getTime() <= Date.now() ||
    !chosen ||
    chosen.allTripScopes.length !== row.upgrade.scopes.length ||
    row.upgrade.scopes.some((s) => !chosen.allTripScopes.includes(s)) ||
    !(await withinLimit(db, 'consent:' + actor.userId, 20))
  )
    return null;
  const offline =
    data.get('offline_access') === 'on' &&
    request.requested.includes('offline_access') &&
    row.scope.split(' ').includes('offline_access');
  return sign(config, row, 'upgrade', {
    revision: offer.revision,
    challenge: request.challenge,
    offline,
  });
}

export async function revokeGrant(db: mongo.Db, actorId: string, id: string) {
  if (!z.uuid().safeParse(id).success) return 'failed' as const;
  const changed = await grants(db).updateOne(
    { _id: id, actorId, revokedAt: null },
    { $set: { revokedAt: new Date() } }
  );
  if (changed.modifiedCount)
    logger.info('MCP authorization revoked', { grantId: id, source: 'settings' });
  return changed.modifiedCount ? ('revoked' as const) : ('inactive' as const);
}
export async function revokeToken(
  db: mongo.Db,
  config: OAuthConfig,
  clientId: string,
  token: string,
  trace?: OAuthDiagnostic
) {
  const payload =
    (await verify(config, token, 'access', trace)) ??
    (await verify(config, token, 'refresh', trace));
  if (!payload || payload.clientId !== clientId) {
    if (trace) trace.reason ??= payload ? 'client_mismatch' : 'invalid_token';
    return;
  }
  identify(trace, payload);
  const row = await activeGrant(db, config, payload.sub, clientId, undefined, trace);
  if (!row) return;
  if (row.family !== payload.family) {
    if (trace) trace.reason = 'family_mismatch';
    return;
  }
  const changed = await revokeFamily(db, row);
  if (trace) trace.familyRevoked = changed;
}

async function revokeFamily(db: mongo.Db, row: Grant) {
  // A delayed revocation or a replay of the previous family must not revoke its successor.
  const result = await grants(db).updateOne(
    {
      _id: row._id,
      actorId: row.actorId,
      revokedAt: null,
      family: row.family ?? { $exists: false },
    },
    { $set: { revokedAt: new Date() } }
  );
  return result.modifiedCount === 1;
}
export async function exchange(
  db: mongo.Db,
  config: OAuthConfig,
  clientId: string,
  form: URLSearchParams,
  trace?: OAuthDiagnostic
) {
  const refresh = form.get('grant_type') === 'refresh_token';
  const value = form.get(refresh ? 'refresh_token' : 'code');
  if (!value || form.get('resource') !== config.resource) return rejected(trace, 'invalid_token');
  const payload = refresh
    ? await verify(config, value, 'refresh', trace)
    : ((await verify(config, value, 'code', trace)) ??
      (await verify(config, value, 'upgrade', trace)));
  if (!payload) return rejected(trace, trace?.reason ?? 'invalid_token');
  if (payload.clientId !== clientId) return rejected(trace, 'client_mismatch');
  identify(trace, payload);
  const step = payload.step;
  if (step && trace) trace.operation = 'upgrade';
  const row = await activeGrant(db, config, payload.sub, clientId, undefined, trace);
  if (!row) return null;
  if (row.family !== payload.family) return rejected(trace, 'family_mismatch');
  if (
    step &&
    (!row.upgrade ||
      row.permissionRevision !== step.revision ||
      row.upgrade.until.getTime() <= Date.now() ||
      !scopeList.safeParse(row.upgrade.scopes).success)
  )
    return rejected(trace, 'upgrade_unavailable');
  const offline = step ? step.offline : row.scope.split(' ').includes('offline_access');
  if (refresh) {
    if (!offline) return rejected(trace, 'offline_not_granted');
    if (form.has('scope') && form.get('scope') !== row.scope)
      return rejected(trace, 'scope_mismatch');
  } else {
    const verifier = form.get('code_verifier') ?? '';
    if (
      !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier) ||
      hash(verifier) !== (step?.challenge ?? row.challenge) ||
      form.get('redirect_uri') !== row.redirectUri
    )
      return rejected(trace, 'code_binding_mismatch');
  }
  const expiresAt = step
    ? new Date(
        Math.min(row.expiresAt.getTime(), Date.now() + (offline ? grantMs : accessSeconds * 1000))
      )
    : refresh
      ? row.expiresAt
      : new Date(Date.now() + (offline ? grantMs : accessSeconds * 1000));
  // One compare-and-swap consumes the code or rotates the refresh token even under concurrent requests.
  trace?.refreshPhase('rotate');
  const next = await grants(db).findOneAndUpdate(
    {
      _id: row._id,
      ...(step
        ? { permissionRevision: step.revision, 'upgrade.until': { $gt: new Date() } }
        : { generation: payload.generation }),
      family: row.family ?? { $exists: false },
      revokedAt: null,
      expiresAt: { $gt: new Date() },
    },
    {
      $inc: { generation: 1 },
      $set: {
        expiresAt,
        ...(step && row.upgrade
          ? {
              scope: [
                'trips:read',
                ...row.upgrade.scopes,
                ...(offline ? ['offline_access'] : []),
              ].join(' '),
              family: randomUUID(),
              challenge: step.challenge,
              trips: [],
              allTripScopes: row.upgrade.scopes,
              permissionRevision: step.revision + 1,
              upgrade: null,
              promptRevision: null,
            }
          : {}),
      },
    },
    {
      returnDocument: 'after',
      projection: { _id: 1, clientId: 1, generation: 1, family: 1, expiresAt: 1, scope: 1 },
    }
  );
  if (!next) {
    // Reuse of an authenticated credential invalidates its whole token family.
    if (step) return rejected(trace, 'upgrade_unavailable');
    // Distinguish already-stale tokens from requests that lost the atomic update.
    if (trace)
      trace.reason =
        payload.generation !== row.generation ? 'stale_generation' : 'rotation_conflict';
    trace?.refreshPhase('revoke');
    const changed = await revokeFamily(db, row);
    if (trace) trace.familyRevoked = changed;
    return null;
  }
  if (trace) trace.issuedGeneration = next.generation;
  trace?.refreshPhase('sign');
  const [accessToken, refreshToken] = await Promise.all([
    sign(config, next, 'access'),
    offline ? sign(config, next, 'refresh') : undefined,
  ]);
  return {
    access_token: accessToken,
    token_type: 'Bearer',
    scope: next.scope,
    expires_in: Math.min(
      accessSeconds,
      Math.floor(expiresAt.getTime() / 1000) - Math.floor(Date.now() / 1000)
    ),
    ...(refreshToken ? { refresh_token: refreshToken } : {}),
  };
}

export async function resolveAccess(
  db: mongo.Db,
  config: OAuthConfig,
  token: string,
  trace?: OAuthDiagnostic
) {
  const payload = await verify(config, token, 'access', trace);
  if (!payload) return rejected(trace, trace?.reason ?? 'invalid_token');
  identify(trace, payload);
  const row = await activeGrant(db, config, payload.sub, payload.clientId, undefined, trace);
  if (!row) return null;
  if (row.family !== payload.family) return rejected(trace, 'family_mismatch');
  if (!row.generation || row.generation !== payload.generation)
    return rejected(trace, 'generation_mismatch');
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
  if (!touched.matchedCount) return rejected(trace, 'grant_changed');
  const prompt =
    row.upgrade &&
    row.promptRevision &&
    row.promptRevision === row.permissionRevision &&
    row.upgrade.until.getTime() > Date.now() &&
    scopeList.safeParse(row.upgrade.scopes).success
      ? {
          takeScopeChallenge: async () => {
            const claimed = await grants(db).updateOne(
              {
                _id: row._id,
                generation: row.generation,
                permissionRevision: row.permissionRevision,
                promptRevision: row.promptRevision,
                revokedAt: null,
                expiresAt: { $gt: new Date() },
                'upgrade.until': { $gt: new Date() },
              },
              { $set: { promptRevision: null } }
            );
            if (!claimed.modifiedCount) return null;
            return [
              'trips:read',
              ...row.upgrade!.scopes,
              ...(row.scope.split(' ').includes('offline_access') ? ['offline_access'] : []),
            ].join(' ');
          },
        }
      : {};
  if (row.allTripScopes !== undefined) {
    const trips = allTripAccess(row.allTripScopes, await memberTrips(db, row.actorId));
    return {
      ...prompt,
      actorId: row.actorId,
      trips,
      creationScopes: row.allTripScopes.filter(isCreationScope),
      grantId: row._id,
      clientId: row.clientId,
    };
  }
  const ids = row.trips.filter((t) => t.scopes.some(requiresAdmin)).map((t) => t.tripId);
  if (ids.length) {
    const admins = new Set(
      (await memberTrips(db, row.actorId, ids)).filter((t) => t.isAdmin).map((t) => t.id)
    );
    for (const t of row.trips)
      if (!admins.has(t.tripId)) t.scopes = t.scopes.filter((s) => !requiresAdmin(s));
  }
  return {
    ...prompt,
    actorId: row.actorId,
    trips: row.trips,
    grantId: row._id,
    clientId: row.clientId,
  };
}
export async function connections(db: mongo.Db, actorId: string, authVersion: number) {
  const now = new Date();
  const rows = await grants(db)
    .find(
      {
        actorId,
        authVersion,
        revokedAt: null,
        generation: { $gt: 0 },
        expiresAt: { $gt: now },
      },
      {
        projection: {
          clientName: 1,
          trips: 1,
          scope: 1,
          allTripScopes: 1,
          permissionRevision: 1,
          upgrade: 1,
          lastUsedAt: 1,
          expiresAt: 1,
        },
      }
    )
    .sort({ createdAt: -1 })
    .toArray();
  return rows.map((row) =>
    row.upgrade && row.upgrade.until <= now ? { ...row, upgrade: null } : row
  );
}
