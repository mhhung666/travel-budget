import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ShareCode } from '@/components/trips/ShareCode';
import TripMembers from '@/components/trips/detail/TripMembers';
import TripDangerZone from '@/components/trips/detail/TripDangerZone';
import type { Member, User } from '@/types';
import { ROUTES } from '@/constants/routes';

const mocks = vi.hoisted(() => ({ trackProductEvent: vi.fn(), toast: vi.fn() }));
vi.mock('@/components/friends', () => ({ AddFriendButton: () => null }));
vi.mock('@/lib/productEvents', () => ({ trackProductEvent: mocks.trackProductEvent }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: mocks.toast }) }));
afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it.each(['', '#members'])(
  'only moves focus on arrival at the members shortcut (%s)',
  async (hash) => {
    const user = userEvent.setup();
    window.history.replaceState(null, '', ROUTES.TRIP_SETTINGS('test') + hash);
    const section = () => (
      <div id="members">
        <TripMembers
          tripHashCode="invite123"
          currentUser={{ id: 'me' } as User}
          members={[]}
          isCurrentUserAdmin={false}
          onAddVirtualMember={vi.fn()}
          onRemoveMember={vi.fn()}
          onToggleAdmin={vi.fn()}
          onCopyInviteLink={vi.fn()}
        />
      </div>
    );
    const view = render(section());
    const title = screen.getByRole('heading', { level: 3, name: 'title' });
    expect(title.tabIndex).toBe(-1);
    if (hash) expect(title).toHaveFocus();
    else expect(document.body).toHaveFocus();
    await user.tab();
    const invite = screen.getByRole('button', { name: 'invite' });
    expect(invite).toHaveFocus();
    view.rerender(section());
    expect(invite).toHaveFocus();
  }
);

it.each([true, false])(
  'offers a single invitation entry and preserves permissions for admin=%s',
  (isAdmin) => {
    const friends = vi.fn();
    const virtual = vi.fn();
    render(
      <TripMembers
        tripHashCode="invite123"
        currentUser={{ id: 'me' } as User}
        members={[]}
        isCurrentUserAdmin={isAdmin}
        onAddFriends={friends}
        onAddVirtualMember={virtual}
        onRemoveMember={vi.fn()}
        onToggleAdmin={vi.fn()}
        onCopyInviteLink={vi.fn()}
      />
    );
    expect(screen.queryByText('addFriends')).toBeNull();
    expect(screen.queryByText('copyInviteLink')).toBeNull();
    const invite = screen.getByRole('button', { name: 'invite' });
    fireEvent.click(invite);
    expect(invite).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'inviteByLink' }));
    expect(screen.getByText(window.location.origin + ROUTES.JOIN('invite123'))).toBeVisible();
    expect(friends).not.toHaveBeenCalled();
    expect(virtual).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'addFriends' }));
    expect(friends).toHaveBeenCalledOnce();
    expect(invite).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('copyInviteLink')).toBeNull();
    fireEvent.click(invite);
    expect(screen.getByRole('button', { name: 'inviteByLink' })).toHaveAttribute(
      'aria-expanded',
      'false'
    );
    if (isAdmin) {
      fireEvent.click(screen.getByRole('button', { name: 'addVirtualMember' }));
      expect(virtual).toHaveBeenCalledOnce();
      expect(invite).toHaveAttribute('aria-expanded', 'false');
    } else {
      expect(screen.queryByText('addVirtualMember')).toBeNull();
    }
  }
);

it('labels roster actions and keeps role changes exclusive to real accounts', () => {
  const peer: Member = {
    id: 'member',
    display_name: 'Alice',
    username: 'alice',
    role: 'member',
    joined_at: '2026-01-01',
  };
  const virtual = { ...peer, id: 'guest', display_name: 'Kim', is_virtual: true };
  const remove = vi.fn(),
    toggle = vi.fn(),
    copy = vi.fn();
  render(
    <TripMembers
      tripHashCode="invite123"
      currentUser={{ id: 'me' } as User}
      members={[peer, virtual]}
      isCurrentUserAdmin
      onAddVirtualMember={vi.fn()}
      onRemoveMember={remove}
      onToggleAdmin={toggle}
      onCopyInviteLink={copy}
    />
  );
  fireEvent.click(screen.getByText('promoteToAdmin'));
  expect(toggle).toHaveBeenCalledExactlyOnceWith(peer);
  fireEvent.click(screen.getByText('copyClaimLink'));
  expect(copy).toHaveBeenCalledExactlyOnceWith(virtual);
  const actions = screen.getAllByText('remove');
  expect(actions).toHaveLength(2);
  fireEvent.click(actions[1]);
  expect(remove).toHaveBeenCalledExactlyOnceWith(virtual);
});
it('keeps destructive actions separate and only requests confirmation for the chosen action', () => {
  const remove = vi.fn();
  const regenerate = vi.fn();
  render(<TripDangerZone onDelete={remove} onRegenerate={regenerate} isRegenerating={false} />);
  expect(screen.getByText('deleteTrip')).not.toBeVisible();
  expect(screen.getByText('regenerateShare')).not.toBeVisible();
  fireEvent.click(screen.getByText('dangerZone'));
  expect(regenerate).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'regenerateShare' }));
  expect(regenerate).toHaveBeenCalledOnce();
  expect(remove).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'deleteTrip' }));
  expect(remove).toHaveBeenCalledOnce();
});

it('shows the whole join URL, copies the current code, and omits native sharing on unsupported devices', async () => {
  const writeText = vi
    .fn()
    .mockRejectedValueOnce(new Error('permission denied'))
    .mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  const { rerender } = render(<ShareCode hashCode="tripold" />);
  expect(screen.getByText(window.location.origin + ROUTES.JOIN('tripold'))).toBeVisible();
  expect(screen.queryByRole('button', { name: 'shareLink' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'copyInviteLink' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('inviteCopyFailed');
  expect(mocks.trackProductEvent).not.toHaveBeenCalled();
  rerender(<ShareCode hashCode="tripnew" />);
  fireEvent.click(screen.getByRole('button', { name: 'copyInviteLink' }));
  await waitFor(() => expect(mocks.toast).toHaveBeenCalledOnce());
  expect(writeText).toHaveBeenLastCalledWith(window.location.origin + ROUTES.JOIN('tripnew'));
  expect(screen.queryByRole('alert')).toBeNull();
  expect(mocks.trackProductEvent).toHaveBeenCalledOnce();
});

it('sends only the displayed URL and title to the share menu after a click, and respects cancellation', async () => {
  const share = vi
    .fn()
    .mockRejectedValueOnce(new DOMException('cancel', 'AbortError'))
    .mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { share });
  render(<ShareCode hashCode="tripabc" title="Join trip" />);
  expect(share).not.toHaveBeenCalled();
  const button = screen.getByRole('button', { name: 'shareLink' });
  fireEvent.click(button);
  await waitFor(() =>
    expect(share).toHaveBeenCalledExactlyOnceWith({
      title: 'Join trip',
      url: window.location.origin + ROUTES.JOIN('tripabc'),
    })
  );
  expect(mocks.trackProductEvent).not.toHaveBeenCalled();
  expect(screen.queryByRole('alert')).toBeNull();
  fireEvent.click(button);
  await waitFor(() => expect(mocks.trackProductEvent).toHaveBeenCalledOnce());
});
