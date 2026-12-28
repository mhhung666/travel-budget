import { type ComponentProps } from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import SessionsPage from '@/app/(app)/settings/sessions/page';
import { PROTECTED_ROUTES, ROUTES } from '@/constants/routes';

const h = vi.hoisted(() => ({ list: vi.fn(), revoke: vi.fn(), online: true, owner: 'original' }));
vi.mock('@/actions/session.actions', () => ({
  listAccountSessions: h.list,
  revokeAccountSession: h.revoke,
}));
vi.mock('@/components/providers/PrivateScope', () => ({ useExpectedAccount: () => h.owner }));
vi.mock('@/hooks/useOnlineStatus', () => ({ useOnlineStatus: () => h.online }));
vi.mock('@/i18n/navigation', () => ({
  Link: (props: ComponentProps<'a'>) => <a {...props} />,
  useRouter: () => ({ push: vi.fn() }),
}));
const current = {
  kind: 'web',
  device: 'Safari · iOS',
  handle: null,
  createdAt: '2026-12-01T00:00:00Z',
  expiresAt: '2026-12-08T00:00:00Z',
};
const other = { ...current, kind: 'app', device: null, handle: 'opaque' };
const logins = { success: true, data: [current, other] };
beforeEach(() => {
  h.online = true;
  h.owner = 'original';
  h.list.mockResolvedValue(logins);
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  vi.useRealTimers();
});

async function open() {
  fireEvent.click(await screen.findByRole('button', { name: 'revokeLabel' }));
  const dialog = within(screen.getByRole('alertdialog'));
  const field = dialog.getByLabelText('current');
  const submit = dialog.getByRole('button', { name: 'revoke' });
  expect(submit).toBeDisabled();
  expect(field).toHaveValue('');
  expect(field).toHaveAttribute('autocomplete', 'current-password');
  fireEvent.change(field, { target: { value: 'secret' } });
  return { field, submit, dialog };
}
it('only offers revocation for other devices and clears the password on cancel', async () => {
  expect(PROTECTED_ROUTES).toContain(ROUTES.SETTINGS_SESSIONS);
  render(<SessionsPage />);
  expect(await screen.findByText('Safari · iOS')).toBeVisible();
  expect(h.list).toHaveBeenCalledExactlyOnceWith('original');
  expect(screen.getAllByRole('listitem')).toHaveLength(2);
  expect(within(screen.getAllByRole('listitem')[0]).queryByRole('button')).toBeNull();
  const { dialog } = await open();
  fireEvent.click(dialog.getByRole('button', { name: 'cancel' }));
  expect(h.revoke).not.toHaveBeenCalled();
  const next = await open();
  let finish!: (reply: unknown) => void;
  h.revoke.mockReturnValueOnce(
    new Promise((done) => {
      finish = done;
    })
  );
  fireEvent.click(next.submit);
  fireEvent.submit(next.submit.closest('form')!);
  expect(next.field).toHaveValue('');
  expect(h.revoke).toHaveBeenCalledExactlyOnceWith(
    { handle: 'opaque', current_password: 'secret' },
    'original'
  );
  await act(async () => finish({ success: true, data: [current] }));
  expect(screen.getByText('success')).toBeVisible();
  expect(screen.queryByRole('alertdialog')).toBeNull();
  expect(screen.getAllByRole('listitem')).toHaveLength(1);
});

it.each(['unknown', 'changed', 'signedOut'])(
  'hides obsolete logins and never repeats a write after %s',
  async (kind) => {
    render(<SessionsPage />);
    const { submit } = await open();
    if (kind === 'unknown') h.revoke.mockRejectedValueOnce(new Error('lost response'));
    else
      h.revoke.mockResolvedValueOnce({
        success: false,
        code: kind === 'changed' ? 'RESOURCE_CHANGED' : 'UNAUTHORIZED',
      });
    fireEvent.click(submit);
    expect(await screen.findByRole('alert')).toHaveTextContent(kind);
    expect(screen.queryByRole('list')).toBeNull();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    if (kind === 'signedOut')
      expect(screen.getByRole('link')).toHaveAttribute('href', ROUTES.LOGIN);
    else {
      h.list.mockResolvedValueOnce({ success: true, data: [current] });
      fireEvent.click(screen.getByText('refresh'));
      expect(await screen.findByText('Safari · iOS')).toBeVisible();
      expect(h.list).toHaveBeenCalledTimes(2);
    }
    expect(h.revoke).toHaveBeenCalledOnce();
  }
);

