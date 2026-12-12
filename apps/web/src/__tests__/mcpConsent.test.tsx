import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import Assistants from '@/app/(app)/settings/assistants/page';
import Authorize from '@/app/oauth/authorize/page';
import { ConsentForm } from '@/app/oauth/authorize/ConsentForm';
import { hash } from '@/lib/mcp/oauth/config';

const mock = vi.hoisted(() => ({
  session: vi.fn(),
  approve: vi.fn(),
  connections: vi.fn(),
  revokeGrant: vi.fn(),
  revalidate: vi.fn(),
  origin: vi.fn(),
  redirect: vi.fn((target: string) => {
    throw new Error(target);
  }),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ back: vi.fn() }),
  redirect: mock.redirect,
  notFound: () => {
    throw new Error('not found');
  },
}));
vi.mock('next/headers', () => ({ headers: async () => ({ get: mock.origin }) }));
vi.mock('next/cache', () => ({ revalidatePath: mock.revalidate }));
vi.mock('next-intl/server', () => ({
  getFormatter: async () => ({ dateTime: () => 'test' }),
  getTranslations: async () => (key: string) => key,
}));
vi.mock('@/lib/auth', () => ({ getSession: mock.session }));
vi.mock('@/lib/mongodb', () => ({ dbConnect: async () => ({ connection: { db: {} } }) }));
vi.mock('@/lib/mcp/oauth/grants', () => ({
  approve: mock.approve,
  connections: mock.connections,
  revokeGrant: mock.revokeGrant,
  selection: () => [{ tripId: '1', scopes: [] }],
  memberTrips: async () => [{ id: '1', name: 'Ski' }],
}));

