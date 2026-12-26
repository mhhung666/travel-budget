// @vitest-environment node
import bcrypt from 'bcryptjs';
import { createHash, randomUUID } from 'node:crypto';
import { decodeJwt } from 'jose';
import { mongo } from 'mongoose';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as metadata } from '@/app/.well-known/oauth-authorization-server/route';
import { GET as resourceInfo } from '@/app/.well-known/oauth-protected-resource/api/mcp/route';
import { POST as mcp } from '@/app/api/mcp/route';
import { POST as token } from '@/app/oauth/token/route';
import { POST as revoke } from '@/app/oauth/revoke/route';
import * as clientsModule from '@/lib/mcp/oauth/clients';
import { authorizationRequest, callbackUrl, hash, oauthConfig } from '@/lib/mcp/oauth/config';
import {
  approve,
  approveUpgrade,
  connections,
  pendingUpgrade,
  revokeGrant,
  selection,
  resolveAccess,
  draftGrant,
  editPermissions,
} from '@/lib/mcp/oauth/grants';
import { logger } from '@/lib/logger';
import { toolDiagnostic } from '@/lib/mcp/tools';
import { dbConnect } from '@/lib/mongodb';

vi.mock('@/lib/mongodb', () => ({ dbConnect: vi.fn() }));
vi.mock('@/lib/env', () => ({
  getEnv: () => ({ JWT_SECRET: 'mcp-test-signing-secret-never-used-externally' }),
}));

const issuer = 'https://budget.example';
const resource = issuer + '/api/mcp';
const redirect_uri = 'https://muse.ai/api/hatch/oauth/callback';
const client_id = 'muse';
const other_client_id = 'test-client';
const client = {
  id: client_id,
  name: 'Meta Muse',
  redirectUris: [redirect_uri],
  auth: 'public' as const,
};
// Exercise cross-client isolation without registering a second production client.
function registerTestClient() {
  return vi
    .spyOn(clientsModule, 'getRegisteredOAuthClients')
    .mockReturnValue([client, { ...client, id: other_client_id, name: 'Test client' }]);
}
const verifier = 'v'.repeat(50);
const params = {
  response_type: 'code',
  client_id,
  redirect_uri,
  resource,
  state: 'unique+state',
  code_challenge: hash(verifier),
  code_challenge_method: 'S256',
  scope: 'trips:read itinerary:read budget:read offline_access',
};
const password = 'Test only 123';
const day = 86_400_000;
const passwordHash = bcrypt.hashSync(password, 4);
const actor = { userId: new mongo.ObjectId().toHexString() };
const trip = new mongo.ObjectId();
const tripId = trip.toHexString();
const grantId = randomUUID();
let role: string;
let additional: mongo.ObjectId[];
let joined: boolean;
let authVersion: number;
let count: number;
let db: mongo.Db;
let row: Record<string, unknown> | undefined;

