import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { test } from 'node:test';
import { createAuthTrace, verifyColdStartRefresh, verifyNaturalRefresh } from './auth-trace.mjs';

test('auth evidence contains no bearer, refresh token or response body', () => {
  const trace = createAuthTrace();
  const account = 'a'.repeat(24);
  const token = `header.${Buffer.from(JSON.stringify({ iat: 10, exp: 910, sub: account })).toString('base64url')}.signature`;
  trace.observe({
    method: 'GET',
    path: '/api/v1/me',
    status: 200,
    authorization: `Bearer ${token}`,
    body: { refreshToken: 'never-retain-me' },
  });
  assert.equal(trace.events[0].issuedAt, 10_000);
  assert.equal(trace.events[0].expiresAt, 910_000);
  assert.match(trace.events[0].fingerprint, /^[a-f0-9]{64}$/);
  assert.equal(trace.events[0].userId, account);
  assert(!JSON.stringify(trace.events).includes(token));
  assert(!JSON.stringify(trace.events).includes('never-retain-me'));
  trace.observe({
    method: 'GET',
    path: '/api/v1/me',
    status: 401,
    authorization: 'Bearer invalid',
  });
  assert.equal(trace.events[1].fingerprint, undefined);
  assert.equal(trace.events[1].userId, undefined);
  trace.observe({ method: 'POST', path: '/api/v1/trips/x/expenses', status: 200, dropped: true });
  assert.equal(trace.events[2].dropped, true);
  assert.equal(trace.events[0].dropped, undefined);
  trace.observe({
    method: 'POST',
    path: '/api/v1/trips/x/expenses',
    status: 200,
    expenseRequest: {
      id: '12345678-1234-4234-8234-123456789012',
      fingerprint: 'a'.repeat(64),
      body: 'private',
    },
  });
  assert.deepEqual(trace.events[3].expenseRequest, {
    id: '12345678-1234-4234-8234-123456789012',
    fingerprint: 'a'.repeat(64),
  });
  assert(!JSON.stringify(trace.events).includes('private'));
});

test('natural expiry requires backend rejection, one refresh and replay with a new JWT', () => {
  const original = {
    method: 'GET',
    path: '/api/v1/trips',
    fingerprint: 'old',
    userId: 'account-a',
    issuedAt: 1000,
    expiresAt: 901000,
    status: 200,
    at: 2000,
  };
  const denied = { ...original, status: 401, at: 902000 };
  const refresh = { method: 'POST', path: '/api/v1/auth/refresh', status: 200, at: 903000 };
  const replay = { ...original, fingerprint: 'new', expiresAt: 1801000, at: 904000 };
  verifyNaturalRefresh([original, denied, refresh, replay], original);
  // B5c-1: current builds refresh on v2; the expiry acceptance must see that rotation too.
  const v2Refresh = { ...refresh, path: '/api/v2/auth/refresh' };
  verifyNaturalRefresh([original, denied, v2Refresh, replay], original);
  assert.throws(() =>
    verifyNaturalRefresh([original, denied, refresh, v2Refresh, replay], original)
  );
  for (const events of [
    [original, refresh, replay],
    [original, { ...denied, at: 900000 }, refresh, replay],
    [original, denied, { ...refresh, status: 401 }, replay],
    [original, { ...denied, injected: true }, refresh, replay],
    [original, denied, { ...refresh, dropped: true }, replay],
    [original, denied, { ...refresh, method: 'GET' }, replay],
    [original, denied, { ...replay, at: refresh.at }, refresh],
    [original, denied, refresh, { ...refresh, path: '/api/v2/auth/login' }, replay],
    [original, denied, refresh, { ...replay, userId: 'account-b' }],
    [original, denied, refresh, { ...replay, dropped: true }],
    [original, denied, refresh, refresh, replay],
    [original, denied, refresh, { ...replay, fingerprint: 'old' }],
    [original, denied, refresh, { ...replay, path: '/api/v1/other' }],
  ])
    assert.throws(() => verifyNaturalRefresh(events, original));
  assert.throws(() =>
    verifyNaturalRefresh([denied, refresh, replay], { ...original, issuedAt: 900000 })
  );
});

test('cold start requires one successful rotation and a read for the same account after restart', () => {
  const original = { userId: 'account-a', fingerprint: 'old', expiresAt: 901000 };
  const refresh = { method: 'POST', path: '/api/v2/auth/refresh', status: 200 };
  const read = {
    ...original,
    method: 'GET',
    path: '/api/v2/me',
    status: 200,
    fingerprint: 'renewed',
    expiresAt: 1801000,
  };
  const before = [{ ...refresh, status: 401 }, refresh, read];
  const check = (...after) =>
    verifyColdStartRefresh([...before, ...after], before.length, original);
  check(refresh, read);
  check({ ...refresh, path: '/api/v1/auth/refresh' }, read);
  for (const events of [
    [read],
    [refresh, refresh, read],
    [{ ...refresh, status: 401 }, read],
    [{ ...refresh, dropped: true }, read],
    [{ ...refresh, injected: true }, read],
    [refresh, { ...refresh, path: '/api/v2/auth/login' }, read],
    [read, refresh],
    [refresh, { ...read, userId: 'account-b' }],
    [refresh, { ...read, injected: true }],
    [refresh, { ...read, dropped: true }],
    [refresh, { ...read, fingerprint: 'old' }],
    [refresh, { ...read, expiresAt: original.expiresAt }],
  ])
    assert.throws(() => check(...events));
});

test('B4 confirmed-mutation evidence keeps only UUID/fingerprint and validates their shape', () => {
  const trace = createAuthTrace();
  const mutationRequest = {
    id: '12345678-1234-4234-8234-123456789012',
    fingerprint: 'c'.repeat(64),
    body: 'private input',
    token: 'private token',
  };
  trace.observe({
    method: 'PATCH',
    path: '/api/v2/trips/x/expenses/y',
    status: 200,
    mutationRequest,
  });
  assert.deepEqual(trace.events[0].mutationRequest, {
    id: mutationRequest.id,
    fingerprint: mutationRequest.fingerprint,
  });
  assert(!JSON.stringify(trace.events).includes('private'));
  trace.observe({
    method: 'POST',
    path: '/api/v2/trips',
    status: 200,
    mutationRequest: { ...mutationRequest, id: 'invalid' },
  });
  assert.equal(trace.events[1].mutationRequest, undefined);
});
