import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { tripScopes, validScopes } from '../access';
import { getRegisteredOAuthClients, type OAuthClientDefinition } from './clients';

export const scopes = ['trips:read', ...tripScopes];
export const hash = (value: string) => createHash('sha256').update(value).digest('base64url');
export const noStore = { 'Cache-Control': 'no-store', Pragma: 'no-cache' };

function validUrl(raw: string, nodeEnv: string | undefined = process.env.NODE_ENV) {
  try {
    const url = new URL(raw);
    return (
      !url.username &&
      !url.password &&
      !raw.includes('#') &&
      !raw.includes('*') &&
      !['code', 'error', 'state', 'iss'].some((key) => url.searchParams.has(key)) &&
      (url.protocol === 'https:' ||
        (nodeEnv !== 'production' &&
          url.protocol === 'http:' &&
          ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))
    );
  } catch {
    return false;
  }
}

const clientFields = {
  id: z.string().regex(/^[a-zA-Z0-9._~-]{1,128}$/),
  name: z.string().trim().min(1).max(80),
  redirectUris: z.array(z.string().max(2048)).min(1).max(10),
};
const clientDefinitionsSchema = z
  .array(
    z.discriminatedUnion('auth', [
      z.strictObject({ ...clientFields, auth: z.literal('public') }),
      z.strictObject({
        ...clientFields,
        auth: z.literal('confidential'),
        secretHashEnv: z.string().regex(/^MCP_OAUTH_[A-Z0-9_]+_SECRET_HASH$/),
      }),
    ])
  )
  .min(1)
  .max(32)
  .refine((items) => new Set(items.map((c) => c.id)).size === items.length);
const secretHashSchema = z.string().regex(/^[a-f0-9]{64}$/);

export type Client = Pick<
  z.infer<typeof clientDefinitionsSchema>[number],
  'id' | 'name' | 'redirectUris'
> & { secretHash?: string };
export type OAuthConfig = { issuer: string; resource: string; clients: Client[] };
export type OAuthConfigState =
  { status: 'enabled'; config: OAuthConfig } | { status: 'disabled' } | { status: 'invalid' };

function validIssuer(env: NodeJS.ProcessEnv): string | null {
  const issuer = env.APP_URL?.replace(/\/+$/, '');
  if (!issuer || !validUrl(issuer, env.NODE_ENV) || new URL(issuer).origin !== issuer) {
    return null;
  }
  return issuer;
}

/**
 * Resolves OAuth configuration state from APP_URL and registered clients.
 * OAuth is enabled by default whenever APP_URL is configured and fails closed on invalid settings.
 */
export function resolveOAuthConfigState(
  env: NodeJS.ProcessEnv = process.env,
  definitions: readonly OAuthClientDefinition[] = getRegisteredOAuthClients()
): OAuthConfigState {
  if (!env.APP_URL) return { status: 'disabled' };
  const issuer = validIssuer(env);
  if (!issuer) return { status: 'invalid' };
  const registry = clientDefinitionsSchema.safeParse(definitions);
  if (!registry.success) return { status: 'invalid' };
  const clients: Client[] = [];
  for (const def of registry.data) {
    const { id, name, redirectUris } = def;
    if (!redirectUris.every((uri) => validUrl(uri, env.NODE_ENV))) return { status: 'invalid' };
    const client: Client = { id, name, redirectUris };
    if (def.auth === 'confidential') {
      const hash = secretHashSchema.safeParse(env[def.secretHashEnv]);
      if (!hash.success) return { status: 'invalid' };
      client.secretHash = hash.data;
    }
    clients.push(client);
  }
  return { status: 'enabled', config: { issuer, resource: issuer + '/api/mcp', clients } };
}

export function oauthConfigState(): OAuthConfigState {
  return resolveOAuthConfigState();
}

export function oauthConfig(): OAuthConfig | null {
  const state = oauthConfigState();
  return state.status === 'enabled' ? state.config : null;
}

export function authenticateClient(
  config: OAuthConfig,
  fields: URLSearchParams,
  auth: string | null
) {
  let id = fields.get('client_id'),
    secret = fields.get('client_secret');
  if (auth !== null) {
    if (secret !== null || !/^Basic [A-Za-z0-9+/]+=*$/i.test(auth)) return null;
    const decoded = Buffer.from(auth.slice(6), 'base64').toString('utf8');
    const i = decoded.indexOf(':');
    if (i < 1) return null;
    try {
      const basicId = decodeURIComponent(decoded.slice(0, i));
      if (id !== null && id !== basicId) return null;
      id = basicId;
      secret = decodeURIComponent(decoded.slice(i + 1).replace(/\+/g, ' '));
    } catch {
      return null;
    }
  }
  const client = config.clients.find((c) => c.id === id);
  if (!client) return null;
  if (!client.secretHash) return secret === null ? client : null;
  return secret &&
    timingSafeEqual(
      Buffer.from(client.secretHash, 'hex'),
      createHash('sha256').update(secret).digest()
    )
    ? client
    : null;
}

const authorization = z.object({
  response_type: z.literal('code'),
  client_id: z.string(),
  redirect_uri: z.string(),
  state: z.string().min(1).max(2048),
  resource: z.string(),
  code_challenge_method: z.literal('S256'),
  code_challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  scope: z.string().max(1024).optional(),
});
export function authorizationRequest(
  config: OAuthConfig,
  params: Record<string, string | string[] | undefined>
) {
  if (Object.values(params).some(Array.isArray)) return null;
  const parsed = authorization.safeParse(params);
  if (!parsed.success) return null;
  const input = parsed.data;
  const client = config.clients.find((c) => c.id === input.client_id);
  if (!client?.redirectUris.includes(input.redirect_uri) || input.resource !== config.resource)
    return null;
  const requested = [...new Set((input.scope ?? 'trips:read').split(' '))];
  if (
    !requested.includes('trips:read') ||
    !validScopes(requested) ||
    requested.some((s) => !scopes.includes(s) && s !== 'offline_access')
  )
    return null;
  return {
    clientId: client.id,
    clientName: client.name,
    redirectUri: input.redirect_uri,
    state: input.state,
    challenge: input.code_challenge,
    requested,
    resource: config.resource,
  };
}
export type Authorization = NonNullable<ReturnType<typeof authorizationRequest>>;
export const consentLifetimeMs = 10 * 60 * 1000;

export function createConsent(
  request: Authorization,
  actor: { userId: string; authVersion?: number }
) {
  return {
    request,
    actorId: actor.userId,
    authVersion: actor.authVersion ?? 0,
    nonce: randomUUID(),
    until: Date.now() + consentLifetimeMs,
  };
}

export function canSubmitConsent(
  config: OAuthConfig,
  pending: ReturnType<typeof createConsent>,
  viewer: { userId: string; authVersion?: number },
  origin: string | null
) {
  const { request } = pending;
  return (
    origin === config.issuer &&
    viewer.userId === pending.actorId &&
    (viewer.authVersion ?? 0) === pending.authVersion &&
    Date.now() < pending.until &&
    request.resource === config.resource &&
    config.clients.some(
      (c) =>
        c.id === request.clientId &&
        c.name === request.clientName &&
        c.redirectUris.includes(request.redirectUri)
    )
  );
}

export function callbackUrl(request: Authorization, issuer: string, code?: string) {
  const url = new URL(request.redirectUri);
  url.searchParams.set('state', request.state);
  url.searchParams.set('iss', issuer);
  if (code) url.searchParams.set('code', code);
  else url.searchParams.set('error', 'access_denied');
  return url.toString();
}
