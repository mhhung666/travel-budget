// @vitest-environment node
import bcrypt from 'bcryptjs';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mongo } from 'mongoose';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as metadata } from '@/app/.well-known/oauth-authorization-server/route';
import { GET as resourceInfo } from '@/app/.well-known/oauth-protected-resource/api/mcp/route';
import { POST as mcp } from '@/app/api/mcp/route';
import { POST as register } from '@/app/oauth/register/route';
import { logger } from '@/lib/logger';
import { POST as token } from '@/app/oauth/token/route';
import {
  getRegisteredOAuthClients,
  registeredOAuthClients,
  type OAuthClientDefinition,
} from '@/lib/mcp/oauth/clients';
import {
  authenticateClient,
  authorizationRequest,
  hash,
  oauthConfig,
  oauthConfigState,
  resolveOAuthConfigState,
} from '@/lib/mcp/oauth/config';
import {
  approve,
  approveUpgrade,
  editPermissions,
  pendingUpgrade,
  resolveAccess,
  revokeGrant,
} from '@/lib/mcp/oauth/grants';
import { dbConnect } from '@/lib/mongodb';

vi.mock('@/lib/mongodb', () => ({ dbConnect: vi.fn() }));
vi.mock('@/lib/env', () => ({
  getEnv: () => ({ JWT_SECRET: 'mcp-test-signing-secret-never-used-externally' }),
}));

const issuer = 'https://budget.example';
const resource = issuer + '/api/mcp';
const museId = 'muse';
const museCallback = 'https://muse.ai/api/hatch/oauth/callback';
const museSecondaryCallback = 'https://agent.meta.ai/api/hatch/oauth/callback';

const password = 'Test only 123';
const passwordHash = bcrypt.hashSync(password, 4);
const actor = { userId: new mongo.ObjectId().toHexString() };
const trip = new mongo.ObjectId();
const tripId = trip.toHexString();
const grantId = randomUUID();
const verifier = 'v'.repeat(50);

const localToken = randomBytes(32).toString('hex');
const localTokenHash = createHash('sha256').update(localToken).digest('hex');
const localGrant = {
  actorId: actor.userId,
  tokenHash: localTokenHash,
  expiresAt: new Date(Date.now() + 3600000).toISOString(),
  trips: [{ tripId, scopes: ['itinerary:read'] }],
};

let db: mongo.Db;
let row: Record<string, unknown> | undefined;

function matches(filter: Record<string, unknown>) {
  return (
    !!row &&
    Object.entries(filter).every(([key, value]) =>
      key === 'expiresAt'
        ? (row!.expiresAt as Date) > (value as { $gt: Date }).$gt
        : key === 'upgrade.until'
          ? !!(row!.upgrade as { until: Date } | null)?.until &&
            (row!.upgrade as { until: Date }).until > (value as { $gt: Date }).$gt
          : key === 'generation' && typeof value === 'object'
            ? Number(row!.generation) > (value as { $gt: number }).$gt
            : (key === 'permissionRevision' || key === 'family') && typeof value === 'object'
              ? !(key in row!)
              : row![key] === value
    )
  );
}

