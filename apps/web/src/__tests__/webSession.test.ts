// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { POST } from '@/app/(auth)/session/route';
import { login, logout, register } from '@/actions/auth.actions';
import * as web from '@/lib/webSession';
import { ROUTES } from '@/constants/routes';

vi.mock('@/actions/auth.actions', () => ({ login: vi.fn(), register: vi.fn(), logout: vi.fn() }));

const origin = 'https://budget.example';
const input = { username: 'traveller', password: 'Password123' };
const deletionStatus = {
  action: 'deletionStatus',
  expectedAccount: 'a'.repeat(24),
  requestId: crypto.randomUUID(),
};
const signup = {
  ...input,
  password: 'Password123!',
  display_name: 'Member',
  email: 'member@example.test',
};
function post(body: unknown, overrides: Record<string, string | null> = {}) {
  const headers = new Headers({
    host: 'budget.example',
    'x-forwarded-proto': 'https',
    origin,
    'content-type': 'application/json',
    'sec-fetch-site': 'same-origin',
  });
  for (const [name, value] of Object.entries(overrides)) {
    if (value === null) headers.delete(name);
    else headers.set(name, value);
  }
  return POST(
    new Request('http://localhost' + ROUTES.WEB_SESSION, {
      method: 'POST',
      headers,
      body: typeof body === 'string' ? body : JSON.stringify(body),
    })
  );
}

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

const foreignRequests: Record<string, string | null>[] = [
  { origin: null },
  { origin: 'null' },
  { origin: 'http://budget.example' },
  { origin: 'https://budget.example.other.test' },
  { origin: 'https://attacker.test', 'x-forwarded-host': 'attacker.test' },
  { host: null },
  { host: 'budget.example:8443' },
  { host: 'member@budget.example' },
  { host: 'budget.example/path' },
  { host: 'budget.example, other.test' },
  { origin: 'https://budget.example, https://other.test' },
  { 'x-forwarded-proto': 'https, http' },
  { 'sec-fetch-site': 'cross-site' },
  { 'sec-fetch-site': 'same-site' },
];
it.each(foreignRequests)(
  'rejects a foreign or missing origin before changing any cookie (%j)',
  async (headers) => {
    for (const command of [
      { action: 'login', input },
      { action: 'register', input: signup },
      { action: 'logout' },
      deletionStatus,
    ]) {
      const response = await post(command, headers);
      expect(response.status).toBe(403);
      expect(response.headers.get('cache-control')).toContain('no-store');
      expect(response.headers.has('set-cookie')).toBe(false);
    }
    expect(login).not.toHaveBeenCalled();
    expect(register).not.toHaveBeenCalled();
    expect(logout).not.toHaveBeenCalled();
  }
);

it('rejects non-JSON, malformed, oversized or ambiguous commands without processing credentials', async () => {
  for (const type of [
    'text/plain',
    'application/x-www-form-urlencoded',
    'multipart/form-data',
    'application/json; charset=utf-8, text/plain',
  ]) {
    expect((await post({ action: 'logout' }, { 'content-type': type })).status).toBe(415);
  }
  expect((await post(' '.repeat(16385))).status).toBe(413);
  for (const data of [
    '{',
    { action: 'unknown' },
    { ...deletionStatus, requestId: 'broken' },
    { ...deletionStatus, expectedAccount: '' },
    { ...deletionStatus, current_password: input.password },
    { action: 'logout', input },
    { action: 'logout', expectedAccount: 'not-an-account' },
    { action: 'logout', expectedAccount: { userId: 'a'.repeat(24) } },
    { action: 'login', input: { ...input, actorId: 'other' } },
    { action: 'register', input },
    { action: 'register', input: signup, redirect: 'https://other.test' },
  ]) {
    expect((await post(data)).status).toBe(400);
  }
  expect(login).not.toHaveBeenCalled();
  expect(register).not.toHaveBeenCalled();
  expect(logout).not.toHaveBeenCalled();
});

it.each([
  ['https', 'BUDGET.example:443', 'https://budget.example'],
  ['https', 'budget.example:8443', 'https://budget.example:8443'],
  ['http', 'localhost:80', 'http://localhost'],
  [null, '[::1]:3000', 'http://[::1]:3000'],
] as const)('compares the full origin behind a proxy (%s %s)', async (proto, host, origin) => {
  vi.mocked(logout).mockResolvedValueOnce({ success: true, data: { message: 'OK' } });
  const response = await post(
    { action: 'logout' },
    {
      host,
      origin,
      'x-forwarded-proto': proto,
      'content-type': 'application/json; charset=UTF-8',
    }
  );
  expect(response.status).toBe(204);
  expect(logout).toHaveBeenCalledOnce();
});

it('forwards the original account for logout and never accepts another login as signed out', async () => {
  const owner = 'a'.repeat(24);
  vi.mocked(logout).mockResolvedValueOnce({
    success: false,
    code: 'UNAUTHORIZED',
    error: 'ACCOUNT_CHANGED',
  });
  const request = vi.fn((_path: string, options: RequestInit) => post(options.body));
  vi.stubGlobal('fetch', request);
  expect(await web.logout(owner)).toEqual({
    success: false,
    code: 'UNAUTHORIZED',
    error: 'ACCOUNT_CHANGED',
  });
  expect(logout).toHaveBeenCalledExactlyOnceWith(owner);
  expect(request).toHaveBeenCalledOnce();
});