const issuer = 'https://budget.example';
const redirect_uri = 'https://assistant.example/callback';
const params = {
  response_type: 'code',
  client_id: 'demo',
  redirect_uri,
  resource: issuer + '/api/mcp',
  code_challenge_method: 'S256',
  code_challenge: hash('v'.repeat(50)),
  state: 'state',
};
beforeEach(() => {
  vi.stubEnv('APP_URL', issuer);
  vi.stubEnv(
    'MCP_OAUTH_CLIENTS',
    JSON.stringify([{ id: 'demo', name: 'Demo', redirectUris: [redirect_uri] }])
  );
  mock.session.mockResolvedValue({ userId: 'owner', username: 'test' });
  mock.origin.mockReturnValue(issuer);
  mock.approve.mockResolvedValue('code123');
});
afterEach(() => {
  vi.useRealTimers();
  cleanup();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

it('requires opt-in per trip and clears optional permissions on deselection', () => {
  render(
    <ConsentForm
      trips={[
        { id: '1', name: 'Ski' },
        { id: '2', name: 'City' },
      ]}
      requested={['trips:read', 'budget:read']}
      decide={vi.fn()}
    />
  );
  const allow = screen.getByRole('button', { name: 'allow' });
  expect(allow).toBeDisabled();
  const ski = screen.getByLabelText('Ski');
  fireEvent.click(ski);
  expect(allow).toBeEnabled();
  expect(screen.queryByLabelText('itinerary')).toBeNull();
  const budget = screen.getByLabelText('budget');
  expect(budget).not.toBeChecked();
  fireEvent.click(budget);
  fireEvent.click(ski);
  expect(allow).toBeDisabled();
  fireEvent.click(ski);
  expect(screen.getByLabelText('budget')).not.toBeChecked();
});
it('preserves a validated login return path and never redirects an invalid request', async () => {
  mock.session.mockResolvedValue(null);
  render(await Authorize({ searchParams: Promise.resolve({ ...params, redirect_uri: issuer }) }));
  expect(screen.getByRole('alert')).toHaveTextContent('invalid');
  expect(mock.redirect).not.toHaveBeenCalled();
  await expect(Authorize({ searchParams: Promise.resolve(params) })).rejects.toThrow(
    '/login?redirect='
  );
  const login = new URL(mock.redirect.mock.calls[0][0], issuer);
  const target = new URL(login.searchParams.get('redirect')!, issuer);
  expect(target.pathname).toBe('/oauth/authorize');
  expect(Object.fromEntries(target.searchParams)).toEqual(params);
});
async function decision(scope = 'trips:read') {
  const page = await Authorize({ searchParams: Promise.resolve({ ...params, scope }) });
  const form = page.props.children.find((child: { type: unknown }) => child.type === ConsentForm);
  return form.props.decide as (data: FormData) => Promise<void>;
}
it('requires explicit offline consent and cannot grant unrequested refresh access', async () => {
  const data = new FormData();
  data.set('decision', 'allow');
  const requested = 'trips:read offline_access';
  await expect((await decision(requested))(data)).rejects.toThrow(redirect_uri);
  data.set('offline_access', 'on');
  await expect((await decision(requested))(data)).rejects.toThrow(redirect_uri);
  await expect((await decision())(data)).rejects.toThrow(redirect_uri);
  expect(mock.approve.mock.calls.map((args) => args[2].requested)).toEqual([
    ['trips:read'],
    ['trips:read', 'offline_access'],
    ['trips:read'],
  ]);
});
it('binds consent to the session and origin and ignores submitted redirect and client overrides', async () => {
  const decide = await decision();
  const data = new FormData();
  data.set('decision', 'allow');
  data.set('redirect_uri', 'https://unregistered.example');
  data.set('client_id', 'another');
  mock.session.mockResolvedValueOnce({ userId: 'peer' });
  await expect(decide(data)).rejects.toThrow('not found');
  mock.origin.mockReturnValueOnce('https://unregistered.example');
  await expect(decide(data)).rejects.toThrow('not found');
  expect(mock.approve).not.toHaveBeenCalled();
  await expect(decide(data)).rejects.toThrow(redirect_uri);
  expect(mock.approve.mock.calls[0][2]).toMatchObject({
    clientId: 'demo',
    redirectUri: redirect_uri,
  });
  expect(new URL(mock.redirect.mock.calls[0][0]).searchParams.get('code')).toBe('code123');
});
it('returns access_denied without persisting a grant', async () => {
  const decide = await decision();
  const data = new FormData();
  data.set('decision', 'deny');
  await expect(decide(data)).rejects.toThrow('access_denied');
  expect(mock.approve).not.toHaveBeenCalled();
});

it('rejects a stale consent form after ten minutes or a password change', async () => {
  vi.useFakeTimers();
  const decide = await decision();
  const data = new FormData();
  data.set('decision', 'allow');
  mock.session.mockResolvedValueOnce({ userId: 'owner', authVersion: 1 });
  await expect(decide(data)).rejects.toThrow('not found');
  vi.advanceTimersByTime(600000);
  await expect(decide(data)).rejects.toThrow('not found');
  expect(mock.approve).not.toHaveBeenCalled();
});

it('shows only current trip names in settings and revokes the selected connection', async () => {
  mock.connections.mockResolvedValue([
    {
      _id: 'grant1',
      clientName: 'Demo',
      expiresAt: new Date(),
      lastUsedAt: new Date(),
      trips: [
        { tripId: '1', scopes: ['budget:read'] },
        { tripId: '2', scopes: ['itinerary:read'] },
      ],
    },
  ]);
  render(await Assistants());
  expect(mock.connections).toHaveBeenCalledWith({}, 'owner', 0);
  expect(screen.getByRole('heading', { name: 'Demo' })).toBeVisible();
  expect(screen.getByText('Ski')).toBeVisible();
  expect(screen.getByText(/budget/)).toBeVisible();
  expect(screen.getByText('unavailable')).toBeVisible();
  expect(screen.queryByText(/itinerary/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'revoke' }));
  await waitFor(() => expect(mock.revalidate).toHaveBeenCalledWith('/settings/assistants'));
  expect(mock.revokeGrant).toHaveBeenCalledWith({}, 'owner', 'grant1');
});
