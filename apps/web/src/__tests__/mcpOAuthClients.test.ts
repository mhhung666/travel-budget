// @vitest-environment node
import bcrypt from 'bcryptjs';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mongo } from 'mongoose';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as metadata } from '@/app/.well-known/oauth-authorization-server/route';
import { GET as resourceInfo } from '@/app/.well-known/oauth-protected-resource/api/mcp/route';
import { POST as mcp } from '@/app/api/mcp/route';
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
  vi.stubEnv('MCP_OAUTH_GEMINI_REDIRECT_URIS', '');
  vi.stubEnv('MCP_OAUTH_GEMINI_SECRET_HASH', '');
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

describe('P21.1 static OAuth client registry', () => {
  it('enables all registered assistant clients by default in production when APP_URL is configured', () => {
    expect(getRegisteredOAuthClients()).toBe(registeredOAuthClients);
    const state = resolveOAuthConfigState({
      NODE_ENV: 'production',
      APP_URL: `${issuer}/`,
    });
    expect(state.status).toBe('enabled');
    if (state.status !== 'enabled') return;

    expect(state.config.issuer).toBe(issuer);
    expect(state.config.resource).toBe(resource);
    expect(state.config.clients.map((c) => c.id)).toEqual([
      'chatgpt',
      'claude',
      'grok',
      'grok-bot',
      'muse',
    ]);
    expect(registeredOAuthClients.every((c) => c.auth === 'public')).toBe(true);
    expect(state.config.clients.every((c) => c.secretHash === undefined)).toBe(true);
    expect(state.config.clients.find((c) => c.id === 'muse')).toEqual({
      id: 'muse',
      name: 'Meta Muse',
      redirectUris: [museCallback, museSecondaryCallback],
    });
    expect(state.config.clients.find((c) => c.id === 'claude')?.redirectUris).toEqual([
      'https://claude.ai/api/mcp/auth_callback',
      'https://claude.com/api/mcp/auth_callback',
    ]);
  });

  it('binds Gemini Apps to exact per-app callbacks and a secret, rejecting the retired enterprise client', async () => {
    const callback = 'https://oauth-redirect.googleusercontent.com/r/user_bound_custom-mcp-test';
    const alternate =
      'https://oauth-redirect-sandbox.googleusercontent.com/a/user_bound_custom-mcp-test';
    const secret = 'test-only-gemini-secret';
    vi.stubEnv('MCP_OAUTH_GEMINI_REDIRECT_URIS', callback + ', ' + alternate);
    vi.stubEnv('MCP_OAUTH_GEMINI_SECRET_HASH', createHash('sha256').update(secret).digest('hex'));
    const config = oauthConfig()!;
    const input = {
      response_type: 'code',
      client_id: 'gemini',
      redirect_uri: callback,
      resource,
      state: 'gemini-state',
      code_challenge: hash(verifier),
      code_challenge_method: 'S256',
      scope: 'trips:read itinerary:read offline_access',
    };
    const request = authorizationRequest(config, input)!;
    expect(request.clientName).toBe('Gemini Apps');
    expect(authorizationRequest(config, { ...input, redirect_uri: alternate })).toBeTruthy();
    expect(
      authorizationRequest(config, {
        ...input,
        client_id: 'gemini-enterprise',
        redirect_uri: 'https://vertexaisearch.cloud.google.com/oauth-redirect',
      })
    ).toBeNull();
    expect(
      authenticateClient(config, new URLSearchParams({ client_id: 'gemini-enterprise' }), null)
    ).toBeNull();
    for (const redirect_uri of [
      callback + '-other',
      callback + '?next=x',
      'https://vertexaisearch.cloud.google.com/oauth-redirect',
    ]) {
      expect(authorizationRequest(config, { ...input, redirect_uri })).toBeNull();
    }
    const code = await approve(
      db,
      config,
      request,
      actor,
      [{ tripId, scopes: ['itinerary:read'] }],
      grantId
    );
    const fields = {
      client_id: 'gemini',
      grant_type: 'authorization_code',
      code: code!,
      code_verifier: verifier,
      redirect_uri: callback,
    };
    expect((await redeemToken(fields)).status).toBe(401);
    const pair = await (await redeemToken({ ...fields, client_secret: secret })).json();
    expect(await resolveAccess(db, config, pair.access_token)).toMatchObject({
      clientId: 'gemini',
      grantId,
    });
    const renewal = {
      client_id: 'gemini',
      grant_type: 'refresh_token',
      refresh_token: pair.refresh_token,
    };
    expect((await redeemToken({ ...renewal, client_secret: 'wrong' })).status).toBe(401);
    expect((await redeemToken({ ...renewal, client_secret: secret })).status).toBe(200);
  });

  it('leaves the default clients available when the optional Gemini Apps entry is incomplete or invalid', () => {
    const callback = 'https://oauth-redirect.googleusercontent.com/r/example';
    const env = {
      NODE_ENV: 'production' as const,
      APP_URL: issuer,
      MCP_OAUTH_GEMINI_REDIRECT_URIS: callback,
    };
    const defaults = resolveOAuthConfigState({ NODE_ENV: 'production', APP_URL: issuer });
    expect(resolveOAuthConfigState(env)).toEqual(defaults);
    for (const invalid of [
      '',
      callback + '/*',
      callback + '#bad',
      callback.replace('.com/', '.com.example/'),
      callback + ',https://example.org/r/other',
    ]) {
      expect(
        resolveOAuthConfigState({
          ...env,
          MCP_OAUTH_GEMINI_SECRET_HASH: 'a'.repeat(64),
          MCP_OAUTH_GEMINI_REDIRECT_URIS: invalid,
        })
      ).toEqual(defaults);
    }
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

  it.each([museCallback, museSecondaryCallback])(
    'supports the Muse grant lifecycle for %s with only APP_URL configured',
    async (redirectUri) => {
      const config = oauthConfig()!;
      const authReq = authorizationRequest(config, {
        response_type: 'code',
        client_id: museId,
        redirect_uri: redirectUri,
        resource,
        state: 'muse-state-1',
        code_challenge: hash(verifier),
        code_challenge_method: 'S256',
        scope: 'trips:read itinerary:read offline_access',
      })!;
      expect(authReq).toBeTruthy();

      const code = await approve(
        db,
        config,
        authReq,
        actor,
        [{ tripId, scopes: ['itinerary:read'] }],
        grantId
      );
      expect(code).toBeTruthy();

      const exchanged = await redeemToken({
        client_id: museId,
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

      const refreshed = await redeemToken({
        client_id: museId,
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
        client_id: museId,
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
        client_id: museId,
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
            client_id: museId,
            grant_type: 'refresh_token',
            refresh_token: pair3.refresh_token,
          })
        ).status
      ).toBe(400);
    }
  );
});