function matches(row: Record<string, unknown>, filter: Record<string, unknown>) {
  return Object.entries(filter).every(([key, value]) =>
    key === 'expiresAt'
      ? (row.expiresAt as Date) > (value as { $gt: Date }).$gt
      : key === 'upgrade.until'
        ? !!(row.upgrade as { until: Date } | null)?.until &&
          (row.upgrade as { until: Date }).until > (value as { $gt: Date }).$gt
        : key === 'generation' && typeof value === 'object'
          ? Number(row.generation) > (value as { $gt: number }).$gt
          : (key === 'permissionRevision' || key === 'family') && typeof value === 'object'
            ? !(key in row)
            : row[key] === value
  );
}
beforeEach(() => {
  vi.stubEnv('APP_URL', issuer);
  role = 'member';
  additional = [];
  joined = true;
  authVersion = 0;
  count = 1;
  row = undefined;
  const grants: Record<string, unknown>[] = [];
  const select = (filter: Record<string, unknown>) => grants.find((item) => matches(item, filter));
  const collections = {
    expenses: { findOne: () => null },
    payments: { findOne: () => null },
    mcpoauthlimits: { findOneAndUpdate: () => ({ count }) },
    users: { findOne: () => ({ authVersion, password: passwordHash }) },
    trips: {
      find: (query: { _id?: { $in: mongo.ObjectId[] } }) => ({
        sort: () => ({
          toArray: () =>
            [
              ...(joined
                ? [
                    {
                      _id: trip,
                      name: 'Ski',
                      members: [{ role, user: new mongo.ObjectId(actor.userId) }],
                    },
                  ]
                : []),
              ...additional.map((_id) => ({ _id, name: 'New', members: [{ role: 'member' }] })),
            ].filter((t) => !query._id || query._id.$in.some((id) => t._id.equals(id))),
        }),
      }),
    },
    mcpoauthgrants: {
      find: (filter: Record<string, unknown>) => {
        const rows = grants.filter((item) => matches(item, filter)).map((item) => ({ ...item }));
        return {
          limit: (n: number) => ({ toArray: () => rows.slice(0, n) }),
          sort: () => ({ toArray: () => [...rows].reverse() }),
        };
      },
      insertOne: (item: Record<string, unknown>) => {
        row = { ...item };
        grants.push(row);
      },
      findOne: (filter: Record<string, unknown>) => {
        const found = select(filter);
        return found ? { ...found } : null;
      },
      findOneAndUpdate: (
        filter: Record<string, unknown>,
        update: { $set: object; $inc: { generation: number } }
      ) => {
        const found = select(filter);
        if (!found) return null;
        Object.assign(found, update.$set, {
          generation: Number(found.generation) + update.$inc.generation,
        });
        return { ...found };
      },
      updateOne: (filter: Record<string, unknown>, update: { $set: object }) => {
        const found = select(filter);
        const hit = Number(!!found);
        if (found) Object.assign(found, update.$set);
        return { matchedCount: hit, modifiedCount: hit };
      },
    },
  };
  db = { collection: (key: keyof typeof collections) => collections[key] } as unknown as mongo.Db;
  vi.mocked(dbConnect).mockResolvedValue({ connection: { db } } as unknown as Awaited<
    ReturnType<typeof dbConnect>
  >);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

async function consent(scope = params.scope, id = grantId) {
  const config = oauthConfig()!;
  const request = authorizationRequest(config, { ...params, scope })!;
  const code = await approve(
    db,
    config,
    request,
    actor,
    [{ tripId, scopes: ['itinerary:read'] }],
    id
  );
  expect(code).toBeTruthy();
  return code!;
}
function form(fields: Record<string, string>, auth?: string) {
  return new Request(issuer + '/oauth/token', {
    method: 'POST',
    body: new URLSearchParams({ client_id, resource, ...fields }),
    headers: auth ? { authorization: auth } : {},
  });
}
function redeem(code: string, overrides: Record<string, string> = {}, auth?: string) {
  return token(
    form(
      {
        grant_type: 'authorization_code',
        code,
        code_verifier: verifier,
        redirect_uri,
        ...overrides,
      },
      auth
    )
  );
}
const refresh = (refresh_token: string) =>
  token(form({ grant_type: 'refresh_token', refresh_token }));
function tools(bearer?: string, origin?: string, params?: object) {
  return mcp(
    new Request(resource, {
      method: 'POST',
      headers: {
        accept: 'application/json, text/event-stream',
        'content-type': 'application/json',
        cookie: 'session=web',
        ...(bearer ? { authorization: 'Bearer ' + bearer } : {}),
        ...(origin ? { origin } : {}),
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: params ? 'tools/call' : 'tools/list',
        params,
      }),
    })
  );
}
function permissions(scopes: string[]) {
  const data = new FormData();
  data.set('allTrips', 'on');
  data.set('permissions', JSON.stringify(scopes));
  return data;
}
it('binds direct expenses to current memberships without enabling expense history', async () => {
  const config = oauthConfig()!;
  const request = authorizationRequest(config, {
    ...params,
    scope: 'trips:read members:read expenses:read expenses:draft expenses:write',
  })!;
  const scopes = ['members:read', 'expenses:draft', 'expenses:write'];
  const data = permissions(['members:read', 'expenses:write']);
  const key = 'ack:expenses:write';
  data.set(key, 'on');
  expect(selection(data, request)).toBeNull();
  data.set('permissions', JSON.stringify(scopes));
  data.set(key, 'off');
  expect(selection(data, request)).toBeNull();
  data.set(key, 'on');
  data.append(key, 'on');
  expect(selection(data, request)).toBeNull();
  data.set(key, 'on');
  const chosen = selection(data, request)!;
  expect(chosen).toEqual({ allTripScopes: scopes });
  const code = await approve(db, config, request, actor, chosen, grantId);
  const pair = await (await redeem(code!)).json();
  const listed = await (await tools(pair.access_token)).json();
  expect(listed.result.tools.map((t: { name: string }) => t.name)).toEqual([
    'list_trips',
    'list_members',
    'propose_expense',
    'create_expense',
    'propose_expenses',
    'create_expenses',
    'get_draft_status',
  ]);
  const ref = { grantId, tripId, actorId: actor.userId, clientId: client_id, direct: true };
  expect(await draftGrant(db, config, 'expenses', ref)).toBeTruthy();
  expect(
    await draftGrant(db, config, 'expenses', { ...ref, tripId: new mongo.ObjectId().toHexString() })
  ).toBeNull();
});
describe('all-trip assistant permissions', () => {
  it('keeps edits and deletion separate for regular members, including on permission downgrade', async () => {
    const config = oauthConfig()!;
    const scopes = [
      'members:read',
      'expenses:read',
      'expenses:draft',
      'expenses:edit',
      'expenses:delete',
      'expenses:write',
    ];
    const request = authorizationRequest(config, {
      ...params,
      scope: ['trips:read', ...scopes].join(' '),
    })!;
    for (const missing of ['expenses:read', 'expenses:draft', 'expenses:edit']) {
      expect(
        authorizationRequest(config, {
          ...params,
          scope: ['trips:read', ...scopes.filter((s) => s !== missing)].join(' '),
        })
      ).toBeNull();
    }
    const data = permissions(scopes);
    for (const scope of ['expenses:write', 'expenses:edit', 'expenses:delete']) {
      expect(selection(data, request)).toBeNull();
      data.set('ack:' + scope, 'on');
    }
    role = 'member';
    const code = await approve(db, config, request, actor, selection(data, request)!, grantId);
    const pair = await (await redeem(code!)).json();
    const active = () => resolveAccess(db, config, pair.access_token);
    expect(await active()).toMatchObject({ trips: [{ tripId, scopes }] });
    const ref = { actorId: actor.userId, grantId, clientId: client_id, tripId, direct: true };
    expect(
      await draftGrant(db, config, 'expenses', ref, undefined, 'expenses:delete')
    ).toBeTruthy();
    const reduced = permissions(scopes.filter((s) => s !== 'expenses:delete'));
    reduced.set('ack:expenses:write', 'on');
    reduced.set('ack:expenses:edit', 'on');
    await editPermissions(db, config, actor, grantId, 0, reduced);
    expect(await draftGrant(db, config, 'expenses', ref, undefined, 'expenses:delete')).toBeNull();
    expect(await draftGrant(db, config, 'expenses', ref, undefined, 'expenses:edit')).toBeTruthy();
  });
  it('requires each extra itinerary permission and drops both when the admin role ends', async () => {
    const config = oauthConfig()!;
    const scopes = [
      'itinerary:read',
      'itinerary:draft',
      'itinerary:edit',
      'itinerary:delete',
      'itinerary:write',
    ];
    const request = authorizationRequest(config, {
      ...params,
      scope: ['trips:read', ...scopes].join(' '),
    })!;
    expect(
      authorizationRequest(config, {
        ...params,
        scope: 'trips:read itinerary:read itinerary:draft itinerary:delete',
      })
    ).toBeNull();
    const data = permissions(scopes);
    for (const scope of ['itinerary:write', 'itinerary:edit', 'itinerary:delete']) {
      expect(selection(data, request)).toBeNull();
      data.set('ack:' + scope, 'on');
    }
    role = 'admin';
    const code = await approve(db, config, request, actor, selection(data, request)!, grantId);
    const pair = await (await redeem(code!)).json();
    const access = () => resolveAccess(db, config, pair.access_token);
    expect(await access()).toMatchObject({ trips: [{ tripId, scopes }] });
    role = 'member';
    expect(await access()).toMatchObject({ trips: [{ tripId, scopes: ['itinerary:read'] }] });
    expect(
      await draftGrant(
        db,
        config,
        'itinerary',
        { actorId: actor.userId, grantId, clientId: client_id, tripId, direct: true },
        undefined,
        'itinerary:delete'
      )
    ).toBeNull();
  });
  it('validates explicit global consent and rejects mixed, forged, invalid or duplicated scopes', () => {
    const request = authorizationRequest(oauthConfig()!, params)!;
    expect(selection(permissions([]), request)).toEqual({ allTripScopes: [] });
    for (const scopes of [
      ['budget:draft'],
      ['budget:read', 'budget:read'],
      ['budget:write'],
      ['members:read'],
      ['offline_access'],
    ]) {
      expect(selection(permissions(scopes), request)).toBeNull();
    }
    const data = permissions(['budget:read']);
    data.delete('allTrips');
    expect(selection(data, request)).toBeNull();
    data.set('allTrips', 'on');
    data.set('trip', tripId);
    expect(selection(data, request)).toBeNull();
    data.delete('trip');
    data.append('permissions', '[]');
    expect(selection(data, request)).toBeNull();
  });
  it('requires explicit write acknowledgement and removes direct tools on downgrade without rotating the token', async () => {
    const config = oauthConfig()!;
    const scopes = ['budget:read', 'budget:draft', 'budget:write'];
    const request = authorizationRequest(config, {
      ...params,
      scope: ['trips:read', ...scopes].join(' '),
    })!;
    const data = permissions(scopes);
    expect(selection(data, request)).toBeNull();
    data.set('ack:budget:write', 'on');
    const selected = selection(data, request)!;
    expect(selected).toEqual({ allTripScopes: scopes });
    const code = await approve(db, config, request, actor, selected, grantId);
    const pair = await (await redeem(code!)).json();
    const names = async () =>
      (await (await tools(pair.access_token)).json()).result.tools.map(
        (t: { name: string }) => t.name
      );
    expect(await names()).toContain('set_my_budget');
    expect(
      await editPermissions(db, config, actor, grantId, 0, permissions(scopes.slice(0, 2)))
    ).toBe(true);
    expect(await names()).not.toContain('set_my_budget');
    expect(await names()).toContain('propose_my_budget');
    expect(await editPermissions(db, config, actor, grantId, 1, permissions(scopes))).toBe(false);
    expect(await editPermissions(db, config, actor, grantId, 1, data)).toBe('password');
    data.set('password', password);
    expect(await editPermissions(db, config, actor, grantId, 1, data)).toBe(true);
    expect(await names()).toContain('set_my_budget');
  });
  it('resolves new trips, exits and live per-trip admin changes on one token, even with more than 20 trips', async () => {
    const config = oauthConfig()!;
    const request = authorizationRequest(config, {
      ...params,
      scope: 'trips:read itinerary:read itinerary:draft itinerary:write offline_access',
    })!;
    joined = false;
    const form = permissions(['itinerary:read', 'itinerary:draft', 'itinerary:write']);
    form.set('ack:itinerary:write', 'on');
    const chosen = selection(form, request)!;
    const code = await approve(db, config, request, actor, chosen, grantId);
    const pair = await (await redeem(code!)).json();
    const read = () => resolveAccess(db, config, pair.access_token);
    expect(await read()).toMatchObject({ trips: [] });
    expect(row?.trips).toEqual([]);
    joined = true;
    role = 'admin';
    additional = Array.from({ length: 23 }, () => new mongo.ObjectId());
    const access = await read();
    if (!access || access === 'limited') throw Error('no grant');
    expect(access.trips).toHaveLength(24);
    expect(access.trips[0].scopes).toEqual([
      'itinerary:read',
      'itinerary:draft',
      'itinerary:write',
    ]);
    expect(access.trips[1].scopes).toEqual(['itinerary:read']);
    const ref = { grantId, tripId, actorId: actor.userId, clientId: client_id };
    expect(await draftGrant(db, config, 'itinerary', ref)).toBeTruthy();
    expect(await draftGrant(db, config, 'itinerary', { ...ref, direct: true })).toBeTruthy();
    role = 'member';
    expect(await draftGrant(db, config, 'itinerary', { ...ref, direct: true })).toBeNull();
    expect(await draftGrant(db, config, 'itinerary', ref)).toBeNull();
    const listed = await (await tools(pair.access_token)).json();
    expect(listed.result.tools.map((t: { name: string }) => t.name)).toEqual([
      'list_trips',
      'get_itinerary',
    ]);
    joined = false;
    additional = [];
    expect(await read()).toMatchObject({ trips: [] });
  });
  it('keeps a legacy grant isolated until consent and only slides expiry on refresh', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const config = oauthConfig()!;
    const pair = await (await redeem(await consent())).json();
    delete row!.permissionRevision;
    const expiresAt = row!.expiresAt as Date;
    vi.setSystemTime(Date.now() + 60_000);
    additional = [new mongo.ObjectId()];
    const read = () => resolveAccess(db, config, pair.access_token);
    expect(await read()).toMatchObject({ trips: [{ tripId, scopes: ['itinerary:read'] }] });
    joined = false;
    expect(await read()).toMatchObject({ trips: [] });
    joined = true;
    expect(await read()).toMatchObject({ trips: [{ tripId, scopes: ['itinerary:read'] }] });
    const edit = (revision: number, scopes: string[]) => {
      const data = permissions(scopes);
      data.set('password', password);
      return editPermissions(db, config, actor, grantId, revision, data);
    };
    expect(await edit(0, ['budget:read'])).toBe(false);
    expect(await editPermissions(db, config, { userId: 'peer' }, grantId, 0, permissions([]))).toBe(
      false
    );
    const unsigned = permissions(['itinerary:read']);
    unsigned.delete('allTrips');
    expect(await editPermissions(db, config, actor, grantId, 0, unsigned)).toBe(false);
    expect(await edit(0, ['itinerary:read'])).toBe(true);
    expect(row).toMatchObject({ trips: [], generation: 1, permissionRevision: 1, expiresAt });
    expect(await read()).toMatchObject({
      trips: [{ tripId }, { tripId: additional[0].toHexString() }],
    });
    expect(await edit(0, [])).toBe(false);
    expect(await edit(1, [])).toBe(true);
    expect(await read()).toMatchObject({ trips: [{ scopes: [] }, { scopes: [] }] });
    expect(await edit(2, ['itinerary:read'])).toBe(true);
    const renewed = await (await refresh(pair.refresh_token)).json();
    expect(await resolveAccess(db, config, renewed.access_token)).toMatchObject({
      trips: [{ scopes: ['itinerary:read'] }, { scopes: ['itinerary:read'] }],
    });
    expect(row!.expiresAt).toEqual(new Date(expiresAt.getTime() + 60_000));
    expect(await revokeGrant(db, actor.userId, 'invalid')).toBe('failed');
    expect(await revokeGrant(db, actor.userId, grantId)).toBe('revoked');
    expect(await revokeGrant(db, actor.userId, grantId)).toBe('inactive');
    expect(await edit(3, [])).toBe(false);
  });
  it('blocks pending reviews and tools immediately after a downgrade, rejects concurrent edits and invalidates after a password change', async () => {
    const config = oauthConfig()!;
    const req = authorizationRequest(config, {
      ...params,
      scope: 'trips:read budget:read budget:draft',
    })!;
    const code = await approve(
      db,
      config,
      req,
      actor,
      { allTripScopes: ['budget:read', 'budget:draft'] },
      grantId
    );
    const pair = await (await redeem(code!)).json();
    const ref = { grantId, tripId, actorId: actor.userId, clientId: client_id };
    expect(await draftGrant(db, config, 'budget', ref)).toBeTruthy();
    const edit = () => editPermissions(db, config, actor, grantId, 0, permissions(['budget:read']));
    expect((await Promise.all([edit(), edit()])).filter(Boolean)).toHaveLength(1);
    expect(await draftGrant(db, config, 'budget', ref)).toBeNull();
    const listed = await (await tools(pair.access_token)).json();
    expect(listed.result.tools.map((t: { name: string }) => t.name)).toEqual([
      'list_trips',
      'get_my_budget',
    ]);
    authVersion++;
    expect(await editPermissions(db, config, actor, grantId, 1, permissions([]))).toBe(false);
    expect((await tools(pair.access_token)).status).toBe(401);
  });
});
describe('Web permission upgrades', () => {
  async function setup() {
    const config = oauthConfig()!;
    role = 'admin';
    const start = authorizationRequest(config, {
      ...params,
      scope: 'trips:read itinerary:read itinerary:draft budget:read offline_access',
    })!;
    const first = await approve(
      db,
      config,
      start,
      actor,
      { allTripScopes: ['itinerary:read', 'itinerary:draft', 'budget:read'] },
      grantId
    );
    const pair = await (await redeem(first!)).json();
    const scopes = ['itinerary:read', 'itinerary:draft', 'itinerary:write'];
    const data = permissions(scopes);
    data.set('ack:itinerary:write', 'on');
    data.set('reauthorize', 'on');
    const edit = () => editPermissions(db, config, actor, grantId, 0, data);
    const request = authorizationRequest(config, {
      ...params,
      scope: ['trips:read', ...scopes, 'offline_access'].join(' '),
      code_challenge: hash('n'.repeat(50)),
    })!;
    return { config, request, pair, edit, data, scopes };
  }
  it('requires password and acknowledgement, then changes the existing connection only on fresh PKCE exchange', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { config, request, pair, edit, data, scopes } = await setup();
    expect(await edit()).toBe('password');
    data.set('password', 'incorrect');
    expect(await edit()).toBe('password');
    data.set('password', password);
    count = 6;
    expect(await edit()).toBe('limited');
    count = 1;
    data.delete('ack:itinerary:write');
    expect(await edit()).toBe(false);
    data.set('ack:itinerary:write', 'on');
    expect(await edit()).toBe('reauthorize');
    expect(await edit()).toBe(false);
    expect(row).toMatchObject({
      generation: 1,
      allTripScopes: ['itinerary:read', 'itinerary:draft'],
      permissionRevision: 1,
    });
    expect(JSON.stringify(row)).not.toContain(password);
    const discovery = await tools(pair.access_token);
    expect(discovery.status).toBe(200);
    expect(discovery.headers.has('www-authenticate')).toBe(false);
    const names = async (t: string) =>
      (await (await tools(t)).json()).result.tools.map((v: { name: string }) => v.name);
    expect(await names(pair.access_token)).toEqual([
      'list_trips',
      'get_itinerary',
      'propose_itinerary',
      'propose_itinerary_batch',
      'get_draft_status',
    ]);
    const offer = await pendingUpgrade(db, config, actor, request);
    expect(offer).toMatchObject({ id: grantId, scopes, revision: 1 });
    expect(await pendingUpgrade(db, config, { userId: 'other' }, request)).toBeNull();
    const approveStep = () => approveUpgrade(db, config, actor, request, offer!, data);
    expect(
      await approveUpgrade(
        db,
        config,
        actor,
        { ...request, requested: ['trips:read'] },
        offer!,
        data
      )
    ).toBeNull();
    expect(
      await approveUpgrade(
        db,
        config,
        actor,
        { ...request, clientId: other_client_id },
        offer!,
        data
      )
    ).toBeNull();
    expect(
      await approveUpgrade(db, config, actor, { ...request, redirectUri: issuer }, offer!, data)
    ).toBeNull();
    data.delete('ack:itinerary:write');
    expect(await approveStep()).toBeNull();
    data.set('ack:itinerary:write', 'on');
    data.set('offline_access', 'on');
    const code = await approveStep();
    expect(code).toBeTruthy();
    expect((await redeem(code!)).status).toBe(400);
    expect(await names(pair.access_token)).not.toContain('update_itinerary');
    vi.setSystemTime(Date.now() + 30_000);
    const old = await (await refresh(pair.refresh_token)).json();
    expect(row!.expiresAt).toEqual(new Date(Date.now() + 90 * day));
    vi.setSystemTime(Date.now() + 30_000);
    expect(old.scope).not.toContain('itinerary:write');
    expect(row?.upgradedAt).toBeNull();
    const exchange = () => redeem(code!, { code_verifier: 'n'.repeat(50) });
    const upgraded = await (await exchange()).json();
    expect(upgraded.scope).toBe(request.requested.join(' '));
    expect(row).toMatchObject({
      _id: grantId,
      permissionRevision: 2,
      upgrade: null,
      upgradedAt: expect.any(Date),
      expiresAt: new Date(Date.now() + 90 * day),
    });
    expect((await exchange()).status).toBe(400);
    expect((await tools(old.access_token)).status).toBe(401);
    expect((await refresh(old.refresh_token)).status).toBe(400);
    await revoke(form({ token: old.access_token }));
    expect(await names(upgraded.access_token)).toEqual(
      expect.arrayContaining(['update_itinerary', 'append_itinerary_batch'])
    );
    const upgradedAt = row!.upgradedAt;
    const rotated = await (await refresh(upgraded.refresh_token)).json();
    expect(await names(rotated.access_token)).toContain('update_itinerary');
    expect(await approveStep()).toBeNull();
    expect((await connections(db, actor.userId, 0))[0].upgradedAt).toEqual(upgradedAt);

    // Removing and restoring a previously granted scope does not require another card.
    const change = (revision: number, form: FormData) =>
      editPermissions(db, config, actor, grantId, revision, form);
    expect(await change(2, permissions(['itinerary:read']))).toBe(true);
    expect(row?.upgradedAt).toBeNull();
    expect(await names(rotated.access_token)).not.toContain('update_itinerary');
    const restore = permissions(scopes);
    restore.set('ack:itinerary:write', 'on');
    expect(await change(3, restore)).toBe('password');
    restore.set('password', password);
    expect(await change(3, restore)).toBe(true);
    expect(await names(rotated.access_token)).toContain('update_itinerary');
    expect(row).toMatchObject({ upgrade: null, upgradedAt: null });
  });
  it('cancels an upgrade without restoring removed permissions or rotating the token', async () => {
    const { config, request, pair, edit, data } = await setup();
    data.set('password', password);
    expect(await edit()).toBe('reauthorize');
    const offer = await pendingUpgrade(db, config, actor, request);
    expect(offer).not.toBeNull();
    const code = await approveUpgrade(db, config, actor, request, offer!, data);
    expect(code).toBeTruthy();
    const cancel = new FormData();
    cancel.set('cancelUpgrade', 'on');
    const submit = (revision: number) =>
      editPermissions(db, config, actor, grantId, revision, cancel);
    expect(await submit(0)).toBe(false);
    expect(await submit(1)).toBe('canceled');
    expect(await submit(1)).toBe(false);
    expect(await submit(2)).toBe(false);
    expect(await pendingUpgrade(db, config, actor, request)).toBeNull();
    expect(await approveUpgrade(db, config, actor, request, offer!, data)).toBeNull();
    expect((await redeem(code!, { code_verifier: 'n'.repeat(50) })).status).toBe(400);
    expect((await tools(pair.access_token)).status).toBe(200);
    expect(await resolveAccess(db, config, pair.access_token)).toMatchObject({
      trips: [{ tripId, scopes: ['itinerary:read', 'itinerary:draft'] }],
    });
    expect(row).toMatchObject({
      generation: 1,
      permissionRevision: 2,
      upgrade: null,
      upgradedAt: null,
    });
  });

  it('lets an unanswered upgrade expire without challenging discovery or expanding access', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { config, request, pair, edit, data } = await setup();
    data.set('password', password);
    expect(await edit()).toBe('reauthorize');
    const offer = await pendingUpgrade(db, config, actor, request);
    expect(offer).not.toBeNull();
    vi.setSystemTime(Date.now() + 10 * 60 * 1000 + 1000);
    expect(await pendingUpgrade(db, config, actor, request)).toBeNull();
    expect(await approveUpgrade(db, config, actor, request, offer!, data)).toBeNull();
    expect((await tools(pair.access_token)).status).toBe(200);
    const renewed = await (await refresh(pair.refresh_token)).json();
    expect(renewed.scope).not.toContain('itinerary:write');
    expect(await resolveAccess(db, config, renewed.access_token)).toMatchObject({
      trips: [{ tripId, scopes: ['itinerary:read', 'itinerary:draft'] }],
    });
  });

  it.each(['expired', 'replaced', 'revoked', 'password'] as const)(
    'invalidates an outstanding upgrade code when %s',
    async (reason) => {
      const { config, request, edit, data, pair } = await setup();
      data.set('password', password);
      await edit();
      const offer = await pendingUpgrade(db, config, actor, request);
      const code = await approveUpgrade(db, config, actor, request, offer!, data);
      expect(code).toBeTruthy();
      if (reason === 'expired') (row!.upgrade as { until: Date }).until = new Date(0);
      if (reason === 'replaced')
        expect(await editPermissions(db, config, actor, grantId, 1, permissions([]))).toBe(true);
      if (reason === 'revoked') await revokeGrant(db, actor.userId, grantId);
      if (reason === 'password') authVersion++;
      expect((await redeem(code!, { code_verifier: 'n'.repeat(50) })).status).toBe(400);
      if (reason === 'expired' || reason === 'replaced')
        expect((await tools(pair.access_token)).status).toBe(200);
    }
  );
});
describe('MCP OAuth', () => {
  it('discovers the canonical resource and fails closed on invalid configuration', async () => {
    const challenge = await tools();
    expect(challenge.status).toBe(401);
    expect(challenge.headers.get('www-authenticate')).toContain(
      issuer + '/.well-known/oauth-protected-resource/api/mcp'
    );
    expect(await resourceInfo().json()).toMatchObject({
      resource,
      authorization_servers: [issuer],
    });
    expect(await metadata().json()).toMatchObject({
      issuer,
      code_challenge_methods_supported: ['S256'],
      revocation_endpoint: issuer + '/oauth/revoke',
    });
    expect((await tools('mobile.jwt.signature')).status).toBe(401);
    expect((await tools('local', 'https://other.example')).status).toBe(403);
    const duplicateSpy = vi
      .spyOn(clientsModule, 'getRegisteredOAuthClients')
      .mockReturnValue([client, client]);
    expect((await tools()).status).toBe(503);
    expect(metadata().status).toBe(404);
    duplicateSpy.mockRestore();
    vi.stubEnv('APP_URL', '');
    expect((await redeem('anything')).status).toBe(404);
  });
  it('checks the entire authorization request before allowing any redirect', () => {
    const config = oauthConfig()!;
    for (const override of [
      { redirect_uri: redirect_uri + 'x' },
      { resource: issuer },
      { client_id: 'unknown' },
      { state: '' },
      { state: ['a', 'b'] },
      { code_challenge_method: 'plain' },
      { code_challenge: 'x' },
      { scope: 'trips:read budget:write' },
      { response_type: 'token' },
    ]) {
      expect(authorizationRequest(config, { ...params, ...override })).toBeNull();
    }
    const request = authorizationRequest(config, params)!;
    const denial = new URL(
      callbackUrl({ ...request, redirectUri: redirect_uri + '?app=demo' }, issuer)
    );
    expect(Object.fromEntries(denial.searchParams)).toEqual({
      app: 'demo',
      iss: issuer,
      error: 'access_denied',
      state: params.state,
    });
    expect(new URL(callbackUrl(request, issuer, 'abc')).searchParams.get('code')).toBe('abc');
  });
  it('rejects stale per-trip forms and still validates membership for legacy grants', async () => {
    const config = oauthConfig()!;
    const request = authorizationRequest(config, {
      ...params,
      scope: 'trips:read itinerary:read',
    })!;
    const data = new FormData();
    expect(selection(data, request)).toBeNull();
    data.append('trip', tripId);
    data.append('budget:read:' + tripId, 'on');
    expect(selection(data, request)).toBeNull();
    data.append('itinerary:read:' + tripId, 'on');
    expect(selection(data, request)).toBeNull();
    expect(selection(permissions(['itinerary:read']), request)).toEqual({
      allTripScopes: ['itinerary:read'],
    });
    data.append('trip', tripId);
    expect(selection(data, request)).toBeNull();
    data.set('trip', 'invalid');
    expect(selection(data, request)).toBeNull();
    expect(
      await approve(
        db,
        config,
        request,
        actor,
        [{ tripId: new mongo.ObjectId().toHexString(), scopes: [] }],
        grantId
      )
    ).toBeNull();
    expect(
      await approve(db, config, request, actor, [{ tripId, scopes: ['budget:read'] }], grantId)
    ).toBeNull();
    expect(row).toBeUndefined();
  });
  it('binds code to client, verifier, redirect and resource and advertises only authorized tools', async () => {
    registerTestClient();
    vi.useFakeTimers();
    const code = await consent();
    const invalid: Record<string, string>[] = [
      { client_id: other_client_id },
      { redirect_uri: issuer },
      { resource: issuer },
      { code_verifier: 'x'.repeat(50) },
    ];
    for (const override of invalid) expect((await redeem(code, override)).status).toBe(400);
    const res = await redeem(code);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const pair = await res.json();
    expect(pair).toMatchObject({
      scope: 'trips:read itinerary:read offline_access',
      token_type: 'Bearer',
      expires_in: 900,
    });
    expect((await tools(code)).status).toBe(401);
    expect((await tools(pair.refresh_token)).status).toBe(401);
    expect(
      (await (await tools(pair.access_token)).json()).result.tools.map(
        (t: { name: string }) => t.name
      )
    ).toEqual(['list_trips', 'get_itinerary']);
    expect(row?.lastUsedAt).toBeInstanceOf(Date);
    for (const value of [code, verifier, pair.access_token, pair.refresh_token])
      expect(JSON.stringify(row)).not.toContain(value);
    expect((await redeem(code)).status).toBe(400);
    expect((await tools(pair.access_token)).status).toBe(401);
  });
  it('consumes a code only once under concurrency and invalidates the resulting session on replay', async () => {
    const code = await consent();
    const attempts = await Promise.all([redeem(code), redeem(code)]);
    expect(attempts.map((r) => r.status).sort()).toEqual([200, 400]);
    const pair = await attempts.find((r) => r.ok)!.json();
    expect((await tools(pair.access_token)).status).toBe(401);
  });
  it('rotates refresh tokens and revokes the family on reuse', async () => {
    const first = await (await redeem(await consent())).json();
    const second = await (await refresh(first.refresh_token)).json();
    expect(second.refresh_token).not.toEqual(first.refresh_token);
    expect((await tools(first.access_token)).status).toBe(401);
    expect((await tools(second.access_token)).status).toBe(200);
    expect((await refresh(first.refresh_token)).status).toBe(400);
    expect((await tools(second.access_token)).status).toBe(401);
    expect((await refresh(second.refresh_token)).status).toBe(400);
  });
  it('permits only the owner to disconnect a grant, immediately blocking reads and renewal', async () => {
    const pair = await (await redeem(await consent())).json();
    await revokeGrant(db, new mongo.ObjectId().toHexString(), grantId);
    expect((await tools(pair.access_token)).status).toBe(200);
    await revokeGrant(db, actor.userId, grantId);
    expect((await tools(pair.access_token)).status).toBe(401);
    expect((await refresh(pair.refresh_token)).status).toBe(400);
  });
  it('accepts client revocation idempotently without revealing token ownership', async () => {
    registerTestClient();
    const pair = await (await redeem(await consent())).json();
    expect(
      (await revoke(form({ client_id: other_client_id, token: pair.refresh_token }))).status
    ).toBe(200);
    expect((await tools(pair.access_token)).status).toBe(200);
    for (const value of [pair.refresh_token, pair.refresh_token, 'unknown'])
      expect((await revoke(form({ token: value }))).status).toBe(200);
    expect((await tools(pair.access_token)).status).toBe(401);
  });
  it('checks current password version and rate limits on every request', async () => {
    const pair = await (await redeem(await consent())).json();
    count = 121;
    expect((await tools(pair.access_token)).status).toBe(429);
    count = 1;
    authVersion++;
    expect((await tools(pair.access_token)).status).toBe(401);
    expect((await refresh(pair.refresh_token)).status).toBe(400);
  });
  it('expires unused codes and never renews short sessions', async () => {
    vi.useFakeTimers();
    const code = await consent();
    vi.advanceTimersByTime(121000);
    expect((await redeem(code)).status).toBe(400);
    const pair = await (
      await redeem(await consent('trips:read itinerary:read', randomUUID()))
    ).json();
    expect(pair.access_token).toBeTruthy();
    expect(pair.refresh_token).toBeUndefined();
    vi.advanceTimersByTime(900000);
    expect((await tools(pair.access_token)).status).toBe(401);
  });
  it('blocks access and renewal of a removed registration while leaving Muse connected', async () => {
    const muse = await (await redeem(await consent())).json();
    const registry = registerTestClient();
    const config = oauthConfig()!;
    const request = authorizationRequest(config, { ...params, client_id: other_client_id })!;
    const code = await approve(
      db,
      config,
      request,
      actor,
      [{ tripId, scopes: ['itinerary:read'] }],
      randomUUID()
    );
    const other = await (await redeem(code!, { client_id: other_client_id })).json();
    expect((await tools(other.access_token)).status).toBe(200);
    registry.mockRestore();
    expect((await tools(other.access_token)).status).toBe(401);
    expect(
      (
        await token(
          form({
            client_id: other_client_id,
            grant_type: 'refresh_token',
            refresh_token: other.refresh_token,
          })
        )
      ).status
    ).toBe(401);
    expect((await tools(muse.access_token)).status).toBe(200);
    expect((await refresh(muse.refresh_token)).status).toBe(200);
  });
  it('slides both the grant and refresh token by 90 days only on successful rotation', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const code = await consent();
    vi.setSystemTime(Date.now() + 60_000);
    const first = await (await redeem(code)).json();
    function checkWindow(pair: typeof first) {
      const until = Date.now() + 90 * day;
      expect(row!.expiresAt).toEqual(new Date(until));
      expect(decodeJwt(pair.refresh_token).exp).toBe(Math.floor(until / 1000));
      expect(decodeJwt(pair.access_token).exp).toBe(Math.floor(Date.now() / 1000) + 900);
      expect(pair.expires_in).toBe(900);
    }
    checkWindow(first);
    const initial = row!.expiresAt;
    vi.setSystemTime(Date.now() + 60_000);
    expect((await tools(first.access_token)).status).toBe(200);
    expect(row!.expiresAt).toEqual(initial);
    vi.setSystemTime(Date.now() + 90 * day - 120_000);
    const denied = await token(
      form({
        grant_type: 'refresh_token',
        refresh_token: first.refresh_token,
        scope: 'trips:read budget:write',
      })
    );
    expect(denied.status).toBe(400);
    expect(row!.expiresAt).toEqual(initial);
    const second = await (await refresh(first.refresh_token)).json();
    checkWindow(second);
    vi.setSystemTime(Date.now() + 89 * day);
    const third = await (await refresh(second.refresh_token)).json();
    checkWindow(third);
    const finalExpiry = row!.expiresAt;
    vi.setSystemTime(Date.now() + 90 * day);
    expect((await refresh(third.refresh_token)).status).toBe(400);
    expect(row!.expiresAt).toEqual(finalExpiry);
    expect(await connections(db, actor.userId, authVersion)).toHaveLength(0);
  });
  it('renews a still-active grant with a legacy deadline without reconnecting', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const pair = await (await redeem(await consent())).json();
    row!.expiresAt = new Date(Date.now() + 30 * day);
    vi.setSystemTime(Date.now() + 30 * day - 60_000);
    const next = await (await refresh(pair.refresh_token)).json();
    expect(next.expires_in).toBe(900);
    expect(next.scope).toBe(pair.scope);
    expect(row).toMatchObject({
      _id: grantId,
      generation: 2,
      expiresAt: new Date(Date.now() + 90 * day),
    });
    vi.setSystemTime(Date.now() + 60_000);
    expect((await tools(next.access_token)).status).toBe(200);
    const removedSpy = vi
      .spyOn(clientsModule, 'getRegisteredOAuthClients')
      .mockReturnValue([{ ...client, id: 'another' }]);
    expect((await tools(next.access_token)).status).toBe(401);
    removedSpy.mockRestore();
    expect((await refresh(next.refresh_token)).status).toBe(200);
  });
  it('rejects ambiguous fields and requires the registered secret for confidential clients', async () => {
    vi.stubEnv('MCP_OAUTH_MUSE_SECRET_HASH', createHash('sha256').update('secret').digest('hex'));
    const confidentialSpy = vi.spyOn(clientsModule, 'getRegisteredOAuthClients').mockReturnValue([
      {
        id: client_id,
        name: 'Meta Muse',
        redirectUris: [redirect_uri],
        auth: 'confidential',
        secretHashEnv: 'MCP_OAUTH_MUSE_SECRET_HASH',
      },
    ]);
    try {
      const code = await consent();
      expect((await redeem(code)).status).toBe(401);
      expect((await redeem(code, { client_secret: 'wrong' })).status).toBe(401);
      const body = new URLSearchParams(`client_id=${client_id}&client_id=${other_client_id}`);
      expect((await token(new Request(issuer, { method: 'POST', body }))).status).toBe(400);
      expect(
        (await redeem(code, {}, 'Basic ' + Buffer.from(`${client_id}:secret`).toString('base64')))
          .status
      ).toBe(200);
    } finally {
      confidentialSpy.mockRestore();
    }
  });
});

