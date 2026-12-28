import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const h = vi.hoisted(() => ({ send: vi.fn(), confirm: vi.fn(), cancel: vi.fn(), read: vi.fn() }));
vi.mock('@/actions', () => ({
  requestEmailChange: h.send,
  confirmEmailChange: h.confirm,
  cancelEmailChange: h.cancel,
  getCurrentUser: h.read,
}));
vi.mock('next-intl', () => ({
  useLocale: () => 'en',
  useTranslations: () => (key: string) => key,
}));
import { EmailChangeSection } from '@/components/settings/EmailChangeSection';
const pending = { reference: 'issued', remainingMs: 900_000 };
beforeEach(() => {
  vi.resetAllMocks();
  h.send.mockResolvedValue({ success: true, data: { message: 'OK', pending } });
  h.confirm.mockResolvedValue({ success: true, data: { email: 'new@example.com' } });
  h.cancel.mockResolvedValue({ success: true, data: { message: 'OK' } });
});
afterEach(cleanup);
const fill = () =>
  fireEvent.change(screen.getByLabelText('email.title'), { target: { value: 'NEW@example.com' } });
it('double clicking sends once; target-bound confirmation uses server email then clears code', async () => {
  const changed = vi.fn();
  let finish!: (result: unknown) => void;
  h.send.mockImplementationOnce(
    () =>
      new Promise((r) => {
        finish = r;
      })
  );
  render(
    <EmailChangeSection accountId="alice" currentEmail="old@example.com" onCurrent={changed} />
  );
  fill();
  fireEvent.click(screen.getByRole('button', { name: 'email.sendCode' }));
  fireEvent.click(screen.getByRole('button', { name: 'email.sendCode' }));
  expect(h.send).toHaveBeenCalledOnce();
  finish({ success: true, data: { message: 'OK', pending } });
  await screen.findByLabelText('email.code');
  expect(screen.getByText('email.cancel')).toBeEnabled();
  fireEvent.change(screen.getByLabelText('email.code'), { target: { value: '012345' } });
  fireEvent.click(screen.getByRole('button', { name: 'email.verifyButton' }));
  await waitFor(() => expect(changed).toHaveBeenCalledWith('new@example.com'));
  expect(screen.queryByText('email.cancel')).toBeNull();
  expect(h.confirm).toHaveBeenCalledWith({ new_email: 'new@example.com', code: '012345' }, 'alice');
});
it('a send limit permits verification and cancellation, but never cancels an in-flight confirmation', async () => {
  const send = Promise.withResolvers<unknown>();
  const confirm = Promise.withResolvers<unknown>();
  h.send.mockReturnValueOnce(send.promise);
  h.confirm.mockReturnValueOnce(confirm.promise);
  render(
    <EmailChangeSection
      initialPending={pending}
      accountId="alice"
      currentEmail="old@example.com"
      onCurrent={vi.fn()}
    />
  );
  fill();
  fireEvent.click(screen.getByRole('button', { name: 'email.sendCode' }));
  const cancel = () => screen.getByRole('button', { name: 'email.cancel' });
  expect(cancel()).toBeDisabled();
  send.resolve({ success: false, code: 'RATE_LIMITED', error: 'RATE_LIMITED', retryAfter: 120 });
  // The send button is disabled both during the request and during cooldown.
  // Wait for the actual response before checking the independent actions.
  await screen.findByText('email.rateLimited');
  expect(screen.getByRole('button', { name: 'email.sendCode' })).toBeDisabled();
  expect(cancel()).toBeEnabled();
  fireEvent.click(screen.getByText('email.haveCode'));
  expect(screen.getByText('email.resend')).toBeDisabled();
  fireEvent.change(screen.getByLabelText('email.code'), { target: { value: '012345' } });
  fireEvent.click(screen.getByText('email.verifyButton'));
  expect(h.confirm).toHaveBeenCalledExactlyOnceWith(
    { new_email: 'new@example.com', code: '012345' },
    'alice'
  );
  expect(cancel()).toBeDisabled();
  fireEvent.click(cancel());
  expect(h.cancel).not.toHaveBeenCalled();
  confirm.resolve({ success: false, code: 'VALIDATION_ERROR', error: 'EMAIL_APPROVAL_REQUIRED' });
  await screen.findByText('email.approvalRequired');
  expect(cancel()).toBeEnabled();
  fireEvent.click(cancel());
  await screen.findByText('email.cancelled');
  expect(h.cancel).toHaveBeenCalledExactlyOnceWith('alice', 'issued');
  expect(h.send).toHaveBeenCalledOnce();
});
it('counts down confirmation independently and never replays a code when the wait ends', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
  try {
    h.confirm.mockResolvedValueOnce({
      success: false,
      code: 'RATE_LIMITED',
      error: 'RATE_LIMITED',
      retryAfter: 3,
    });
    render(
      <EmailChangeSection accountId="alice" currentEmail="old@example.com" onCurrent={vi.fn()} />
    );
    fill();
    fireEvent.click(screen.getByText('email.haveCode'));
    const code = screen.getByLabelText('email.code');
    const confirm = screen.getByText('email.verifyButton');
    const resend = screen.getByText('email.resend');
    fireEvent.change(code, { target: { value: '012345' } });
    await act(async () => {
      fireEvent.click(confirm);
    });
    expect(screen.getByText('email.verifyWait')).toBeInTheDocument();
    expect(resend).toBeEnabled();
    expect(code).toHaveValue('');
    await act(async () => {
      fireEvent.click(resend);
    });
    fireEvent.change(code, { target: { value: '002345' } });
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(confirm).toBeDisabled();
    expect(resend).toBeDisabled();
    fireEvent.submit(code.closest('form')!);
    expect(h.confirm).toHaveBeenCalledOnce();
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(screen.queryByText('email.verifyWait')).toBeNull();
    expect(screen.getByText('email.resendWait')).toBeInTheDocument();
    expect(confirm).toBeEnabled();
    expect(h.confirm).toHaveBeenCalledOnce();
    expect(h.send).toHaveBeenCalledOnce();
  } finally {
    cleanup();
    vi.useRealTimers();
  }
});

