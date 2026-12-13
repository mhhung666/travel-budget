import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { tripScopes } from '../access';

export const scopes = ['trips:read', ...tripScopes];
export const hash = (value: string) => createHash('sha256').update(value).digest('base64url');
export const noStore = { 'Cache-Control': 'no-store', Pragma: 'no-cache' };

function validUrl(raw: string) {
  try {
    const url = new URL(raw);
    return (
      !url.username &&
      !url.password &&
      !raw.includes('#') &&
      !raw.includes('*') &&
      !['code', 'error', 'state', 'iss'].some((key) => url.searchParams.has(key)) &&
      (url.protocol === 'https:' ||
        (process.env.NODE_ENV !== 'production' &&
          url.protocol === 'http:' &&
          ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))
    );
  } catch {
    return false;
  }
}
const clientsSchema = z
  .array(
    z.strictObject({
      id: z.string().regex(/^[a-zA-Z0-9._~-]{1,128}$/),
      name: z.string().trim().min(1).max(80),
      redirectUris: z.array(z.string().max(2048).refine(validUrl)).min(1).max(10),
      secretHash: z
        .string()
        .regex(/^[a-f0-9]{64}$/)
        .optional(),
    })
  )
  .min(1)
  .max(32)
  .refine((items) => new Set(items.map((c) => c.id)).size === items.length);
export type Client = z.infer<typeof clientsSchema>[number];
export type OAuthConfig = { issuer: string; resource: string; clients: Client[] };

export function oauthConfig(): OAuthConfig | null {
  const raw = process.env.MCP_OAUTH_CLIENTS;
  const issuer = process.env.APP_URL?.replace(/\/+$/, '');
  if (!raw || !issuer || !validUrl(issuer) || new URL(issuer).origin !== issuer) return null;
  try {
    const clients = clientsSchema.parse(JSON.parse(raw));
    return { issuer, resource: issuer + '/api/mcp', clients };
  } catch {
    return null;
  }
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
  scope: z.string().max(256).optional(),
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
    (requested.includes('itinerary:draft') && !requested.includes('itinerary:read')) ||
    (requested.includes('budget:draft') && !requested.includes('budget:read')) ||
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