it('requires admin approval and drops itinerary and virtual member drafts on demotion', async () => {
  const config = oauthConfig()!;
  const scope = 'trips:read itinerary:read itinerary:draft members:read members:draft';
  expect(
    authorizationRequest(config, { ...params, scope: 'trips:read itinerary:draft' })
  ).toBeNull();
  const input = authorizationRequest(config, { ...params, scope })!;
  expect(
    await approve(
      db,
      config,
      input,
      actor,
      [{ tripId, scopes: ['members:read', 'members:draft'] }],
      grantId
    )
  ).toBeNull();
  const issue = () =>
    approve(
      db,
      config,
      input,
      actor,
      [{ tripId, scopes: ['itinerary:read', 'itinerary:draft', 'members:read', 'members:draft'] }],
      grantId
    );
  expect(await issue()).toBeNull();
  role = 'admin';
  const token = await (await redeem((await issue())!)).json();
  const offered = async () =>
    (await (await tools(token.access_token)).json()).result.tools.map(
      (t: { name: string }) => t.name
    );
  expect(await offered()).toEqual(
    expect.arrayContaining(['propose_itinerary', 'propose_virtual_member', 'propose_rename_member'])
  );
  const ref = { actorId: actor.userId, grantId, clientId: client_id, tripId };
  expect(await draftGrant(db, config, 'itinerary', ref)).toBeTruthy();
  role = 'member';
  expect(await draftGrant(db, config, 'itinerary', ref)).toBeNull();
  expect(await draftGrant(db, config, 'members', ref)).toBeNull();
  expect(await offered()).toEqual(['list_trips', 'get_itinerary', 'list_members']);
  joined = false;
  expect(await offered()).toEqual(['list_trips']);
});

