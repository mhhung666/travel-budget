// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { POST } from '@/app/(auth)/session/route';
import { login, logout, register } from '@/actions/auth.actions';
import * as web from '@/lib/webSession';
import { ROUTES } from '@/constants/routes';

vi.mock('@/actions/auth.actions', () => ({ login: vi.fn(), register: vi.fn(), logout: vi.fn() }));

const origin = 'https://budget.example';
const input = { username: 'traveller', password: 'Password123' };
const signup = { ...input, display_name: 'Member', email: 'member@example.test' };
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
  for (const type of ['text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data']) {
    expect((await post({ action: 'logout' }, { 'content-type': type })).status).toBe(415);
  }
  expect((await post(' '.repeat(16385))).status).toBe(413);
  for (const data of [
    '{',
    { action: 'unknown' },
    { action: 'logout', input },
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

it('uses the Web actions, returns no account or Flight data and accepts browsers without Fetch Metadata', async () => {
  const user = { id: 'private', username: input.username, display_name: 'Member' };
  vi.mocked(login).mockResolvedValue({ success: true, data: user });
  vi.mocked(register).mockResolvedValue({ success: true, data: user });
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
