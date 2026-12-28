import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { PropsWithChildren } from 'react';
const mocks = vi.hoisted(() => ({
  register: vi.fn(),
  login: vi.fn(),
  request: vi.fn(),
  confirm: vi.fn(),
}));
vi.mock('@/lib/webSession', () => ({ login: mocks.login, register: mocks.register }));
vi.mock('@/actions', () => ({
  requestPasswordReset: mocks.request,
  resetPassword: mocks.confirm,
}));
vi.mock('next-intl', () => ({
  useLocale: () => 'zh',
  useTranslations: () => (key: string, args?: Record<string, unknown>) =>
    key + (args ? JSON.stringify(args) : ''),
}));
vi.mock('@/i18n/navigation', () => ({
  Link: ({ children }: PropsWithChildren) => <span>{children}</span>,
}));
vi.mock('@/lib/productEvents', () => ({ trackProductEvent: vi.fn() }));
vi.mock('@/components/ui/dialog', () => {
  const Box = ({ children }: PropsWithChildren) => <div>{children}</div>;
  return {
    Dialog: ({ children, open }: PropsWithChildren<{ open: boolean }>) =>
      open ? <div>{children}</div> : null,
    DialogContent: Box,
    DialogDescription: Box,
    DialogFooter: Box,
    DialogHeader: Box,
    DialogTitle: Box,
  };
});
import LoginForm from '@/components/login/LoginForm';
import ForgotPasswordModal from '@/components/login/ForgotPasswordModal';
beforeEach(() => {
  vi.resetAllMocks();
});
afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});
function registerWith(password: string) {
  render(<LoginForm redirectTo="/#joined" />);
  fireEvent.mouseDown(screen.getByRole('tab', { name: 'register.registerButton' }), {
    button: 0,
    ctrlKey: false,
  });
  fireEvent.change(screen.getByLabelText('login.username'), { target: { value: 'tester' } });
  fireEvent.change(screen.getByLabelText('register.displayName'), { target: { value: 'Name' } });
  fireEvent.change(screen.getByLabelText('register.email'), {
    target: { value: 'test@example.com' },
  });
  fireEvent.change(screen.getByLabelText('login.password'), { target: { value: password } });
  fireEvent.submit(screen.getByLabelText('login.password').closest('form')!);
}

it('Web registration blocks a password beyond 72 UTF-8 bytes with localized help', () => {
  registerWith('中'.repeat(25));
  expect(mocks.register).not.toHaveBeenCalled();
  expect(screen.getByRole('alert')).toHaveTextContent('register.passwordHelp');
});

it('keeps the invitation and asks for sign-in once when the account exists without a session', async () => {
  mocks.register.mockResolvedValueOnce({ success: true, data: 'loginRequired' });
  mocks.login.mockResolvedValueOnce({ success: true, data: null });
  registerWith('Password123!');
  expect(await screen.findByRole('alert')).toHaveTextContent('register.loginRequired');
  expect(window.location.hash).toBe('');
  expect(screen.getByLabelText('login.username')).toHaveValue('tester');
  const password = screen.getByLabelText('login.password');
  expect(password).toHaveValue('');
  expect(mocks.login).not.toHaveBeenCalled();
  fireEvent.change(password, { target: { value: 'Password123!' } });
  fireEvent.submit(password.closest('form')!);
  await waitFor(() => expect(window.location.hash).toBe('#joined'));
  expect(mocks.login).toHaveBeenCalledOnce();
  expect(mocks.register).toHaveBeenCalledOnce();
});

it.each([
  ['CONFLICT', 'register.conflict'],
  ['RATE_LIMITED', 'register.rateLimited{"seconds":37}'],
  ['INTERNAL_ERROR', 'register.error'],
])('localizes registration errors without showing raw messages (%s)', async (code, message) => {
  mocks.register.mockResolvedValueOnce({ success: false, code, retryAfter: 37, error: 'raw' });
  registerWith('Password123!');
  expect(await screen.findByRole('alert')).toHaveTextContent(message);
  expect(window.location.hash).toBe('');
});

