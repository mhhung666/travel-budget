import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { LeaveTrip } from '@/components/trips/detail/LeaveTrip';
import { ROUTES } from '@/constants/routes';

const h = vi.hoisted(() => ({
  read: vi.fn(),
  write: vi.fn(),
  local: vi.fn(),
  paused: vi.fn(),
  retire: vi.fn(),
  tickets: vi.fn(),
  cache: vi.fn(),
  snapshot: vi.fn(),
  online: true,
}));
vi.mock('@/actions/leaveTrip.actions', () => ({ previewLeaveTrip: h.read, leaveTrip: h.write }));
vi.mock('@/components/providers/PrivateScope', () => ({ useExpectedAccount: () => 'me' }));
vi.mock('@/components/providers/QueryProvider', () => ({
  useQueryPersistenceControls: () => ({ hasPausedMutations: h.paused }),
}));
vi.mock('@/hooks/useOnlineStatus', () => ({ useOnlineStatus: () => h.online }));
vi.mock('@/lib/accountDeletionLocal', () => ({ checkLocalDeletion: h.local }));
vi.mock('@/lib/sessionChange', () => ({
  checkTabAccount: (result: unknown) => result,
  retireSessionDocuments: h.retire,
}));
vi.mock('@/lib/ticketStorage', () => ({ forgetTripTickets: h.tickets }));
vi.mock('@/lib/sessionCaches', () => ({ clearSessionResponseCaches: h.cache }));
vi.mock('@/lib/queryPersister', () => ({ getQueryPersistKey: (scope: string) => scope }));
vi.mock('idb-keyval', () => ({ update: h.snapshot }));

const preview = { name: 'Tokyo', canLeave: true, accessRevision: 'latest' };
beforeEach(() => {
  h.online = true;
  h.read.mockResolvedValue({ success: true, data: preview });
  h.local.mockResolvedValue('ready');
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

function show(admin = false, virtual = false) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <LeaveTrip
        tripId="travel12"
        isAdmin={admin}
        members={[
          { id: 'me', role: admin ? 'admin' : 'member' },
          { id: 'other', role: 'admin', is_virtual: virtual },
        ]}
      />
    </QueryClientProvider>
  );
  return screen.getByRole('button', { name: 'action' });
}

async function open(trigger: HTMLElement) {
  fireEvent.click(trigger);
  return within(screen.getByRole('alertdialog')).findByRole('button', { name: 'action' });
}

it('requires a different real administrator and disables leaving offline', () => {
  expect(show(true, true)).toBeDisabled();
  expect(screen.getByText('blocked')).toBeVisible();
  cleanup();
  h.online = false;
  expect(show()).toBeDisabled();
  expect(screen.getByText('offline')).toBeVisible();
  expect(h.read).not.toHaveBeenCalled();
});

it('respects a newer membership check and never writes on cancel', async () => {
  const trigger = show(true);
  await open(trigger);
  expect(h.read).toHaveBeenCalledExactlyOnceWith('travel12', 'me');
  fireEvent.click(screen.getByRole('button', { name: 'cancel' }));
  h.read.mockResolvedValueOnce({ success: true, data: { ...preview, canLeave: false } });
  fireEvent.click(trigger);
  expect(await screen.findByText('blocked')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'action' })).toBeNull();
  expect(h.write).not.toHaveBeenCalled();
});

it.each(['pending', 'unavailable', 'paused'])('keeps unsynced work safe (%s)', async (state) => {
  if (state === 'paused') h.paused.mockReturnValue(true);
  else h.local.mockResolvedValue(state);
  fireEvent.click(await open(show()));
  expect(await screen.findByRole('alert')).toHaveTextContent('unsynced');
  expect(h.write).not.toHaveBeenCalled();
});

it.each(['failed', 'changed'])('refreshes only the confirmation after %s', async (error) => {
  if (error === 'failed') h.write.mockRejectedValueOnce(new Error('lost reply'));
  else h.write.mockResolvedValueOnce({ success: false, code: 'RESOURCE_CHANGED' });
  const confirm = await open(show());
  expect(h.write).not.toHaveBeenCalled();
  fireEvent.click(confirm);
  expect(await screen.findByRole('alert')).toHaveTextContent(error);
  expect(h.write).toHaveBeenCalledExactlyOnceWith('travel12', 'latest', expect.any(String), 'me');
  fireEvent.click(screen.getByRole('button', { name: 'refresh' }));
  expect(await screen.findByText('effect')).toBeVisible();
  expect(h.read).toHaveBeenCalledTimes(2);
  expect(h.write).toHaveBeenCalledOnce();
  expect(h.retire).not.toHaveBeenCalled();
});

it('retires stale pages and clears private reads without discarding queued mutations', async () => {
  h.write.mockResolvedValue({ success: true, data: null });
  const confirm = await open(show());
  const replace = vi.fn();
  const existing = window;
  vi.stubGlobal(
    'window',
    new Proxy(existing, {
      get: (target, key) => (key === 'location' ? { replace } : Reflect.get(target, key, target)),
    })
  );
  fireEvent.click(confirm);
  await waitFor(() => expect(replace).toHaveBeenCalledWith(ROUTES.TRIPS));
  expect(h.retire).toHaveBeenCalledOnce();
  expect(h.cache).toHaveBeenCalledOnce();
  expect(h.tickets).toHaveBeenCalledExactlyOnceWith('travel12', 'user:me');
  const [key, clear] = h.snapshot.mock.calls[0];
  expect(key).toBe('user:me');
  const saved = { clientState: { queries: ['private'], mutations: ['queued'] } };
  expect(JSON.parse(clear(JSON.stringify(saved))).clientState).toEqual({
    queries: [],
    mutations: ['queued'],
  });
});
