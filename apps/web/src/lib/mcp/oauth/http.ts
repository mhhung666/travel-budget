import { dbConnect } from '@/lib/mongodb';
import { localGrantFor } from '../localGrant';
import { authenticateClient, noStore, oauthConfig, oauthConfigState, scopes } from './config';
import { exchange, resolveAccess, revokeToken, withinLimit } from './grants';
import { readText } from '../body';
import { OAuthDiagnostic } from './diagnostics';

// A per-module hint only. Platform startup happens before tokenRequest starts.
let seenTokenRequest = false;

export async function tokenRequest(request: Request, revoke = false) {
  const trace = new OAuthDiagnostic(revoke ? 'revoke' : 'token');
  if (!revoke) {
    trace.firstTokenRequest = !seenTokenRequest;
    seenTokenRequest = true;
  }
  function failure(error: string, status = 400) {
    trace.record(status, error);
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

  const config = oauthConfig();
  if (!config) {
    trace.record(404);
    return new Response(null, { status: 404, headers: noStore });
  }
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
  const grantType = fields.get('grant_type');
  if (!revoke && grantType === 'refresh_token') trace.operation = 'refresh';
  if (!revoke && grantType === 'authorization_code') trace.operation = 'code';
  const client = authenticateClient(config, fields, request.headers.get('authorization'));
  if (!client) return failure('invalid_client', 401);
  trace.clientId = client.id;
  if (!revoke) {
    if (grantType !== 'refresh_token' && grantType !== 'authorization_code')
      return failure('unsupported_grant_type');
    if (fields.get('resource') !== config.resource) return failure('invalid_target');
  }
  try {
    trace.refreshPhase('connect');
    const db = (await dbConnect()).connection.db!;
    trace.refreshPhase('rateLimit');
    if (!(await withinLimit(db, 'token:' + client.id, 300))) {
      trace.reason = 'rate_limited';
      return failure('temporarily_unavailable', 429);
    }
    if (revoke) {
      const token = fields.get('token');
      if (!token) return failure('invalid_request');
      await revokeToken(db, config, client.id, token, trace);
      trace.record(200);
      return new Response(null, { status: 200, headers: noStore });
    }
    trace.refreshPhase('verify');
    const result = await exchange(db, config, client.id, fields, trace);
    if (!result) return failure('invalid_grant');
    trace.refreshPhase('response');
    const response = Response.json(result, { headers: noStore });
    trace.expiresIn = result.expires_in;
    trace.refreshIssued = !!result.refresh_token;
    trace.record(200);
    return response;
  } catch {
    trace.reason ??= 'unavailable';
    return failure('temporarily_unavailable', 503);
  }
}

export async function authorizeMcp(request: Request, trace = new OAuthDiagnostic('access')) {
  const state = oauthConfigState();
  const headers = { ...noStore, Vary: 'Authorization, Origin' };
  if (state.status === 'invalid') {
    trace.reason = 'invalid_config';
    trace.record(503);
    return new Response(null, { status: 503, headers });
  }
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
  if (origin !== null && origin !== config.issuer) {
    trace.reason = 'origin_denied';
    trace.record(403);
    return new Response(null, { status: 403, headers });
  }
  const unauthorized = () => {
    trace.record(401);
    return new Response(null, {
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
  };
  const token = /^Bearer ([\w.-]{1,4096})$/i.exec(request.headers.get('authorization') ?? '')?.[1];
  if (!token) {
    trace.reason = request.headers.has('authorization') ? 'invalid_token' : 'missing_bearer';
    return unauthorized();
  }
  try {
    const access = await resolveAccess((await dbConnect()).connection.db!, config, token, trace);
    if (access === 'limited') {
      trace.reason = 'rate_limited';
      trace.record(429);
      return new Response(null, { status: 429, headers: { ...headers, 'Retry-After': '60' } });
    }
    return access ?? unauthorized();
  } catch {
    trace.reason = 'unavailable';
    trace.record(503);
    return new Response(null, { status: 503, headers });
  }
}