it('does not enforce the new minimum on login or move the old password into registration', () => {
  render(<LoginForm />);
  const password = screen.getByLabelText('login.password');
  expect(password).not.toHaveAttribute('minlength');
  fireEvent.change(password, { target: { value: 'old123' } });
  fireEvent.click(document.querySelector('button[aria-controls="password"]')!);
  expect(password).toHaveAttribute('type', 'text');
  fireEvent.mouseDown(screen.getByRole('tab', { name: 'register.registerButton' }), {
    button: 0,
    ctrlKey: false,
  });
  const fresh = screen.getByLabelText('login.password');
  expect(fresh).toHaveAttribute('minlength', '12');
  expect(fresh).toHaveAttribute('autocomplete', 'new-password');
  expect(fresh).toHaveAttribute('type', 'password');
  expect(fresh).toHaveValue('');
  expect(mocks.login).not.toHaveBeenCalled();
  expect(mocks.register).not.toHaveBeenCalled();
});

it('keeps failed logins retryable and navigates only on success', async () => {
  mocks.login
    .mockResolvedValueOnce({ success: false, code: 'UNAUTHORIZED', error: 'UNAUTHORIZED' })
    .mockResolvedValueOnce({ success: true, data: null });
  render(<LoginForm redirectTo="/#joined" />);
  const password = screen.getByLabelText('login.password');
  fireEvent.change(screen.getByLabelText('login.username'), { target: { value: 'tester' } });
  fireEvent.change(password, { target: { value: 'Password123!' } });
  const form = password.closest('form')!;
  fireEvent.submit(form);
  expect(await screen.findByRole('alert')).toHaveTextContent('login.invalidCredentials');
  expect(window.location.hash).toBe('');
  fireEvent.submit(form);
  fireEvent.submit(form);
  await waitFor(() => expect(window.location.hash).toBe('#joined'));
  expect(mocks.login).toHaveBeenCalledTimes(2);
  expect(form.querySelector('button[type=submit]')).toBeDisabled();
});

it('Web reset preserves leading-zero codes and blocks oversized new passwords before sending', async () => {
  mocks.request.mockResolvedValue({ success: true, data: { message: 'OK' } });
  render(<ForgotPasswordModal open onClose={() => {}} />);
  fireEvent.change(screen.getByLabelText('forgotPassword.email'), {
    target: { value: 'test@example.com' },
  });
  fireEvent.submit(screen.getByLabelText('forgotPassword.email').closest('form')!);
  const code = await screen.findByLabelText('forgotPassword.code');
  fireEvent.change(code, { target: { value: '000007' } });
  fireEvent.change(screen.getByLabelText('forgotPassword.newPassword'), {
    target: { value: '中'.repeat(25) },
  });
  fireEvent.submit(code.closest('form')!);
  expect(mocks.confirm).not.toHaveBeenCalled();
  expect(screen.getByRole('alert')).toHaveTextContent('register.passwordHelp');
  mocks.confirm.mockResolvedValue({
    success: false,
    error: 'INVALID_CODE',
    code: 'VALIDATION_ERROR',
  });
  fireEvent.change(screen.getByLabelText('forgotPassword.newPassword'), {
    target: { value: ' NewPassPhrase ' },
  });
  fireEvent.submit(code.closest('form')!);
  expect(mocks.confirm).toHaveBeenCalledWith({
    email: 'test@example.com',
    code: '000007',
    new_password: ' NewPassPhrase ',
  });
  expect(await screen.findByText('forgotPassword.invalidCode')).toBeInTheDocument();
});
it('Web reset request displays shared limit seconds instead of the raw error token', async () => {
  mocks.request.mockResolvedValue({
    success: false,
    error: 'RATE_LIMITED',
    code: 'RATE_LIMITED',
    retryAfter: 57,
  });
  render(<ForgotPasswordModal open onClose={() => {}} />);
  fireEvent.change(screen.getByLabelText('forgotPassword.email'), {
    target: { value: 'test@example.com' },
  });
  fireEvent.submit(screen.getByLabelText('forgotPassword.email').closest('form')!);
  expect(await screen.findByText('forgotPassword.rateLimited{"seconds":57}')).toBeInTheDocument();

  fireEvent.click(screen.getByText('forgotPassword.haveCode'));
  expect(screen.getByLabelText('forgotPassword.code')).toHaveFocus();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(mocks.request).toHaveBeenCalledOnce();
});