it('separates account creation from admin settings and offers creation before the first trip', async () => {
  const config = oauthConfig()!;
  const scopes = [
    'trip-create:draft',
    'trip-create:write',
    'trip-settings:read',
    'trip-settings:draft',
    'trip-settings:write',
  ];
  const request = authorizationRequest(config, {
    ...params,
    scope: ['trips:read', ...scopes].join(' '),
  })!;
  const individual = new FormData();
  individual.set('trip', tripId);
  individual.set('trip-create:draft:' + tripId, 'on');
  expect(selection(individual, request)).toBeNull();
  joined = false;
  const consent = permissions(scopes);
  for (const feature of ['trip-create', 'trip-settings']) {
    expect(selection(consent, request)).toBeNull();
    consent.set('ack:' + feature + ':write', 'on');
  }
  const code = await approve(db, config, request, actor, selection(consent, request)!, grantId);
  const pair = await (await redeem(code!)).json();
  const names = async () =>
    (await (await tools(pair.access_token)).json()).result.tools.map(
      (t: { name: string }) => t.name
    );
  expect(await names()).toEqual([
    'list_trips',
    'propose_trip_create',
    'create_trip',
    'get_draft_status',
  ]);
  joined = true;
  expect(await names()).not.toContain('get_trip_settings');
  role = 'admin';
  expect(await names()).toContain('update_trip');
  expect(
    await editPermissions(db, config, actor, grantId, 0, permissions(['trip-settings:read']))
  ).toBe(true);
  expect(await names()).toEqual(['list_trips', 'get_trip_settings']);
});