it('accepts a legacy password at login but rejects the same short password for registration', async () => {
  vi.mocked(login).mockResolvedValueOnce({
    success: true,
    data: { id: 'one', username: input.username, display_name: 'Member' },
  });
  expect((await post({ action: 'login', input })).status).toBe(204);
  expect(login).toHaveBeenCalledExactlyOnceWith(input);
  const registration = await post({
    action: 'register',
    input: { ...signup, password: input.password },
  });
  expect(registration.status).toBe(400);
  expect(registration.headers.get('cache-control')).toContain('no-store');
  expect(register).not.toHaveBeenCalled();
});

it('uses the Web actions, returns no account or Flight data and accepts browsers without Fetch Metadata', async () => {
  const user = { id: 'private', username: input.username, display_name: 'Member' };
  vi.mocked(login).mockResolvedValue({ success: true, data: user });
  vi.mocked(register).mockResolvedValue({ success: true, data: { ...user, sessionCreated: true } });
  vi.mocked(logout).mockResolvedValue({ success: true, data: { message: 'OK' } });
  const request = vi.fn(async (path: string, options: RequestInit) => {
    expect(path).toBe(ROUTES.WEB_SESSION);
    expect(options).toMatchObject({
      method: 'POST',
      mode: 'same-origin',
      credentials: 'same-origin',
      cache: 'no-store',
      redirect: 'error',
      headers: { 'Content-Type': 'application/json' },
    });
    const response = await post(options.body, { 'sec-fetch-site': null });
    expect(response.status).toBe(204);
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(response.body).toBeNull();
    return response;
  });
  vi.stubGlobal('fetch', request);
  for (const change of [() => web.login(input), () => web.register(signup), web.logout]) {
    expect(await change()).toEqual({ success: true, data: null });
  }
  expect(request).toHaveBeenCalledTimes(3);
  expect(login).toHaveBeenCalledWith(input);
  expect(register).toHaveBeenCalledWith(signup);
  expect(logout).toHaveBeenCalledOnce();
});

it('distinguishes a committed registration without login from a completed session change', async () => {
  vi.mocked(register).mockResolvedValueOnce({
    success: true,
    data: {
      id: 'private',
      username: input.username,
      display_name: 'Member',
      sessionCreated: false,
    },
  });
  const response = await post({ action: 'register', input: signup });
  expect(response.status).toBe(201);
  expect(response.body).toBeNull();
  expect(response.headers.get('cache-control')).toContain('no-store');
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response));
  expect(await web.register(signup)).toEqual({ success: true, data: 'loginRequired' });
  expect((await web.login(input)).success).toBe(false);
  expect((await web.logout()).success).toBe(false);
});

it('does not forward arbitrary server or network errors to the form', async () => {
  const request = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({ success: false, error: 'proxy diagnostics' }, { status: 500 })
    )
    .mockResolvedValueOnce(
      new Response('{', { status: 502, headers: { 'content-type': 'application/json' } })
    )
    .mockRejectedValueOnce(new TypeError('Load failed'));
  vi.stubGlobal('fetch', request);
  for (let i = 0; i < 3; i++) {
    expect(await web.login(input)).toEqual({
      success: false,
      code: 'INTERNAL_ERROR',
      error: 'INTERNAL_ERROR',
    });
  }
});

it('retains retry guidance and credentials errors and fails closed for unexpected responses', async () => {
  const limited = {
    success: false,
    code: 'RATE_LIMITED',
    error: 'RATE_LIMITED',
    retryAfter: 30,
  } as const;
  vi.mocked(login).mockResolvedValueOnce(limited);
  const response = await post({ action: 'login', input });
  expect(response.status).toBe(429);
  expect(response.headers.get('retry-after')).toBe('30');
  expect(response.headers.get('cache-control')).toContain('no-store');
  const request = vi
    .fn()
    .mockResolvedValueOnce(response)
    .mockResolvedValueOnce(new Response('<html>Offline</html>'))
    .mockResolvedValueOnce(Response.json({ success: true }));
  vi.stubGlobal('fetch', request);
  expect(await web.login(input)).toEqual(limited);
  expect((await web.login(input)).success).toBe(false);
  expect((await web.logout()).success).toBe(false);
  vi.mocked(login).mockResolvedValueOnce({
    success: false,
    code: 'UNAUTHORIZED',
    error: 'UNAUTHORIZED',
  });
  const denied = await post({ action: 'login', input });
  expect(denied.status).toBe(401);
  expect(await denied.json()).toEqual({
    success: false,
    code: 'UNAUTHORIZED',
    error: 'UNAUTHORIZED',
  });
});

it.each([
  [204, 'deleted'],
  [404, 'unconfirmed'],
  [401, 'signedOut'],
  [503, 'unknown'],
  [200, 'unknown'],
] as const)('only treats an explicit deletion receipt as final (%i)', async (status, expected) => {
  const request = vi.fn().mockResolvedValue(new Response(null, { status }));
  vi.stubGlobal('fetch', request);
  expect(
    await web.checkDeletionResult(deletionStatus.expectedAccount, deletionStatus.requestId)
  ).toBe(expected);
  expect(request).toHaveBeenCalledExactlyOnceWith(
    ROUTES.WEB_SESSION,
    expect.objectContaining({
      method: 'POST',
      mode: 'same-origin',
      credentials: 'same-origin',
      cache: 'no-store',
      redirect: 'error',
      body: JSON.stringify(deletionStatus),
    })
  );
  expect(logout).not.toHaveBeenCalled();
});
