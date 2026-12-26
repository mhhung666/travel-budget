import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';

/** Session refresh on either version: new builds use v2, an older build or recovery may use v1. */
export const isRefreshPath = (path) => /^\/api\/v[12]\/auth\/refresh$/.test(path);

/** Keep only expiry metadata and one-way fingerprints; never retain credentials or bodies. */
export function createAuthTrace() {
  const events = [];
  return {
    events,
    observe({
      method,
      path,
      authorization,
      status,
      dropped,
      expenseRequest,
      mutationRequest,
      injected,
    }) {
      const event = { method, path, status, at: Date.now(), ...(dropped ? { dropped: true } : {}) };
      if (injected) event.injected = true;
      if (
        expenseRequest &&
        /^[0-9a-f-]{36}$/i.test(expenseRequest.id) &&
        /^[0-9a-f]{64}$/.test(expenseRequest.fingerprint)
      )
        event.expenseRequest = { id: expenseRequest.id, fingerprint: expenseRequest.fingerprint };
      if (
        mutationRequest &&
        /^[0-9a-f-]{36}$/i.test(mutationRequest.id) &&
        /^[0-9a-f]{64}$/.test(mutationRequest.fingerprint)
      )
        event.mutationRequest = {
          id: mutationRequest.id,
          fingerprint: mutationRequest.fingerprint,
        };
      if (authorization?.startsWith('Bearer ')) {
        try {
          const token = authorization.slice(7);
          const { iat, exp, sub } = JSON.parse(Buffer.from(token.split('.')[1], 'base64url'));
          if (Number.isInteger(iat) && Number.isInteger(exp)) {
            event.issuedAt = iat * 1000;
            event.expiresAt = exp * 1000;
            event.fingerprint = createHash('sha256').update(token).digest('hex');
            // Which account made the request: the account id (not a secret), never the token.
            if (typeof sub === 'string' && /^[a-f0-9]{24}$/.test(sub)) event.userId = sub;
          }
        } catch {
          // Invalid bearer values cannot establish an expiry acceptance baseline.
        }
      }
      events.push(event);
    },
  };
}

const delivered = (event) => !event.injected && !event.dropped;

function afterRefresh(events) {
  const refreshes = events.filter((event) => isRefreshPath(event.path));
  assert.equal(refreshes.length, 1, 'Expected exactly one refresh');
  const [refresh] = refreshes;
  assert(
    refresh.method === 'POST' && refresh.status === 200 && delivered(refresh),
    'Expected successful refresh from the backend'
  );
  assert(!events.some((event) => /^\/api\/v[12]\/auth\/login$/.test(event.path)));
  return events.slice(events.indexOf(refresh) + 1);
}

function renewed(event, original) {
  return (
    delivered(event) &&
    event.status === 200 &&
    original.userId &&
    event.userId === original.userId &&
    event.fingerprint &&
    event.fingerprint !== original.fingerprint &&
    event.expiresAt > original.expiresAt
  );
}

export function verifyNaturalRefresh(events, original) {
  assert(
    delivered(original) &&
      original.status === 200 &&
      original.fingerprint &&
      original.at < original.expiresAt,
    'Missing valid pre-expiry request'
  );
  assert.equal(original.expiresAt - original.issuedAt, 900_000, 'Expected real 15-minute JWT');
  const deniedIndex = events.findIndex(
    (e) =>
      delivered(e) &&
      e.status === 401 &&
      e.fingerprint === original.fingerprint &&
      e.at >= original.expiresAt
  );
  assert(deniedIndex >= 0, 'Missing backend 401 for the naturally expired access JWT');
  const denied = events[deniedIndex];
  assert(
    afterRefresh(events.slice(deniedIndex + 1)).some(
      (e) => e.path === denied.path && e.method === denied.method && renewed(e, original)
    ),
    'Missing successful replay with a renewed JWT for the same account'
  );
}

export function verifyColdStartRefresh(events, from, original) {
  // An old SecureStore entry can fail before the fixture login. Only the cold
  // start after rotation can establish that the new credential was persisted.
  assert(
    afterRefresh(events.slice(from)).some((e) => e.method === 'GET' && renewed(e, original)),
    'Cold start must read the same account with a renewed JWT'
  );
}
