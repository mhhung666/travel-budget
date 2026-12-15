import { dbConnect } from '@/lib/mongodb';
import { localGrantFor } from '../localGrant';
import { authenticateClient, noStore, oauthConfig, oauthConfigState, scopes } from './config';
import { exchange, resolveAccess, revokeToken, withinLimit } from './grants';
import { readText } from '../body';

function failure(error: string, status = 400) {
  return Response.json(
    { error },
    {
      status,
      headers: {
        ...noStore,
        ...(status === 401 ? { 'WWW-Authenticate': 'Basic realm="MCP"' } : {}),
      },
    }
  );
}

export async function tokenRequest(request: Request, revoke = false) {
  const config = oauthConfig();
  if (!config) return new Response(null, { status: 404, headers: noStore });
  const type = request.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  if (type !== 'application/x-www-form-urlencoded') return failure('invalid_request', 415);
  let fields: URLSearchParams;
  try {
    const body = await readText(request);
    if (!body || typeof body !== 'string')
      return failure('invalid_request', body === 413 ? 413 : 400);
    fields = new URLSearchParams(body);
    if (new Set(fields.keys()).size !== fields.size) return failure('invalid_request');
  } catch {
    return failure('invalid_request');
  }
  const client = authenticateClient(config, fields, request.headers.get('authorization'));
  if (!client) return failure('invalid_client', 401);
  if (!revoke) {
    if (!['authorization_code', 'refresh_token'].includes(fields.get('grant_type') ?? ''))
      return failure('unsupported_grant_type');
    if (fields.get('resource') !== config.resource) return failure('invalid_target');
  }
  try {
    const db = (await dbConnect()).connection.db!;
    if (!(await withinLimit(db, 'token:' + client.id, 300)))
      return failure('temporarily_unavailable', 429);
    if (revoke) {
      const token = fields.get('token');
      if (!token) return failure('invalid_request');
      await revokeToken(db, config, client.id, token);
      return new Response(null, { status: 200, headers: noStore });
    }
    const result = await exchange(db, config, client.id, fields);
    return result ? Response.json(result, { headers: noStore }) : failure('invalid_grant');
  } catch {
    return failure('temporarily_unavailable', 503);
  }
}

export async function authorizeMcp(request: Request) {
  const state = oauthConfigState();
  const headers = { ...noStore, Vary: 'Authorization, Origin' };
  if (state.status === 'invalid') return new Response(null, { status: 503, headers });
  if (state.status === 'disabled') {
    const local = localGrantFor(request);
    return typeof local === 'number'
      ? new Response(null, {
          status: local,
          headers: { ...headers, ...(local === 401 ? { 'WWW-Authenticate': 'Bearer' } : {}) },
        })
      : local;
  }
  const { config } = state;
  const origin = request.headers.get('origin');
  if (origin !== null && origin !== config.issuer)
    return new Response(null, { status: 403, headers });
  const unauthorized = () =>
    new Response(null, {
      status: 401,
      headers: {
        ...headers,
        'WWW-Authenticate':
          'Bearer resource_metadata="' +
          config.issuer +
          '/.well-known/oauth-protected-resource/api/mcp", scope="' +
          scopes.join(' ') +
          '"',
      },
    });
  const token = /^Bearer ([\w.-]{1,4096})$/i.exec(request.headers.get('authorization') ?? '')?.[1];
  if (!token) return unauthorized();
  try {
    const access = await resolveAccess((await dbConnect()).connection.db!, config, token);
    if (access === 'limited')
      return new Response(null, { status: 429, headers: { ...headers, 'Retry-After': '60' } });
    return access ?? unauthorized();
  } catch {
    return new Response(null, { status: 503, headers });
  }
}