it('unknown send freezes writes, displays no private exception; explicit profile read allows a user decision', async () => {
  h.send.mockRejectedValue(new Error('private code 123456'));
  h.read.mockResolvedValue({
    success: true,
    data: { id: 'alice', email: 'old@example.com', pendingEmailChange: pending },
  });
  render(
    <EmailChangeSection accountId="alice" currentEmail="old@example.com" onCurrent={vi.fn()} />
  );
  fill();
  fireEvent.click(screen.getByRole('button', { name: 'email.sendCode' }));
  await screen.findByText('email.unknown');
  expect(screen.getByLabelText('email.title')).toBeDisabled();
  expect(screen.queryByText('private code 123456')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'email.readCurrent' }));
  await screen.findByText('email.currentRead');
  expect(h.send).toHaveBeenCalledOnce();
  expect(screen.getByLabelText('email.code')).toHaveValue('');
  expect(h.read).toHaveBeenCalledExactlyOnceWith('alice', true);
  expect(screen.getByText('email.cancel')).toBeEnabled();
});
it('failed delivery displays the shared refusal and never marks a code as sent', async () => {
  h.send.mockResolvedValue({
    success: false,
    code: 'VALIDATION_ERROR',
    error: 'EMAIL_DELIVERY_FAILED',
  });
  render(
    <EmailChangeSection accountId="alice" currentEmail="old@example.com" onCurrent={vi.fn()} />
  );
  fill();
  fireEvent.click(screen.getByRole('button', { name: 'email.sendCode' }));
  await screen.findByText('email.deliveryFailed');
  expect(screen.queryByLabelText('email.code')).toBeNull();
  expect(screen.getByLabelText('email.title')).not.toBeDisabled();
});

it('does not offer cancellation for an empty form, manual code entry or a failed first send', async () => {
  h.send.mockResolvedValueOnce({ success: false, error: 'RATE_LIMITED', code: 'RATE_LIMITED' });
  render(
    <EmailChangeSection accountId="alice" currentEmail="old@example.com" onCurrent={vi.fn()} />
  );
  expect(screen.queryByText('email.cancel')).toBeNull();
  fill();
  fireEvent.click(screen.getByText('email.haveCode'));
  expect(screen.queryByText('email.cancel')).toBeNull();
  fireEvent.click(screen.getByText('email.editAddress'));
  expect(screen.getByLabelText('email.title')).toBeEnabled();
  fireEvent.click(screen.getByText('email.sendCode'));
  await screen.findByText('email.rateLimited');
  expect(screen.queryByText('email.cancel')).toBeNull();
  expect(h.cancel).not.toHaveBeenCalled();
});

