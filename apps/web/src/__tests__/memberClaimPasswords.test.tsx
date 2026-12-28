import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import RegisterVirtualMemberDialog from '@/components/trips/detail/dialogs/RegisterVirtualMemberDialog';
import LinkExistingMemberDialog from '@/components/trips/detail/dialogs/LinkExistingMemberDialog';
import type { Member } from '@/types';

const member: Member = {
  id: 'one',
  username: 'guest1',
  display_name: 'Traveler',
  joined_at: '',
  role: 'member',
  is_virtual: true,
};
const props = {
  open: true,
  tripId: 'testtrip',
  virtualMember: member,
  onClose: vi.fn(),
  onSuccess: vi.fn(),
  onSwitchToLink: vi.fn(),
  onSwitchToRegister: vi.fn(),
};
const request = vi.fn();
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('fetch', request.mockResolvedValue(Response.json({ success: true })));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
function input(id: string) {
  return document.getElementById(id) as HTMLInputElement;
}
function fill(id: string, value: string) {
  fireEvent.change(input(id), { target: { value } });
}

it.each([
  ['new', RegisterVirtualMemberDialog, 'reg'],
  ['existing', LinkExistingMemberDialog, 'link'],
] as const)(
  'discards the %s credentials when closed or pointed at another traveler',
  (_, Dialog, prefix) => {
    const view = render(<Dialog {...props} />);
    const password = prefix + '-password';
    const user = prefix + '-username';
    const submit = () => input(password).form!.querySelector('button[type="submit"]');
    expect(submit()).toBeDisabled();
    fill(user, 'testaccount');
    fill(password, 'guest secret');
    fireEvent.click(document.querySelector(`button[aria-controls="${password}"]`)!);
    expect(input(password)).toHaveAttribute('type', 'text');
    view.rerender(<Dialog {...props} open={false} />);
    view.rerender(<Dialog {...props} />);
    expect(input(password)).toHaveValue('');
    expect(input(password)).toHaveAttribute('type', 'password');
    expect(input(user)).toHaveValue('');
    fill(user, 'testaccount');
    fill(password, 'guest secret');
    view.rerender(
      <Dialog {...props} virtualMember={{ ...member, id: 'two', display_name: 'Other' }} />
    );
    expect(input(password)).toHaveValue('');
    expect(input(user)).toHaveValue('');
    expect(request).not.toHaveBeenCalled();
  }
);

it('applies the shared registration rules before claiming, without changing the payload', async () => {
  render(<RegisterVirtualMemberDialog {...props} />);
  fill('reg-username', 'tester');
  fill('reg-displayName', 'Traveler');
  fill('reg-email', 'tester@example.com');
  const form = input('reg-password').form!;
  for (const invalid of ['🙂'.repeat(11), '旅'.repeat(25)]) {
    fill('reg-password', invalid);
    fireEvent.submit(form);
    expect(request).not.toHaveBeenCalled();
    expect(input('reg-password')).toHaveFocus();
  }
  fill('reg-password', '1234'.repeat(3));
  expect(screen.getByText('repeated')).toBeVisible();
  const password = ' 密碼 phrase 12 ';
  fill('reg-password', password);
  expect(screen.queryByText('repeated')).toBeNull();
  fireEvent.submit(form);
  fireEvent.submit(form);
  await waitFor(() => expect(props.onSuccess).toHaveBeenCalledOnce());
  expect(request).toHaveBeenCalledOnce();
  expect(request.mock.calls[0][0]).toBe('/api/public/v2/trips/testtrip/convert-member');
  expect(JSON.parse(request.mock.calls[0][1].body)).toEqual({
    virtualUserId: 'one',
    username: 'tester',
    display_name: 'Traveler',
    email: 'tester@example.com',
    password,
  });
  expect(input('reg-password')).toHaveValue('');
});

it('still submits a legacy password exactly as entered when linking an existing account', async () => {
  render(<LinkExistingMemberDialog {...props} />);
  fill('link-username', 'tester');
  fill('link-password', ' p123 ');
  fireEvent.submit(input('link-password').form!);
  await waitFor(() => expect(props.onSuccess).toHaveBeenCalledOnce());
  expect(request).toHaveBeenCalledOnce();
  expect(request.mock.calls[0][0]).toBe('/api/public/v2/trips/testtrip/link-member');
  expect(JSON.parse(request.mock.calls[0][1].body)).toEqual({
    virtualUserId: 'one',
    username: 'tester',
    password: ' p123 ',
  });
  expect(input('link-password')).toHaveValue('');
});
