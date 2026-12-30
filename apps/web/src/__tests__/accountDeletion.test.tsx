import type { ComponentProps, ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import DeleteAccountPage from '@/app/(app)/settings/delete-account/page';
import { PROTECTED_ROUTES, ROUTES } from '@/constants/routes';

const h = vi.hoisted(() => ({
  replace: vi.fn(),
  read: vi.fn(),
  remove: vi.fn(),
  local: vi.fn(),
  clear: vi.fn(),
  check: vi.fn(),
  logout: vi.fn(),
  online: true,
  owner: 'first' as string | null,
}));
vi.mock('@/actions/accountDeletion.actions', () => ({
  getAccountDeletionPreview: h.read,
  deleteAccount: h.remove,
}));
vi.mock('@/lib/webSession', () => ({ checkDeletionResult: h.check, logout: h.logout }));
vi.mock('@/lib/accountDeletionLocal', () => ({
  checkLocalDeletion: h.local,
  clearDeletedAccount: h.clear,
}));
vi.mock('@/components/providers/QueryProvider', () => ({
  useQueryPersistenceControls: () => ({ hasPausedMutations: () => false }),
}));
vi.mock('@/components/providers/PrivateScope', () => ({ useExpectedAccount: () => h.owner }));
vi.mock('@/hooks/useOnlineStatus', () => ({ useOnlineStatus: () => h.online }));
vi.mock('@/i18n/navigation', () => ({
  Link: (props: ComponentProps<'a'>) => <a {...props} />,
  useRouter: () => ({ push: vi.fn(), replace: h.replace }),
}));

const preview = { success: true, data: { username: 'tester', trips: [] } };
const trips = [
  { name: 'Tokyo', code: 'tokyo1', soleAdmin: true, archived: false },
  { name: 'Kyoto', code: 'kyoto2', soleAdmin: false, archived: true },
];
const blocked = { success: true, data: { username: 'tester', trips } };

beforeEach(() => {
  h.online = true;
  h.owner = 'first';
  h.read.mockResolvedValue(preview);
  h.local.mockResolvedValue('ready');
  h.check.mockResolvedValue('unconfirmed');
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

function openPage() {
  const client = new QueryClient();
  return render(<DeleteAccountPage />, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
}

async function confirmDeletion() {
  const submit = await screen.findByRole('button', { name: 'remove' });
  const field = screen.getByLabelText('current');
  const confirm = screen.getByRole('checkbox');
  expect(field).toHaveAttribute('autocomplete', 'current-password');
  expect(field).toHaveValue('');
  expect(confirm).not.toBeChecked();
  expect(submit).toBeDisabled();
  fireEvent.click(confirm);
  expect(submit).toBeDisabled();
  fireEvent.click(confirm);
  fireEvent.change(field, { target: { value: ' secret ' } });
  expect(submit).toBeDisabled();
  fireEvent.click(confirm);
  expect(submit).toBeEnabled();
  return submit;
}

it('links every remaining trip to its settings instead of offering deletion', async () => {
  expect(PROTECTED_ROUTES).toContain(ROUTES.SETTINGS_DELETE_ACCOUNT);
  h.read.mockResolvedValueOnce(blocked);
  openPage();
  for (const trip of trips) {
    expect(await screen.findByText(new RegExp(trip.name))).toBeVisible();
  }
  const links = screen.getAllByRole('link').map((link) => link.getAttribute('href'));
  expect(links).toEqual(
    expect.arrayContaining(trips.map((trip) => ROUTES.TRIP_SETTINGS(trip.code)))
  );
  expect(screen.queryByLabelText('current')).toBeNull();
  expect(screen.queryByRole('button', { name: 'remove' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'cancel' }));
  expect(h.replace).toHaveBeenCalledExactlyOnceWith(ROUTES.SETTINGS);
  expect(h.read).toHaveBeenCalledOnce();
  expect(h.remove).not.toHaveBeenCalled();
});

it('can cancel a fully confirmed form without submitting or retaining credentials', async () => {
  openPage();
  const submit = await confirmDeletion();
  const cancel = screen.getByRole('button', { name: 'cancel' });
  expect(cancel).toHaveAttribute('type', 'button');
  fireEvent.click(cancel);
  expect(h.replace).toHaveBeenCalledExactlyOnceWith(ROUTES.SETTINGS);
  // The transition to Settings can take time. The old form is already safe.
  expect(screen.getByLabelText('current')).toHaveValue('');
  expect(screen.getByRole('checkbox')).not.toBeChecked();
  expect(submit).toBeDisabled();
  expect(h.local).not.toHaveBeenCalled();
  expect(h.remove).not.toHaveBeenCalled();
  expect(h.clear).not.toHaveBeenCalled();
  expect(h.logout).not.toHaveBeenCalled();
});

it('checks credentials and confirmation once, clearing the password on refusal', async () => {
  const write = Promise.withResolvers<unknown>();
  h.remove.mockReturnValueOnce(write.promise);
  openPage();
  const submit = await confirmDeletion();
  expect(h.read).toHaveBeenCalledExactlyOnceWith('first');
  const form = submit.closest('form')!;
  fireEvent.click(submit);
  fireEvent.submit(form);
  await waitFor(() => expect(h.remove).toHaveBeenCalledOnce());
  const cancel = screen.getByRole('button', { name: 'cancel' });
  expect(cancel).toBeDisabled();
  fireEvent.click(cancel);
  expect(h.replace).not.toHaveBeenCalled();
  expect(h.local).toHaveBeenCalledWith('first');
  expect(h.remove).toHaveBeenCalledExactlyOnceWith(
    {
      current_password: ' secret ',
      confirmed: true,
      requestId: expect.stringMatching(/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i),
    },
    'first'
  );
  await act(async () =>
    write.resolve({ success: false, error: 'INVALID_CURRENT_PASSWORD', code: 'VALIDATION_ERROR' })
  );
  expect(screen.getByRole('alert')).toHaveTextContent('currentInvalid');
  expect(cancel).toBeEnabled();
  expect(screen.getByRole('checkbox')).not.toBeChecked();
  expect(screen.getByLabelText('current')).toHaveValue('');
  expect(screen.getByRole('button', { name: 'remove' })).toBeDisabled();
  expect(h.clear).not.toHaveBeenCalled();
});

it.each(['unknown', 'changed'])('refreshes only the preview after %s', async (kind) => {
  if (kind === 'unknown') h.remove.mockRejectedValueOnce(new Error('lost response'));
  else h.remove.mockResolvedValueOnce({ success: false, code: 'RESOURCE_CHANGED' });
  openPage();
  fireEvent.click(await confirmDeletion());
  expect(await screen.findByRole('alert')).toHaveTextContent(kind);
  expect(screen.queryByLabelText('current')).toBeNull();
  h.read.mockResolvedValueOnce(blocked);
  fireEvent.click(
    screen.getByRole('button', { name: kind === 'unknown' ? 'checkResult' : 'refresh' })
  );
  expect(await screen.findByText(/Tokyo/)).toBeVisible();
  if (kind === 'unknown') {
    expect(screen.queryByRole('button', { name: 'cancel' })).toBeNull();
    expect(screen.getByRole('button', { name: 'checkResult' })).toBeEnabled();
  } else {
    expect(screen.getByRole('button', { name: 'cancel' })).toBeEnabled();
  }
  expect(h.read).toHaveBeenCalledTimes(2);
  expect(h.remove).toHaveBeenCalledOnce();
  expect(h.clear).not.toHaveBeenCalled();
});

it('keeps checking the original request if the receipt is not available on the first read', async () => {
  h.remove.mockRejectedValueOnce(new Error('lost response'));
  h.check.mockResolvedValueOnce('unconfirmed').mockResolvedValueOnce('deleted');
  h.logout.mockReturnValueOnce(Promise.withResolvers<void>().promise);
  openPage();
  fireEvent.click(await confirmDeletion());
  const checkResult = () => screen.getByRole('button', { name: 'checkResult' });
  await screen.findByRole('alert');
  fireEvent.click(checkResult());
  expect(await screen.findByLabelText('current')).toHaveValue('');
  expect(screen.getByRole('alert')).toHaveTextContent('unknown');
  expect(screen.queryByRole('button', { name: 'cancel' })).toBeNull();
  expect(screen.getByRole('button', { name: 'remove' })).toBeDisabled();
  fireEvent.click(checkResult());
  await waitFor(() => expect(h.logout).toHaveBeenCalledWith('first'));
  const requestId = h.remove.mock.calls[0][0].requestId;
  expect(h.check.mock.calls).toEqual([
    ['first', requestId],
    ['first', requestId],
  ]);
  expect(h.remove).toHaveBeenCalledOnce();
  sessionStorage.removeItem('travel-budget:deletion');
});

it('avoids private reads while signed out or offline', () => {
  h.owner = null;
  const view = openPage();
  expect(screen.getByText('signedOut')).toBeVisible();
  h.owner = 'second';
  h.online = false;
  view.rerender(<DeleteAccountPage />);
  expect(screen.getByText('offline')).toBeVisible();
  expect(screen.queryByLabelText('current')).toBeNull();
  expect(h.read).not.toHaveBeenCalled();
  expect(h.remove).not.toHaveBeenCalled();
});

it('discards credentials and confirmation when switching accounts', async () => {
  const view = openPage();
  await confirmDeletion();
  const next = Promise.withResolvers<unknown>();
  h.read.mockReturnValueOnce(next.promise);
  h.owner = 'second';
  view.rerender(<DeleteAccountPage />);
  expect(screen.queryByLabelText('current')).toBeNull();
  await act(async () => next.resolve({ success: true, data: { username: 'other', trips: [] } }));
  expect(h.read).toHaveBeenLastCalledWith('second');
  expect(await screen.findByLabelText('current')).toHaveValue('');
  expect(screen.getByRole('checkbox')).not.toBeChecked();
  expect(h.remove).not.toHaveBeenCalled();
});

it.each(['pending', 'unavailable'])('keeps local work when storage is %s', async (state) => {
  h.local.mockResolvedValueOnce(state);
  openPage();
  fireEvent.click(await confirmDeletion());
  expect(await screen.findByRole('alert')).toHaveTextContent(state);
  expect(h.remove).not.toHaveBeenCalled();
  expect(h.clear).not.toHaveBeenCalled();
});

it('checks the original receipt after a lost response and never repeats the write', async () => {
  h.remove.mockRejectedValueOnce(new Error('lost response'));
  h.check.mockResolvedValueOnce('deleted');
  const finish = Promise.withResolvers<void>();
  h.logout.mockReturnValueOnce(finish.promise);
  openPage();
  fireEvent.click(await confirmDeletion());
  expect(await screen.findByRole('alert')).toHaveTextContent('unknown');
  expect(screen.queryByRole('button', { name: 'cancel' })).toBeNull();
  expect(h.clear).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'checkResult' }));
  await waitFor(() => expect(h.logout).toHaveBeenCalledWith('first'));
  expect(h.check).toHaveBeenCalledExactlyOnceWith('first', h.remove.mock.calls[0][0].requestId);
  expect(h.remove).toHaveBeenCalledOnce();
  expect(h.read).toHaveBeenCalledOnce();
  expect(h.clear).toHaveBeenCalledWith('first', expect.any(QueryClient));
  sessionStorage.removeItem('travel-budget:deletion');
});