it('removes the cancellation action on expiry without automatically sending anything', () => {
  vi.useFakeTimers();
  try {
    render(
      <EmailChangeSection
        initialPending={pending}
        accountId="alice"
        currentEmail="old@example.com"
        onCurrent={vi.fn()}
      />
    );
    expect(screen.getByText('email.pending')).toBeVisible();
    act(() => vi.advanceTimersByTime(pending.remainingMs));
    expect(screen.queryByText('email.cancel')).toBeNull();
    expect(screen.queryByText('email.pending')).toBeNull();
    expect(h.cancel).not.toHaveBeenCalled();
    expect(h.send).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

it.each([null, { ...pending, reference: 'newer' }])(
  'retires a stale cancellation on return without adopting an unseen request (%j)',
  async (next) => {
    h.read.mockResolvedValueOnce({
      success: true,
      data: { id: 'alice', email: 'old@example.com', pendingEmailChange: next },
    });
    render(
      <EmailChangeSection
        accountId="alice"
        currentEmail="old@example.com"
        initialPending={pending}
        onCurrent={vi.fn()}
      />
    );
    expect(screen.getByText('email.cancel')).toBeEnabled();
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(h.read).toHaveBeenCalledExactlyOnceWith('alice', true);
    expect(screen.queryByText('email.cancel')).toBeNull();
    expect(screen.getByText('email.stale')).toBeVisible();
    expect(screen.getByText('email.readCurrent')).toBeEnabled();
    expect(h.cancel).not.toHaveBeenCalled();
    expect(h.send).not.toHaveBeenCalled();
    expect(h.confirm).not.toHaveBeenCalled();
  }
);

it('keeps the unsent code after mailbox approval and makes no read with no pending change', async () => {
  const view = render(
    <EmailChangeSection accountId="alice" currentEmail="old@example.com" onCurrent={vi.fn()} />
  );
  fireEvent(document, new Event('visibilitychange'));
  expect(h.read).not.toHaveBeenCalled();
  fill();
  fireEvent.click(screen.getByText('email.sendCode'));
  const field = await screen.findByLabelText('email.code');
  fireEvent.change(field, { target: { value: '123456' } });
  h.read.mockResolvedValueOnce({
    success: true,
    data: { id: 'alice', email: 'old@example.com', pendingEmailChange: pending },
  });
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
  expect(h.read).toHaveBeenCalledOnce();
  expect(field).toHaveValue('123456');
  expect(screen.getByText('email.cancel')).toBeEnabled();
  expect(h.confirm).not.toHaveBeenCalled();
  view.unmount();
  fireEvent(document, new Event('visibilitychange'));
  expect(h.read).toHaveBeenCalledOnce();
});

it('does not replace a successful resend with a late read of the previous request', async () => {
  const old = Promise.withResolvers<unknown>();
  h.read.mockReturnValueOnce(old.promise);
  render(
    <EmailChangeSection
      accountId="alice"
      currentEmail="old@example.com"
      initialPending={{ ...pending, reference: 'old' }}
      onCurrent={vi.fn()}
    />
  );
  fill();
  fireEvent(document, new Event('visibilitychange'));
  expect(h.read).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByText('email.sendCode'));
  await screen.findByLabelText('email.code');
  await act(async () =>
    old.resolve({
      success: true,
      data: { id: 'alice', email: 'old@example.com', pendingEmailChange: null },
    })
  );
  fireEvent.click(screen.getByText('email.cancel'));
  await screen.findByText('email.cancelled');
  expect(h.cancel).toHaveBeenCalledExactlyOnceWith('alice', 'issued');
  expect(h.send).toHaveBeenCalledOnce();
});

it('a fresh empty form can explicitly cancel server codes after losing local form state', async () => {
  render(
    <EmailChangeSection
      initialPending={pending}
      accountId="alice"
      currentEmail="old@example.com"
      onCurrent={vi.fn()}
    />
  );
  fireEvent.click(screen.getByRole('button', { name: 'email.cancel' }));
  await screen.findByText('email.cancelled');
  expect(h.cancel).toHaveBeenCalledOnce();
  expect(screen.queryByText('email.cancel')).toBeNull();
  expect(h.send).not.toHaveBeenCalled();
});

it('only offers a profile read on uncertainty, refuses cross-account reads and clears a completed target', async () => {
  const changed = vi.fn();
  h.confirm.mockRejectedValueOnce(new Error('lost response'));
  h.read
    .mockResolvedValueOnce({ success: true, data: { id: 'bob', email: 'other@example.com' } })
    .mockResolvedValueOnce({ success: true, data: { id: 'alice', email: 'new@example.com' } });
  render(
    <EmailChangeSection accountId="alice" currentEmail="old@example.com" onCurrent={changed} />
  );
  expect(screen.queryByText('email.readCurrent')).toBeNull();
  fill();
  fireEvent.click(screen.getByText('email.haveCode'));
  fireEvent.change(screen.getByLabelText('email.code'), { target: { value: '012345' } });
  fireEvent.click(screen.getByText('email.verifyButton'));
  fireEvent.click(await screen.findByText('email.readCurrent'));
  await screen.findByText('email.error');
  expect(changed).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('email.readCurrent'));
  await screen.findByText('email.currentRead');
  expect(changed).toHaveBeenCalledWith('new@example.com');
  expect(screen.queryByLabelText('email.code')).toBeNull();
  expect(h.send).not.toHaveBeenCalled();
  expect(h.confirm).toHaveBeenCalledOnce();
});

it('explains pending approval without treating a normal resend cooldown as an error or replaying', async () => {
  h.confirm.mockResolvedValueOnce({
    success: false,
    code: 'VALIDATION_ERROR',
    error: 'EMAIL_APPROVAL_REQUIRED',
  });
  render(
    <EmailChangeSection accountId="alice" currentEmail="old@example.com" onCurrent={vi.fn()} />
  );
  fill();
  fireEvent.click(screen.getByText('email.sendCode'));
  await screen.findByText('email.resendWait');
  expect(screen.queryByText('email.rateLimited')).toBeNull();
  fireEvent.change(screen.getByLabelText('email.code'), { target: { value: '012345' } });
  fireEvent.click(screen.getByText('email.verifyButton'));
  await screen.findByText('email.approvalRequired');
  expect(screen.getByLabelText('email.code')).toHaveValue('');
  expect(screen.getByLabelText('email.title')).toHaveValue('new@example.com');
  expect(h.send).toHaveBeenCalledOnce();
  expect(h.confirm).toHaveBeenCalledOnce();
});