it('resumes a reset without sending mail and clears both secrets when editing the address', async () => {
  render(<ForgotPasswordModal open onClose={() => {}} />);
  const email = screen.getByLabelText('forgotPassword.email');
  const resume = screen.getByText('forgotPassword.haveCode');
  expect(resume).toBeDisabled();
  fireEvent.change(email, { target: { value: 'missing-domain' } });
  fireEvent.click(resume);
  expect(screen.getByText('forgotPassword.invalidEmail')).toBeInTheDocument();
  fireEvent.change(email, { target: { value: 'First@Example.com' } });
  fireEvent.click(resume);
  expect(
    screen.getByText('forgotPassword.step2Description{"email":"first@example.com"}')
  ).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('forgotPassword.code'), { target: { value: '001234' } });
  fireEvent.change(screen.getByLabelText('forgotPassword.newPassword'), {
    target: { value: 'first secret' },
  });
  fireEvent.click(screen.getByText('forgotPassword.back'));
  const editAddress = screen.getByLabelText('forgotPassword.email');
  expect(editAddress).toHaveValue('first@example.com');
  fireEvent.change(editAddress, { target: { value: 'second@example.com' } });
  fireEvent.click(screen.getByText('forgotPassword.haveCode'));
  const code = screen.getByLabelText('forgotPassword.code');
  const password = screen.getByLabelText('forgotPassword.newPassword');
  expect(code).toHaveValue('');
  expect(password).toHaveValue('');
  expect(mocks.request).not.toHaveBeenCalled();
  mocks.confirm.mockResolvedValue({ success: true });
  fireEvent.change(code, { target: { value: '000009' } });
  fireEvent.change(password, { target: { value: 'second secret' } });
  fireEvent.submit(code.closest('form')!);
  expect(await screen.findByText('forgotPassword.success')).toBeInTheDocument();
  expect(mocks.confirm).toHaveBeenCalledExactlyOnceWith({
    email: 'second@example.com',
    code: '000009',
    new_password: 'second secret',
  });
});

it('only clears the old reset code when a replacement request is accepted', async () => {
  mocks.request
    .mockResolvedValueOnce({ success: false, error: 'RATE_LIMITED', retryAfter: 18 })
    .mockResolvedValueOnce({ success: true });
  render(<ForgotPasswordModal open onClose={() => {}} />);
  fireEvent.change(screen.getByLabelText('forgotPassword.email'), {
    target: { value: 'test@example.com' },
  });
  fireEvent.click(screen.getByText('forgotPassword.haveCode'));
  const code = screen.getByLabelText('forgotPassword.code');
  fireEvent.change(code, { target: { value: '000002' } });
  fireEvent.click(screen.getByText('forgotPassword.resend'));
  await screen.findByText('forgotPassword.rateLimited{"seconds":18}');
  expect(code).toHaveValue('000002');
  fireEvent.click(screen.getByText('forgotPassword.resend'));
  await screen.findByText('forgotPassword.codeSent');
  expect(code).toHaveValue('');
  expect(mocks.request).toHaveBeenCalledTimes(2);
  expect(mocks.confirm).not.toHaveBeenCalled();
});

it.each(['lost', 'success'])(
  'ends the reset flow after %s without leaving credentials or a replay button',
  async (outcome) => {
    mocks.request.mockResolvedValue({ success: true, data: { message: 'OK' } });
    if (outcome === 'lost')
      mocks.confirm.mockRejectedValueOnce(new Error('sensitive transport data'));
    else mocks.confirm.mockResolvedValueOnce({ success: true, data: { message: 'OK' } });
    const close = vi.fn();
    render(<ForgotPasswordModal open onClose={close} />);
    const email = screen.getByLabelText('forgotPassword.email');
    fireEvent.change(email, { target: { value: 'test@example.com' } });
    fireEvent.submit(email.closest('form')!);
    const code = await screen.findByLabelText('forgotPassword.code');
    fireEvent.change(code, { target: { value: '000007' } });
    fireEvent.change(screen.getByLabelText('forgotPassword.newPassword'), {
      target: { value: 'new password' },
    });
    fireEvent.submit(code.closest('form')!);
    await screen.findByText(
      outcome === 'lost' ? 'forgotPassword.unknown' : 'forgotPassword.success'
    );
    expect(screen.queryByLabelText('forgotPassword.newPassword')).toBeNull();
    expect(screen.queryByLabelText('forgotPassword.code')).toBeNull();
    expect(screen.queryByText('sensitive transport data')).toBeNull();
    fireEvent.click(screen.getByText('forgotPassword.returnLogin'));
    expect(close).toHaveBeenCalledOnce();
    expect(mocks.confirm).toHaveBeenCalledOnce();
  }
);