it('forces a new password after a refusal and observes the server cooldown', async () => {
  render(<SessionsPage />);
  const { submit, field } = await open();
  h.revoke.mockResolvedValueOnce({
    success: false,
    error: 'INVALID_CURRENT_PASSWORD',
    code: 'VALIDATION_ERROR',
  });
  fireEvent.click(submit);
  expect(await screen.findByRole('alert')).toHaveTextContent('currentInvalid');
  expect(field).toHaveValue('');
  vi.useFakeTimers();
  h.revoke.mockResolvedValueOnce({ success: false, code: 'RATE_LIMITED', retryAfter: 2 });
  fireEvent.change(field, { target: { value: 'wrong' } });
  await act(async () => fireEvent.click(submit));
  expect(screen.getByText('limited')).toBeVisible();
  fireEvent.change(field, { target: { value: 'new' } });
  expect(submit).toBeDisabled();
  act(() => vi.advanceTimersByTime(2000));
  expect(submit).toBeEnabled();
  expect(h.revoke).toHaveBeenCalledTimes(2);
});

it('rejects a late read while the document is hidden and reloads once on history restore', async () => {
  const old = Promise.withResolvers<unknown>();
  h.list.mockReturnValueOnce(old.promise).mockResolvedValueOnce({ success: true, data: [current] });
  render(<SessionsPage />);
  fireEvent(window, new PageTransitionEvent('pagehide', { persisted: true }));
  await act(async () => old.resolve(logins));
  expect(screen.queryByRole('list')).toBeNull();
  fireEvent(window, new PageTransitionEvent('pageshow', { persisted: true }));
  await screen.findByText('Safari · iOS');
  expect(screen.getAllByRole('listitem')).toHaveLength(1);
  expect(h.list).toHaveBeenCalledTimes(2);
});

it('does not restore rows or replay a pending revocation after the session has ended', async () => {
  const write = Promise.withResolvers<unknown>();
  h.revoke.mockReturnValueOnce(write.promise);
  render(<SessionsPage />);
  const { submit } = await open();
  fireEvent.click(submit);
  fireEvent(window, new PageTransitionEvent('pagehide', { persisted: true }));
  expect(screen.queryByRole('alertdialog')).toBeNull();
  expect(screen.queryByRole('list')).toBeNull();
  const resumed = Promise.withResolvers<unknown>();
  h.list.mockReturnValueOnce(resumed.promise);
  fireEvent(window, new PageTransitionEvent('pageshow', { persisted: true }));
  await act(async () => write.resolve({ success: true, data: [current] }));
  expect(screen.queryByRole('list')).toBeNull();
  expect(screen.queryByText('success')).toBeNull();
  await act(async () => resumed.resolve({ success: false, code: 'UNAUTHORIZED' }));
  expect(screen.getByText('signedOut')).toBeVisible();
  expect(screen.queryByText('success')).toBeNull();
  expect(screen.queryByRole('list')).toBeNull();
  expect(h.revoke).toHaveBeenCalledOnce();
});

it('drops private details and the form offline and reads the new account before showing rows', async () => {
  const view = render(<SessionsPage />);
  await open();
  h.online = false;
  view.rerender(<SessionsPage />);
  expect(screen.queryByRole('alertdialog')).toBeNull();
  expect(screen.queryByRole('list')).toBeNull();
  expect(screen.getByText('offline')).toBeVisible();
  h.online = true;
  h.owner = 'second';
  h.list.mockRejectedValueOnce(new Error('down'));
  view.rerender(<SessionsPage />);
  expect(await screen.findByText('failed')).toBeVisible();
  expect(h.list).toHaveBeenLastCalledWith('second');
  expect(screen.queryByText('Safari · iOS')).toBeNull();
});