beforeEach(() => {
  vi.stubEnv('APP_URL', issuer);
  vi.stubEnv('MCP_LOCAL_GRANTS', '');
  row = undefined;

  const collections = {
    mcpoauthlimits: { findOneAndUpdate: () => ({ count: 1 }) },
    users: { findOne: () => ({ authVersion: 0, password: passwordHash }) },
    trips: {
      find: (query: { _id?: { $in: mongo.ObjectId[] } }) => ({
        sort: () => ({
          toArray: () =>
            [{ _id: trip, name: 'Yangshuo', members: [{ role: 'admin' }] }].filter(
              (t) => !query._id || query._id.$in.some((id) => t._id.equals(id))
            ),
        }),
      }),
    },
    mcpoauthgrants: {
      find: (filter: Record<string, unknown>) => ({
        limit: () => ({ toArray: () => (matches(filter) ? [{ ...row }] : []) }),
      }),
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
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

function callMcp(bearer?: string, method = 'tools/list', url = resource) {
  return mcp(
    new Request(url, {
      method: 'POST',
      headers: {
        accept: 'application/json, text/event-stream',
        'content-type': 'application/json',
        ...(bearer ? { authorization: 'Bearer ' + bearer } : {}),
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: {} }),
    })
  );
}

function redeemToken(fields: Record<string, string>) {
  return token(
    new Request(issuer + '/oauth/token', {
      method: 'POST',
      body: new URLSearchParams({ resource, ...fields }),
    })
  );
}

function registration(body: unknown, contentType = 'application/json; charset=utf-8') {
  return register(
    new Request(issuer + '/oauth/register', {
      method: 'POST',
      headers: { 'content-type': contentType },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    })
  );
}

describe('Muse dynamic client registration', () => {
  it('returns the same public registration without trusting branding or creating a grant', async () => {
    const log = vi.spyOn(logger, 'info');
    try {
      const result = await registration({
        client_name: 'Untrusted product',
        logo_uri: 'https://untrusted.example/logo',
        redirect_uris: [museSecondaryCallback, museCallback],
        scope: 'trips:read offline_access',
      });
      expect(result.status).toBe(201);
      expect(result.headers.get('cache-control')).toBe('no-store');
      expect(await result.json()).toEqual({
        client_id: museId,
        client_name: 'Meta Muse',
        redirect_uris: [museCallback, museSecondaryCallback],
        token_endpoint_auth_method: 'none',
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        scope: 'trips:read offline_access',
      });
      expect(log).toHaveBeenCalledWith(
        'MCP OAuth',
        expect.objectContaining({ operation: 'register', status: 201, clientId: museId })
      );
      expect(JSON.stringify(log.mock.calls)).not.toMatch(/Untrusted|untrusted.example|callback/);
      expect(dbConnect).not.toHaveBeenCalled();
      expect(row).toBeUndefined();
      expect((await callMcp()).status).toBe(401);
      expect((await callMcp(museId)).status).toBe(401);
    } finally {
      log.mockRestore();
    }
  });

  it.each(
    [
      [],
      [museCallback, museCallback],
      [museCallback, 'https://other.example/callback'],
      [museCallback + '?unexpected=1'],
      [museCallback + '#fragment'],
      [museCallback + '/'],
      ['https://muse.ai.example/api/hatch/oauth/callback'],
      ['http://muse.ai/api/hatch/oauth/callback'],
      ['https://muse.ai/api/hatch/oauth/*'],
      ['https://muse.ai/api/hatch/../hatch/oauth/callback'],
    ].map((redirect_uris) => ({ redirect_uris }))
  )('rejects an unapproved callback list $redirect_uris', async (input) => {
    const result = await registration(input);
    expect(result.status).toBe(400);
    expect(await result.json()).toEqual({ error: 'invalid_redirect_uri' });
    expect(dbConnect).not.toHaveBeenCalled();
  });

  it.each([
    { client_id: 'muse' },
    { client_secret: 'unused' },
    { software_statement: 'unsigned' },
    { token_endpoint_auth_method: 'client_secret_post' },
    { grant_types: ['client_credentials'] },
    { grant_types: ['refresh_token'] },
    { response_types: ['token'] },
    { scope: 'trips:read unknown' },
  ])('rejects unsupported registration metadata %j', async (extra) => {
    const result = await registration({ redirect_uris: [museCallback], ...extra });
    expect(result.status).toBe(400);
    expect(await result.json()).toEqual({ error: 'invalid_client_metadata' });
    expect(dbConnect).not.toHaveBeenCalled();
  });

  it('limits input size and rejects malformed data and non-JSON requests', async () => {
    for (const body of ['{', '', null, [], {}, { redirect_uris: museCallback }]) {
      expect((await registration(body)).status).toBe(400);
    }
    expect((await registration('{}', 'text/plain')).status).toBe(415);
    expect((await registration('x'.repeat(16385))).status).toBe(413);
    expect(dbConnect).not.toHaveBeenCalled();
  });

  it.each(['', 'not-an-issuer'])('disables registration with APP_URL %j', async (url) => {
    vi.stubEnv('APP_URL', url);
    expect(metadata().status).toBe(404);
    expect((await registration({ redirect_uris: [museCallback] })).status).toBe(404);
  });
});

describe('P21.1 static OAuth client registry', () => {
  it('only registers Muse and its two exact callbacks even with legacy environment settings', async () => {
    vi.stubEnv(
      'MCP_OAUTH_GEMINI_REDIRECT_URIS',
      'https://oauth-redirect.googleusercontent.com/r/example'
    );
    vi.stubEnv('MCP_OAUTH_GEMINI_SECRET_HASH', 'a'.repeat(64));
    expect(getRegisteredOAuthClients()).toBe(registeredOAuthClients);
    const state = resolveOAuthConfigState({
      ...process.env,
      NODE_ENV: 'production',
      APP_URL: issuer + '/',
    });
    expect(state.status).toBe('enabled');
    if (state.status !== 'enabled') return;
    const { config } = state;
    expect(config.issuer).toBe(issuer);
    expect(config.resource).toBe(resource);
    expect(config.clients).toEqual([
      {
        id: museId,
        name: 'Meta Muse',
        redirectUris: [museCallback, museSecondaryCallback],
      },
    ]);
    expect(registeredOAuthClients[0].auth).toBe('public');
    for (const client_id of [
      'gemini',
      'gemini-enterprise',
      'claude',
      'chatgpt',
      'grok',
      'grok-bot',
    ]) {
      expect(
        authorizationRequest(config, {
          response_type: 'code',
          client_id,
          redirect_uri: museCallback,
          resource,
          state: 'not-registered',
          code_challenge: hash(verifier),
          code_challenge_method: 'S256',
        })
      ).toBeNull();
      const result = await redeemToken({
        client_id,
        grant_type: 'refresh_token',
        refresh_token: 'unused',
      });
      expect(result.status).toBe(401);
      expect(await result.json()).toEqual({ error: 'invalid_client' });
    }
    expect(dbConnect).not.toHaveBeenCalled();
  });

  it('advertises OAuth on the MCP endpoint by default without granting anonymous access', async () => {
    vi.stubEnv('APP_URL', issuer + '/');
    const challenge = await callMcp();
    expect(challenge.status).toBe(401);
    expect(challenge.headers.get('www-authenticate')).toContain(
      'resource_metadata="' + issuer + '/.well-known/oauth-protected-resource/api/mcp"'
    );
    expect(await resourceInfo().json()).toMatchObject({
      resource,
      authorization_servers: [issuer],
    });
    expect(await metadata().json()).toMatchObject({
      issuer,
      authorization_endpoint: issuer + '/oauth/authorize',
      token_endpoint: issuer + '/oauth/token',
      registration_endpoint: issuer + '/oauth/register',
      token_endpoint_auth_methods_supported: ['none'],
      revocation_endpoint_auth_methods_supported: ['none'],
      code_challenge_methods_supported: ['S256'],
    });
  });

  it('allows local credentials only when APP_URL is unset in development or tests', async () => {
    vi.stubEnv('APP_URL', '');
    vi.stubEnv('MCP_LOCAL_GRANTS', JSON.stringify([localGrant]));

    expect(oauthConfigState()).toEqual({ status: 'disabled' });
    expect((await callMcp(localToken, 'initialize', 'http://127.0.0.1:3000/api/mcp')).status).toBe(
      200
    );
    expect(metadata().status).toBe(404);
    expect(resourceInfo().status).toBe(404);
    expect(
      (await redeemToken({ client_id: 'muse', grant_type: 'authorization_code' })).status
    ).toBe(404);

    vi.stubEnv('APP_URL', issuer);
    expect(oauthConfigState().status).toBe('enabled');
    expect((await callMcp(localToken, 'initialize', 'http://127.0.0.1:3000/api/mcp')).status).toBe(
      401
    );
  });

  it('fails closed with 503 on invalid APP_URL or invalid client definitions without P1 fallback', async () => {
    vi.stubEnv('MCP_LOCAL_GRANTS', JSON.stringify([localGrant]));

    for (const badAppUrl of ['not-a-url', 'http://budget.example', `${issuer}/subpath`]) {
      expect(
        resolveOAuthConfigState({
          NODE_ENV: 'production',
          APP_URL: badAppUrl,
        })
      ).toEqual({ status: 'invalid' });
    }

    vi.stubEnv('APP_URL', 'not-a-url');
    expect(oauthConfigState()).toEqual({ status: 'invalid' });
    expect((await callMcp(localToken, 'initialize', 'http://127.0.0.1:3000/api/mcp')).status).toBe(
      503
    );

    vi.stubEnv('APP_URL', issuer);
    expect(resolveOAuthConfigState({ NODE_ENV: 'production', APP_URL: issuer }, [])).toEqual({
      status: 'invalid',
    });

    const duplicateIds: OAuthClientDefinition[] = [
      { id: 'dup', name: 'One', redirectUris: ['https://a.example/cb'], auth: 'public' },
      { id: 'dup', name: 'Two', redirectUris: ['https://b.example/cb'], auth: 'public' },
    ];
    expect(
      resolveOAuthConfigState({ NODE_ENV: 'production', APP_URL: issuer }, duplicateIds)
    ).toEqual({ status: 'invalid' });

    for (const badUri of [
      'https://example.com/*',
      'https://example.com/cb#frag',
      'http://localhost:3000/cb',
    ]) {
      const invalidUriDefs: OAuthClientDefinition[] = [
        { id: 'bad', name: 'Bad URI', redirectUris: [badUri], auth: 'public' },
      ];
      expect(
        resolveOAuthConfigState({ NODE_ENV: 'production', APP_URL: issuer }, invalidUriDefs)
      ).toEqual({ status: 'invalid' });
    }

    const prodConfig = resolveOAuthConfigState({
      NODE_ENV: 'production',
      APP_URL: issuer,
    });
    expect(prodConfig.status).toBe('enabled');
    if (prodConfig.status === 'enabled') {
      expect(
        authorizationRequest(prodConfig.config, {
          response_type: 'code',
          client_id: 'muse',
          redirect_uri: 'https://evil.example/callback',
          resource,
          state: 'state-123',
          code_challenge: hash(verifier),
          code_challenge_method: 'S256',
          scope: 'trips:read',
        })
      ).toBeNull();
    }
  });

  it('requires valid secret hash env for confidential clients and never downgrades them to public', () => {
    const secret = 'super-secret-value';
    const validHash = createHash('sha256').update(secret).digest('hex');
    const defs: OAuthClientDefinition[] = [
      {
        id: 'partner',
        name: 'Partner',
        redirectUris: ['https://partner.example/callback'],
        auth: 'confidential',
        secretHashEnv: 'MCP_OAUTH_PARTNER_SECRET_HASH',
      },
    ];

    for (const badHash of [undefined, '', validHash.toUpperCase(), 'abc123', 'z'.repeat(64)]) {
      const state = resolveOAuthConfigState(
        {
          NODE_ENV: 'production',
          APP_URL: issuer,
          ...(badHash !== undefined ? { MCP_OAUTH_PARTNER_SECRET_HASH: badHash } : {}),
        },
        defs
      );
      expect(state).toEqual({ status: 'invalid' });
    }

    const malformedEnvName: OAuthClientDefinition[] = [
      {
        id: 'partner',
        name: 'Partner',
        redirectUris: ['https://partner.example/callback'],
        auth: 'confidential',
        secretHashEnv: 'MCP_OAUTH_partner_SECRET_HASH',
      },
    ];
    expect(
      resolveOAuthConfigState(
        {
          NODE_ENV: 'production',
          APP_URL: issuer,
          MCP_OAUTH_partner_SECRET_HASH: validHash,
        },
        malformedEnvName
      )
    ).toEqual({ status: 'invalid' });

    const validState = resolveOAuthConfigState(
      {
        NODE_ENV: 'production',
        APP_URL: issuer,
        MCP_OAUTH_PARTNER_SECRET_HASH: validHash,
      },
      defs
    );
    expect(validState.status).toBe('enabled');
    if (validState.status !== 'enabled') return;

    const { config } = validState;
    expect(config.clients[0]?.secretHash).toBe(validHash);

    expect(
      authenticateClient(config, new URLSearchParams({ client_id: 'partner' }), null)
    ).toBeNull();
    expect(
      authenticateClient(
        config,
        new URLSearchParams({ client_id: 'partner', client_secret: 'wrong' }),
        null
      )
    ).toBeNull();
    expect(
      authenticateClient(
        config,
        new URLSearchParams({ client_id: 'partner', client_secret: secret }),
        null
      )?.id
    ).toBe('partner');
    const basic = Buffer.from(`partner:${secret}`).toString('base64');
    expect(authenticateClient(config, new URLSearchParams(), `Basic ${basic}`)?.id).toBe('partner');
  });

  it.each(
    [museCallback, museSecondaryCallback].flatMap((redirectUri) =>
      [true, false].map((dynamic) => ({ redirectUri, dynamic }))
    )
  )(
    'supports the Muse grant lifecycle for $redirectUri with dynamic registration $dynamic',
    async ({ redirectUri, dynamic }) => {
      let clientId = museId;
      if (dynamic) {
        const result = await registration({
          client_name: 'Muse',
          redirect_uris: [redirectUri],
          token_endpoint_auth_method: 'none',
          grant_types: ['authorization_code', 'refresh_token'],
          response_types: ['code'],
        });
        expect(result.status).toBe(201);
        clientId = (await result.json()).client_id;
        expect(clientId).toBe(museId);
        expect(dbConnect).not.toHaveBeenCalled();
      }
      const config = oauthConfig()!;
      const authReq = authorizationRequest(config, {
        response_type: 'code',
        client_id: clientId,
        redirect_uri: redirectUri,
        resource,
        state: 'muse-state-1',
        code_challenge: hash(verifier),
        code_challenge_method: 'S256',
        scope: 'trips:read itinerary:read offline_access',
      })!;
      expect(authReq).toBeTruthy();
      if (dynamic) {
        const fields = {
          response_type: 'code',
          client_id: clientId,
          redirect_uri: redirectUri,
          resource,
          state: 'test',
          code_challenge: hash(verifier),
          code_challenge_method: 'S256',
        };
        expect(
          authorizationRequest(config, { ...fields, code_challenge_method: 'plain' })
        ).toBeNull();
        expect(
          authorizationRequest(config, { ...fields, redirect_uri: redirectUri + '?x' })
        ).toBeNull();
      }

      const code = await approve(
        db,
        config,
        authReq,
        actor,
        [{ tripId, scopes: ['itinerary:read'] }],
        grantId
      );
      expect(code).toBeTruthy();

      if (dynamic) {
        const fields = {
          client_id: clientId,
          grant_type: 'authorization_code',
          code: code!,
          redirect_uri: redirectUri,
          code_verifier: verifier,
        };
        const other = redirectUri === museCallback ? museSecondaryCallback : museCallback;
        expect((await redeemToken({ ...fields, redirect_uri: other })).status).toBe(400);
        expect((await redeemToken({ ...fields, code_verifier: 'x'.repeat(50) })).status).toBe(400);
      }
      const exchanged = await redeemToken({
        client_id: clientId,
        grant_type: 'authorization_code',
        code: code!,
        code_verifier: verifier,
        redirect_uri: redirectUri,
      });
      expect(exchanged.status).toBe(200);
      const pair1 = (await exchanged.json()) as {
        access_token: string;
        refresh_token: string;
        scope: string;
      };

      expect(await resolveAccess(db, config, pair1.access_token)).toMatchObject({
        grantId,
        clientId: museId,
        trips: [{ tripId, scopes: ['itinerary:read'] }],
      });
      expect((await callMcp(pair1.access_token)).status).toBe(200);

      // Re-registering cannot rotate or invalidate an existing connection.
      expect((await registration({ redirect_uris: [redirectUri] })).status).toBe(201);
      const refreshed = await redeemToken({
        client_id: clientId,
        grant_type: 'refresh_token',
        refresh_token: pair1.refresh_token,
      });
      expect(refreshed.status).toBe(200);
      const pair2 = (await refreshed.json()) as { access_token: string; refresh_token: string };
      expect((await callMcp(pair2.access_token)).status).toBe(200);

      const editForm = new FormData();
      editForm.set('allTrips', 'on');
      editForm.set('permissions', JSON.stringify(['itinerary:read', 'itinerary:draft']));
      editForm.set('reauthorize', 'on');
      editForm.set('password', password);
      expect(await editPermissions(db, config, actor, grantId, 0, editForm)).toBe('reauthorize');

      const upgradeReq = authorizationRequest(config, {
        response_type: 'code',
        client_id: clientId,
        redirect_uri: redirectUri,
        resource,
        state: 'muse-state-upgrade',
        code_challenge: hash('u'.repeat(50)),
        code_challenge_method: 'S256',
        scope: 'trips:read itinerary:read itinerary:draft offline_access',
      })!;
      const offer = await pendingUpgrade(db, config, actor, upgradeReq);
      expect(offer).toBeTruthy();

      const confirmForm = new FormData();
      confirmForm.set('allTrips', 'on');
      confirmForm.set('permissions', JSON.stringify(['itinerary:read', 'itinerary:draft']));
      confirmForm.set('offline_access', 'on');
      const upgradeCode = await approveUpgrade(db, config, actor, upgradeReq, offer!, confirmForm);
      expect(upgradeCode).toBeTruthy();

      const upgradedRes = await redeemToken({
        client_id: clientId,
        grant_type: 'authorization_code',
        code: upgradeCode!,
        code_verifier: 'u'.repeat(50),
        redirect_uri: redirectUri,
      });
      expect(upgradedRes.status).toBe(200);
      const pair3 = (await upgradedRes.json()) as {
        access_token: string;
        refresh_token: string;
        scope: string;
      };
      expect(pair3.scope).toContain('itinerary:draft');

      await revokeGrant(db, actor.userId, grantId);
      expect(await resolveAccess(db, config, pair3.access_token)).toBeNull();
      expect(
        (
          await redeemToken({
            client_id: clientId,
            grant_type: 'refresh_token',
            refresh_token: pair3.refresh_token,
          })
        ).status
      ).toBe(400);
    }
  );
});