describe('MCP diagnostics', () => {
  it('times a refresh per phase and records the lost-response retry without issuing another pair', async () => {
    vi.useFakeTimers();
    vi.stubEnv('VERCEL_REGION', 'cle1');
    const log = vi.spyOn(logger, 'info').mockImplementation(() => {});
    const first = await (await redeem(await consent())).json();
    const second = await (await refresh(first.refresh_token)).json();
    vi.advanceTimersByTime(32 * 60_000);
    const connection = await dbConnect();
    vi.mocked(dbConnect).mockImplementationOnce(async () => {
      vi.advanceTimersByTime(230);
      return connection;
    });
    const third = await (await refresh(second.refresh_token)).json();
    expect(log).toHaveBeenLastCalledWith(
      'MCP OAuth',
      expect.objectContaining({
        status: 200,
        tokenGeneration: 2,
        issuedGeneration: 3,
        firstTokenRequest: false,
        region: 'cle1',
        durationMs: 230,
        timingsMs: {
          connect: 230,
          rateLimit: 0,
          verify: 0,
          grant: 0,
          user: 0,
          rotate: 0,
          sign: 0,
          response: 0,
        },
      })
    );
    expect((await tools(second.access_token)).status).toBe(401);
    vi.advanceTimersByTime(38_000);
    expect((await refresh(second.refresh_token)).status).toBe(400);
    expect(log).toHaveBeenLastCalledWith(
      'MCP OAuth',
      expect.objectContaining({
        reason: 'stale_generation',
        familyRevoked: true,
        issuedGeneration: undefined,
        timingsMs: expect.objectContaining({ revoke: 0, rotate: 0 }),
      })
    );
    expect((await tools(third.access_token)).status).toBe(401);
  });

  it('reports the last attempted refresh phase on database failure without exposing the error', async () => {
    vi.useFakeTimers();
    const log = vi.spyOn(logger, 'info').mockImplementation(() => {});
    const pair = await (await redeem(await consent())).json();
    vi.spyOn(db.collection('users'), 'findOne').mockImplementationOnce(async () => {
      vi.advanceTimersByTime(175);
      throw new Error('private database error');
    });
    expect((await refresh(pair.refresh_token)).status).toBe(503);
    expect(log).toHaveBeenLastCalledWith(
      'MCP OAuth',
      expect.objectContaining({
        status: 503,
        reason: 'unavailable',
        timingsMs: { connect: 0, rateLimit: 0, verify: 0, grant: 0, user: 175 },
      })
    );
    expect(JSON.stringify(log.mock.calls)).not.toContain('private database error');
    expect((await refresh(pair.refresh_token)).status).toBe(200);
  });

  it('keeps a Muse connection visible after 24 hours idle and resumes reads with a refresh', async () => {
    vi.useFakeTimers();
    const log = vi.spyOn(logger, 'info').mockImplementation(() => {});
    const pair = await (await redeem(await consent())).json();
    const [original] = await connections(db, actor.userId, authVersion);
    expect(original._id).toBe(grantId);
    vi.advanceTimersByTime(24 * 60 * 60_000);
    expect((await tools(pair.access_token)).status).toBe(401);
    expect(log).toHaveBeenLastCalledWith(
      'MCP OAuth',
      expect.objectContaining({ grantId, reason: 'expired_token' })
    );
    expect(await connections(db, actor.userId, authVersion)).toHaveLength(1);
    const renewed = await refresh(pair.refresh_token);
    expect(renewed.status).toBe(200);
    const next = await renewed.json();
    expect(next.scope).toBe(pair.scope);
    const read = await tools(next.access_token, undefined, { name: 'list_trips' });
    expect(await read.json()).toMatchObject({
      result: { structuredContent: { trips: [{ tripId, scopes: ['itinerary:read'] }] } },
    });
    expect(await connections(db, actor.userId, authVersion)).toMatchObject([
      {
        _id: grantId,
        expiresAt: new Date(original.expiresAt.getTime() + day),
        lastUsedAt: new Date(),
      },
    ]);
  });

  it('removes only the affected Muse connection after two simultaneous refreshes of one token', async () => {
    const log = vi.spyOn(logger, 'info').mockImplementation(() => {});
    const pair = await (await redeem(await consent())).json();
    const otherId = randomUUID();
    const other = await (await redeem(await consent(params.scope, otherId))).json();
    expect(await connections(db, actor.userId, authVersion)).toHaveLength(2);
    const attempts = await Promise.all([refresh(pair.refresh_token), refresh(pair.refresh_token)]);
    expect(attempts.map((res) => res.status).sort()).toEqual([200, 400]);
    expect(await attempts.find((res) => !res.ok)!.json()).toEqual({ error: 'invalid_grant' });
    // Rotation may complete before the other request reads the grant or before it updates it.
    expect(log).toHaveBeenCalledWith(
      'MCP OAuth',
      expect.objectContaining({
        operation: 'refresh',
        grantId,
        status: 400,
        familyRevoked: true,
        reason: expect.stringMatching(/^(stale_generation|rotation_conflict)$/),
      })
    );
    const issued = await attempts.find((res) => res.ok)!.json();
    expect((await tools(issued.access_token)).status).toBe(401);
    expect((await refresh(issued.refresh_token)).status).toBe(400);
    expect(await connections(db, actor.userId, authVersion)).toMatchObject([{ _id: otherId }]);
    expect((await tools(other.access_token)).status).toBe(200);
    expect((await refresh(other.refresh_token)).status).toBe(200);
  });

  it('keeps three Muse grants independent over repeated renewals and identifies a replay', async () => {
    vi.useFakeTimers();
    const log = vi.spyOn(logger, 'info').mockImplementation(() => {});
    const ids = [grantId, randomUUID(), randomUUID()];
    const pairs = [];
    for (const id of ids) pairs.push(await (await redeem(await consent(params.scope, id))).json());
    const first = pairs[0];
    for (let cycle = 1; cycle <= 6; cycle++) {
      vi.advanceTimersByTime(14 * 60_000);
      for (const [i, pair] of pairs.entries()) {
        pairs[i] = await (await refresh(pair.refresh_token)).json();
        expect(log).toHaveBeenLastCalledWith(
          'MCP OAuth',
          expect.objectContaining({
            operation: 'refresh',
            status: 200,
            clientId: client_id,
            grantId: ids[i],
            tokenGeneration: cycle,
            grantGeneration: cycle,
            issuedGeneration: cycle + 1,
            expiresIn: 900,
            refreshIssued: true,
            durationMs: expect.any(Number),
            requestId: expect.any(String),
          })
        );
        expect((await tools(pairs[i].access_token)).status).toBe(200);
      }
    }
    const replay = await refresh(first.refresh_token);
    expect(replay.status).toBe(400);
    expect(await replay.json()).toEqual({ error: 'invalid_grant' });
    expect(log).toHaveBeenLastCalledWith(
      'MCP OAuth',
      expect.objectContaining({
        operation: 'refresh',
        status: 400,
        reason: 'stale_generation',
        familyRevoked: true,
        grantId,
        tokenGeneration: 1,
        grantGeneration: 7,
      })
    );
    expect((await tools(pairs[0].access_token)).status).toBe(401);
    expect(log).toHaveBeenLastCalledWith(
      'MCP OAuth',
      expect.objectContaining({
        operation: 'access',
        status: 401,
        reason: 'grant_inactive',
        grantId,
      })
    );
    for (const pair of pairs.slice(1)) expect((await tools(pair.access_token)).status).toBe(200);
  });

  it('distinguishes a missed atomic update from an already stale token', async () => {
    const log = vi.spyOn(logger, 'info').mockImplementation(() => {});
    const pair = await (await redeem(await consent())).json();
    vi.spyOn(db.collection('mcpoauthgrants'), 'findOneAndUpdate').mockResolvedValueOnce(null);
    expect((await refresh(pair.refresh_token)).status).toBe(400);
    expect(log).toHaveBeenLastCalledWith(
      'MCP OAuth',
      expect.objectContaining({
        operation: 'refresh',
        reason: 'rotation_conflict',
        familyRevoked: true,
        tokenGeneration: 1,
        grantGeneration: 1,
        grantId,
      })
    );
  });

  it('separates expired, replaced and invalid access credentials without logging secrets', async () => {
    vi.useFakeTimers();
    const log = vi.spyOn(logger, 'info').mockImplementation(() => {});
    const code = await consent();
    const first = await (await redeem(code)).json();
    const next = await (await refresh(first.refresh_token)).json();
    expect((await tools(first.access_token)).status).toBe(401);
    expect(log).toHaveBeenLastCalledWith(
      'MCP OAuth',
      expect.objectContaining({
        reason: 'generation_mismatch',
        tokenGeneration: 1,
        grantGeneration: 2,
        grantId,
      })
    );
    vi.advanceTimersByTime(901000);
    expect((await tools(next.access_token)).status).toBe(401);
    expect(log).toHaveBeenLastCalledWith(
      'MCP OAuth',
      expect.objectContaining({
        reason: 'expired_token',
        tokenGeneration: 2,
        grantId,
      })
    );
    const invalid = next.access_token.split('.').slice(0, 2).join('.') + '.invalid';
    expect((await tools(invalid)).status).toBe(401);
    expect(log).toHaveBeenLastCalledWith(
      'MCP OAuth',
      expect.objectContaining({
        reason: 'invalid_token',
        grantId: undefined,
        clientId: undefined,
      })
    );
    expect((await revoke(form({ token: next.refresh_token }))).status).toBe(200);
    expect(log).toHaveBeenLastCalledWith(
      'MCP OAuth',
      expect.objectContaining({
        operation: 'revoke',
        status: 200,
        familyRevoked: true,
        grantId,
      })
    );
    for (const value of [
      code,
      verifier,
      first.access_token,
      first.refresh_token,
      next.access_token,
      next.refresh_token,
      invalid,
      actor.userId,
      tripId,
      redirect_uri,
    ])
      expect(JSON.stringify(log.mock.calls)).not.toContain(value);
  });

  it('logs safe tool codes and timings without arguments or unknown names', async () => {
    const log = vi.spyOn(logger, 'info').mockImplementation(() => {});
    const pair = await (await redeem(await consent())).json();
    const send = (params: object) =>
      tools(pair.access_token, undefined, params).then((r) => r.json());
    const rejected = await send({ name: 'edit_itinerary', arguments: { tripId, note: 'PRIVATE' } });
    expect(rejected.result.structuredContent.error).toBe('INVALID_ARGUMENTS');
    expect(log).toHaveBeenLastCalledWith(
      'MCP tool call',
      expect.objectContaining({
        grantId,
        clientId: client_id,
        tokenGeneration: 1,
        tool: 'edit_itinerary',
        outcome: 'rejected',
        errorCode: 'INVALID_ARGUMENTS',
        durationMs: expect.any(Number),
        toolDurationMs: expect.any(Number),
      })
    );
    for (const [params, errorCode] of [
      [{ name: 'PRIVATE' }, 'UNKNOWN_TOOL'],
      [{ name: 42 }, 'INVALID_PARAMS'],
    ] as const) {
      expect((await send(params)).error.code).toBe(-32602);
      expect(log).toHaveBeenLastCalledWith(
        'MCP tool call',
        expect.objectContaining({
          tool: 'unknown',
          outcome: 'rejected',
          errorCode,
        })
      );
    }
    expect((await send({ name: 'list_trips' })).result.isError).toBeUndefined();
    expect(log).toHaveBeenLastCalledWith(
      'MCP tool call',
      expect.objectContaining({
        tool: 'list_trips',
        outcome: 'ok',
      })
    );
    for (const value of [pair.access_token, tripId, actor.userId, 'PRIVATE', 'Ski'])
      expect(JSON.stringify(log.mock.calls)).not.toContain(value);
  });

  it('summarizes partial and failed batches without logging result values', () => {
    const failure = { error: 'RESOURCE_CHANGED', message: 'PRIVATE' };
    const unknown = { error: 'PRIVATE' };
    for (const isError of [true, false]) {
      const results = [failure, failure, unknown, ...(isError ? [] : [{ status: 'applied' }])];
      expect(
        toolDiagnostic('create_expenses', { isError, structuredContent: { results } })
      ).toEqual({
        tool: 'create_expenses',
        outcome: isError ? 'rejected' : 'partial',
        errorCodes: ['RESOURCE_CHANGED', 'UNKNOWN_ERROR'],
        failedCount: 3,
      });
    }
  });
});
