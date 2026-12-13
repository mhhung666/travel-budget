// @vitest-environment node
import { createHash, randomUUID } from 'node:crypto';
import { mongo } from 'mongoose';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as metadata } from '@/app/.well-known/oauth-authorization-server/route';
import { GET as resourceInfo } from '@/app/.well-known/oauth-protected-resource/api/mcp/route';
import { POST as mcp } from '@/app/api/mcp/route';
import { POST as token } from '@/app/oauth/token/route';
import { POST as revoke } from '@/app/oauth/revoke/route';
import { authorizationRequest, callbackUrl, hash, oauthConfig } from '@/lib/mcp/oauth/config';
import { approve, revokeGrant, selection } from '@/lib/mcp/oauth/grants';
import { dbConnect } from '@/lib/mongodb';

vi.mock('@/lib/mongodb', () => ({ dbConnect: vi.fn() }));
vi.mock('@/lib/env', () => ({
  getEnv: () => ({ JWT_SECRET: 'mcp-test-signing-secret-never-used-externally' }),
}));

const issuer = 'https://budget.example';
const resource = issuer + '/api/mcp';
const redirect_uri = 'https://assistant.example/callback?app=demo';
const client_id = 'demo';
const client = { id: client_id, name: 'Test assistant', redirectUris: [redirect_uri] };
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
const actor = { userId: new mongo.ObjectId().toHexString() };
const trip = new mongo.ObjectId();
const tripId = trip.toHexString();
const grantId = randomUUID();
let role: string;
let authVersion: number;
let count: number;
let db: mongo.Db;
let row: Record<string, unknown> | undefined;

function matches(filter: Record<string, unknown>) {
  return (
    !!row &&
    Object.entries(filter).every(([key, value]) =>
      key === 'expiresAt'
        ? (row!.expiresAt as Date) > (value as { $gt: Date }).$gt
        : row![key] === value
    )
  );
}
beforeEach(() => {
  vi.stubEnv('APP_URL', issuer);
  vi.stubEnv('MCP_OAUTH_CLIENTS', JSON.stringify([client, { ...client, id: 'other' }]));
  role = 'member';
  authVersion = 0;
  count = 1;
  row = undefined;
  const collections = {
    mcpoauthlimits: { findOneAndUpdate: () => ({ count }) },
    users: { findOne: () => ({ authVersion }) },
    trips: {
      find: (query: { _id: { $in: mongo.ObjectId[] } }) => ({
        sort: () => ({
          toArray: () =>
            query._id.$in.some((id) => trip.equals(id))
              ? [{ _id: trip, name: 'Ski', members: [{ role }] }]
              : [],
        }),
      }),
    },
    mcpoauthgrants: {
      insertOne: (item: Record<string, unknown>) => {
        row = { ...item };
      },
      findOne: (filter: Record<string, unknown>) => (matches(filter) ? { ...row } : null),
      findOneAndUpdate: (
        filter: Record<string, unknown>,
        update: { $set: object; $inc: { generation: number } }
      ) => {
        if (!matches(filter)) return null;
        row = {
          ...row,
          ...update.$set,
          generation: Number(row!.generation) + update.$inc.generation,
        };
        return { ...row };
      },
      updateOne: (filter: Record<string, unknown>, update: { $set: object }) => {
        const hit = Number(matches(filter));
        if (hit) row = { ...row, ...update.$set };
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
  vi.resetAllMocks();
});

async function consent(scope = params.scope) {
  const config = oauthConfig()!;
  const request = authorizationRequest(config, { ...params, scope })!;
  const code = await approve(
    db,
    config,
    request,
    actor,
    [{ tripId, scopes: ['itinerary:read'] }],
    grantId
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
function tools(bearer?: string, origin?: string) {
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
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    })
  );
}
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
    vi.stubEnv('MCP_OAUTH_CLIENTS', JSON.stringify([client, client]));
    expect((await tools()).status).toBe(503);
    expect(metadata().status).toBe(404);
    vi.stubEnv('MCP_OAUTH_CLIENTS', '');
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
    const denial = new URL(callbackUrl(request, issuer));
    expect(Object.fromEntries(denial.searchParams)).toEqual({
      app: 'demo',
      iss: issuer,
      error: 'access_denied',
      state: params.state,
    });
    expect(new URL(callbackUrl(request, issuer, 'abc')).searchParams.get('code')).toBe('abc');
  });
  it('limits each selection to requested scopes, validates IDs and rechecks membership', async () => {
    const config = oauthConfig()!;
    const request = authorizationRequest(config, {
      ...params,
      scope: 'trips:read itinerary:read',
    })!;
    const data = new FormData();
    expect(selection(data, request)).toBeNull();
    data.append('trip', tripId);
    data.append('budget:read:' + tripId, 'on');
    expect(selection(data, request)).toEqual([{ tripId, scopes: [] }]);
    data.append('itinerary:read:' + tripId, 'on');
    expect(selection(data, request)).toEqual([{ tripId, scopes: ['itinerary:read'] }]);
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
    vi.useFakeTimers();
    const code = await consent();
    const invalid: Record<string, string>[] = [
      { client_id: 'other' },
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
    const pair = await (await redeem(await consent())).json();
    expect((await revoke(form({ client_id: 'other', token: pair.refresh_token }))).status).toBe(
      200
    );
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
    const pair = await (await redeem(await consent('trips:read itinerary:read'))).json();
    expect(pair.access_token).toBeTruthy();
    expect(pair.refresh_token).toBeUndefined();
    vi.advanceTimersByTime(900000);
    expect((await tools(pair.access_token)).status).toBe(401);
  });
  it('keeps the original offline expiry across renewals and rejects removed clients', async () => {
    vi.useFakeTimers();
    const pair = await (await redeem(await consent())).json();
    const day = 24 * 60 * 60 * 1000;
    vi.advanceTimersByTime(30 * day - 60000);
    expect((await tools(pair.access_token)).status).toBe(401);
    const next = await (await refresh(pair.refresh_token)).json();
    expect(next.expires_in).toBe(60);
    expect((await tools(next.access_token)).status).toBe(200);
    vi.stubEnv('MCP_OAUTH_CLIENTS', JSON.stringify([{ ...client, id: 'another' }]));
    expect((await tools(next.access_token)).status).toBe(401);
    vi.stubEnv('MCP_OAUTH_CLIENTS', JSON.stringify([client]));
    vi.advanceTimersByTime(60000);
    expect((await refresh(next.refresh_token)).status).toBe(400);
    expect((await tools(next.access_token)).status).toBe(401);
  });
  it('rejects ambiguous fields and requires the registered secret for confidential clients', async () => {
    vi.stubEnv(
      'MCP_OAUTH_CLIENTS',
      JSON.stringify([
        { ...client, secretHash: createHash('sha256').update('secret').digest('hex') },
      ])
    );
    const code = await consent();
    expect((await redeem(code)).status).toBe(401);
    expect((await redeem(code, { client_secret: 'wrong' })).status).toBe(401);
    const body = new URLSearchParams('client_id=demo&client_id=other');
    expect((await token(new Request(issuer, { method: 'POST', body }))).status).toBe(400);
    expect(
      (await redeem(code, {}, 'Basic ' + Buffer.from('demo:secret').toString('base64'))).status
    ).toBe(200);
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
  role = 'member';
  expect(await offered()).toEqual(['list_trips', 'get_itinerary', 'list_members']);
});
