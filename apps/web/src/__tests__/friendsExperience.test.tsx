import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { NextIntlClientProvider } from 'next-intl';
import { PrivateScopeContext } from '@/components/providers/PrivateScope';
import { StrictMode } from 'react';
import FriendInvitePage from '@/app/(auth)/friend-invite/page';
import { TripFriendPrompt, rememberNewJoin } from '@/components/friends/TripFriendPrompt';
import AddFriendsToTripDialog from '@/components/trips/detail/dialogs/AddFriendsToTripDialog';
import { FriendsSection } from '@/components/friends/FriendsSection';
import { friendKeys, notificationKeys } from '@/hooks/queries/keys';
import type { FriendItem, FriendsData } from '@/types';
import { expectNoSeriousAxeViolations } from '@/test/axe';
import zh from '@/i18n/messages/zh.json';
import cn from '@/i18n/messages/zh-CN.json';
import en from '@/i18n/messages/en.json';
import jp from '@/i18n/messages/jp.json';

vi.unmock('next-intl');
const api = vi.hoisted(() => ({
  getFriends: vi.fn(),
  getSharedFriendTrips: vi.fn(),
  takeTripFriendPrompt: vi.fn(),
  getFriendLink: vi.fn(),
  changeFriendLink: vi.fn(),
  findFriend: vi.fn(),
  blockFriendInvites: vi.fn(),
  getBlockedFriends: vi.fn(),
  unblockFriendInvites: vi.fn(),
  sendFriendRequest: vi.fn(),
  acceptFriendRequest: vi.fn(),
  declineFriendRequest: vi.fn(),
  resendFriendRequest: vi.fn(),
  removeFriend: vi.fn(),
}));
const toast = vi.hoisted(() => vi.fn());
vi.mock('@/actions', () => api);
vi.mock('@/components/login/LoginForm', () => ({ default: () => null }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast }) }));
vi.mock('@/hooks/queries', () => import('@/hooks/queries/useFriends'));
const catalogs = { zh, 'zh-CN': cn, en, jp };
const profile = { id: 'peer', username: 'alice', display_name: 'Alice' };
const request: FriendItem = {
  user: profile,
  id: 'request',
  created_at: '2025-01-01T00:00:00Z',
  requested_by_me: false,
  status: 'pending',
};
const success = <T,>(data: T) => ({ success: true, data });
let data: FriendsData;
let client: QueryClient;
beforeEach(() => {
  vi.resetAllMocks();
  data = { friends: [], incoming: [], outgoing: [] };
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  api.getSharedFriendTrips.mockResolvedValue(success({}));
  api.getFriends.mockImplementation(async () => success({ ...data }));
  api.getFriendLink.mockResolvedValue(
    success({ code: 'a'.repeat(43), expires_at: new Date(Date.now() + 86400000).toISOString() })
  );
});
afterEach(() => {
  cleanup();
  client.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
function show(locale: keyof typeof catalogs = 'zh', content = <FriendsSection />) {
  const { friends, common, member, trip, auth } = catalogs[locale];
  return render(
    <NextIntlClientProvider
      locale={locale}
      messages={{ friends, common, member, trip, auth }}
      onError={(error) => {
        throw error;
      }}
    >
      <PrivateScopeContext.Provider value="user:me">
        <QueryClientProvider client={client}>{content}</QueryClientProvider>
      </PrivateScopeContext.Provider>
    </NextIntlClientProvider>
  );
}
const button = (name: string) => screen.getByRole('button', { name });
it.each(Object.keys(catalogs) as (keyof typeof catalogs)[])(
  'keeps empty discovery and incoming requests visible in %s',
  async (locale) => {
    const t = catalogs[locale].friends;
    const { container } = show(locale);
    expect(await screen.findByText(t.showLink)).toBeVisible();
    expect(screen.queryByRole('textbox', { name: t.linkTitle })).toBeNull();
    expect(document.body.innerHTML).not.toContain('a'.repeat(43));
    expect(button(t.showLink)).toBeVisible();
    expect(screen.getByLabelText(t.searchLabel)).toHaveAttribute('placeholder', t.placeholder);
    expect(t.placeholder).toContain('@mika');
    expect(screen.queryByText(t.pendingHint)).toBeNull();
    expect(screen.getByText(t.value)).toBeVisible();
    expect(screen.getByText(t.noIncoming)).toBeVisible();
    expect(screen.getByText(t.rules)).toBeVisible();
    expect(screen.getByRole('link', { name: t.learn })).toHaveAttribute('href', '/terms#friends');
    expect(api.getFriendLink).toHaveBeenCalledWith('me');
    expect(api.findFriend).not.toHaveBeenCalled();
    if (locale === 'zh') await act(() => expectNoSeriousAxeViolations(container));
    fireEvent.click(button(t.qr));
    expect(await screen.findByRole('img', { name: t.qrTitle })).toBeVisible();
    expect(api.sendFriendRequest).not.toHaveBeenCalled();
  }
);
it('names the loading state while search remains usable on a slow link read', async () => {
  api.getFriendLink.mockImplementationOnce(() => new Promise(() => {}));
  show();
  const loading = await screen.findByRole('status');
  expect(loading).toHaveTextContent(zh.friends.linkTitle);
  expect(loading).toHaveTextContent(zh.common.loading);
  const search = screen.getByLabelText(zh.friends.searchLabel);
  fireEvent.change(search, { target: { value: '@mika' } });
  expect(button(zh.friends.search)).toBeEnabled();
  expect(screen.queryByText(zh.friends.copy)).toBeNull();
});

it('copies the complete link while masked and conceals it again when leaving the tab or rotating', async () => {
  const t = zh.friends;
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { onLine: true, clipboard: { writeText } });
  const url = window.location.origin + '/friend-invite#' + 'a'.repeat(43);
  show();
  await screen.findByText(t.showLink);
  fireEvent.click(button(t.copy));
  await screen.findByText(t.copied);
  expect(writeText).toHaveBeenCalledExactlyOnceWith(url);
  expect(screen.queryByLabelText(t.linkTitle)).toBeNull();
  fireEvent.click(button(t.showLink));
  expect(screen.getByLabelText(t.linkTitle)).toHaveValue(url);
  expect(button(t.hideLink)).toHaveAttribute('aria-expanded', 'true');
  fireEvent.click(button(t.hideLink));
  expect(button(t.showLink)).toHaveAttribute('aria-expanded', 'false');
  expect(screen.queryByLabelText(t.linkTitle)).toBeNull();
  fireEvent.click(button(t.showLink));
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  fireEvent(document, new Event('visibilitychange'));
  expect(screen.queryByLabelText(t.linkTitle)).toBeNull();
  hidden.mockRestore();
  fireEvent.click(button(t.showLink));
  api.changeFriendLink.mockResolvedValue(
    success({ code: 'b'.repeat(43), expires_at: new Date(Date.now() + 86400000).toISOString() })
  );
  fireEvent.click(screen.getByText(t.manageLink));
  fireEvent.click(button(t.rotate));
  fireEvent.click(
    within(await screen.findByRole('alertdialog')).getByRole('button', { name: t.rotate })
  );
  await screen.findByText(t.showLink);
  expect(screen.queryByLabelText(t.linkTitle)).toBeNull();
  expect(document.body.innerHTML).not.toContain('b'.repeat(43));
});
it('keeps the token masked on clipboard failure and allows manual selection after reveal', async () => {
  const t = zh.friends;
  vi.stubGlobal('navigator', { onLine: true });
  show();
  await screen.findByText(t.showLink);
  fireEvent.click(button(t.copy));
  expect(await screen.findByRole('alert')).toHaveTextContent(t.copyFailed);
  expect(screen.queryByLabelText(t.linkTitle)).toBeNull();
  fireEvent.click(button(t.showLink));
  const field = screen.getByLabelText(t.linkTitle);
  fireEvent.focus(field);
  const url = window.location.origin + '/friend-invite#' + 'a'.repeat(43);
  expect(field).toHaveValue(url);
  expect(field).toHaveProperty('selectionStart', 0);
  expect(field).toHaveProperty('selectionEnd', url.length);
});
it('previews an invitation once in Strict Mode without sending or accepting anything', async () => {
  const url = location.href;
  const code = 'v'.repeat(43);
  history.replaceState(null, '', '/friend-invite#' + code);
  try {
    api.findFriend.mockResolvedValue(success(profile));
    show(
      'zh',
      <StrictMode>
        <FriendInvitePage />
      </StrictMode>
    );
    expect(await screen.findByRole('button', { name: zh.friends.send })).toBeEnabled();
    expect(api.findFriend).toHaveBeenCalledExactlyOnceWith({ code }, 'me');
    expect(api.sendFriendRequest).not.toHaveBeenCalled();
    expect(api.acceptFriendRequest).not.toHaveBeenCalled();
  } finally {
    history.replaceState(null, '', url);
  }
});
it('discards late results for a changed username and describes a pending request without resending', async () => {
  data.outgoing = [{ ...request, requested_by_me: true, created_at: new Date().toISOString() }];
  show();
  const field = await screen.findByLabelText(zh.friends.searchLabel);
  const waiting = Promise.withResolvers<unknown>();
  api.findFriend.mockReturnValueOnce(waiting.promise).mockResolvedValueOnce(success(profile));
  fireEvent.change(field, { target: { value: '@late' } });
  fireEvent.click(button('搜尋'));
  await waitFor(() => expect(api.findFriend).toHaveBeenCalledOnce());
  fireEvent.change(field, { target: { value: '@alice' } });
  fireEvent.click(button('搜尋'));
  await waitFor(() => expect(screen.getAllByText('邀請待回覆')).toHaveLength(2));
  await act(async () => waiting.resolve(success({ ...profile, display_name: 'stale' })));
  expect(screen.queryByText('stale')).toBeNull();
  expect(button('重送')).toBeDisabled();
  expect(screen.getByText(/每 24 小時/)).toBeVisible();
  expect(api.sendFriendRequest).not.toHaveBeenCalled();
});
it('explains that old pending requests stay valid and keeps their original date and actions', async () => {
  const t = zh.friends;
  data.outgoing = [{ ...request, requested_by_me: true }];
  show();
  const sent = within(await screen.findByRole('region', { name: t.outgoingTitle }));
  expect(sent.getByText(t.pendingHint)).toBeVisible();
  expect(sent.getByText(t.requestPending)).toBeVisible();
  expect(sent.getByText(/送出$/)).toHaveAttribute('datetime', request.created_at);
  expect(sent.getByRole('button', { name: t.resend })).toBeEnabled();
  expect(sent.getByRole('button', { name: t.cancel })).toBeEnabled();
  expect(api.resendFriendRequest).not.toHaveBeenCalled();
});
it('requires confirmation to block, clears the request count and never invites on unblock', async () => {
  data.incoming = [request];
  api.findFriend.mockResolvedValue(success(profile));
  api.blockFriendInvites.mockImplementation(async () => {
    data.incoming = [];
    return success({ blocked: true });
  });
  api.getBlockedFriends.mockResolvedValue(success([profile]));
  api.unblockFriendInvites.mockResolvedValue(success({ blocked: false }));
  show();
  fireEvent.change(await screen.findByLabelText(zh.friends.searchLabel), {
    target: { value: '@alice' },
  });
  fireEvent.click(button(zh.friends.search));
  expect(await screen.findByRole('button', { name: zh.friends.acceptRequest })).toBeVisible();
  fireEvent.click(await screen.findByRole('button', { name: '封鎖邀請' }));
  const confirm = within(await screen.findByRole('alertdialog'));
  expect(api.blockFriendInvites).not.toHaveBeenCalled();
  expect(client.getQueryData(notificationKeys.friendRequests)).toBe(1);
  fireEvent.click(confirm.getByRole('button', { name: '封鎖邀請' }));
  await screen.findByText(zh.friends.noIncoming);
  expect(screen.getByLabelText(zh.friends.searchLabel)).toHaveValue('');
  expect(screen.queryByText('@alice')).toBeNull();
  expect(screen.queryByRole('button', { name: zh.friends.send })).toBeNull();
  expect(api.blockFriendInvites).toHaveBeenCalledWith('request', 'me');
  expect(client.getQueryData(notificationKeys.friendRequests)).toBe(0);
  fireEvent.click(screen.getByText('已封鎖的帳號'));
  fireEvent.click(await screen.findByRole('button', { name: '解除封鎖' }));
  await waitFor(() => expect(api.unblockFriendInvites).toHaveBeenCalledWith('peer', 'me'));
  expect(api.sendFriendRequest).not.toHaveBeenCalled();
});
it('re-reads the relationship after a lost response without replaying the invitation', async () => {
  api.findFriend.mockResolvedValue(success(profile));
  api.sendFriendRequest.mockImplementation(async () => {
    data.outgoing = [{ ...request, requested_by_me: true }];
    throw new Error('private error');
  });
  show();
  fireEvent.change(await screen.findByLabelText(zh.friends.searchLabel), {
    target: { value: '@alice' },
  });
  fireEvent.click(button('搜尋'));
  fireEvent.click(await screen.findByRole('button', { name: '送出好友邀請' }));
  await screen.findByRole('button', { name: '收回' });
  expect(api.sendFriendRequest).toHaveBeenCalledExactlyOnceWith('peer', 'me', undefined);
  expect(toast).toHaveBeenCalledWith({
    title: zh.friends.errors.INTERNAL_ERROR,
    variant: 'destructive',
  });
  expect(button('重送')).toBeEnabled();
});

it('consumes a new join exactly once under Strict Mode, with no request on skip, retries, or later visits', async () => {
  const t = zh.friends;
  const content = (
    <StrictMode>
      <TripFriendPrompt tripId="trip" />
    </StrictMode>
  );
  rememberNewJoin(client, { id: 'trip', alreadyMember: true });
  rememberNewJoin(client, { id: 'trip' });
  const previous = show('zh', content);
  expect(api.takeTripFriendPrompt).not.toHaveBeenCalled();
  previous.unmount();
  api.takeTripFriendPrompt.mockResolvedValue(success({ user: profile, organizer: false }));
  rememberNewJoin(client, { id: 'trip', alreadyMember: false }, 'test-by');
  const next = show('zh', content);
  fireEvent.click(await screen.findByRole('button', { name: t.skip }));
  expect(api.takeTripFriendPrompt).toHaveBeenCalledExactlyOnceWith(
    { tripId: 'trip', by: 'test-by' },
    'me'
  );
  expect(screen.queryByRole('button', { name: t.becomeFriends })).toBeNull();
  next.unmount();
  show('zh', content);
  expect(api.takeTripFriendPrompt).toHaveBeenCalledTimes(1);
  expect(api.sendFriendRequest).not.toHaveBeenCalled();
});

it.each([true, false])(
  'focuses the first available friend or the search input (member=%s)',
  async (member) => {
    data.friends = [{ ...request, status: 'accepted' }];
    client.setQueryData(friendKeys.all, data);
    show(
      'zh',
      <AddFriendsToTripDialog
        open
        existingMemberIds={member ? ['peer'] : []}
        tripHashCode="abc123"
        onClose={vi.fn()}
        onSubmit={vi.fn()}
      />
    );
    const target = member
      ? screen.getByLabelText(zh.friends.searchLabel)
      : screen.getByRole('checkbox');
    await waitFor(() => expect(target).toHaveFocus());
    expect(screen.getByText(zh.friends.concepts)).toBeVisible();
  }
);
it.each([false, true])(
  'handles an accepted friend arriving after an empty cache without stealing focus (typing=%s)',
  async (typing) => {
    client.setQueryData(friendKeys.all, data);
    const refresh = Promise.withResolvers<unknown>();
    api.getFriends.mockReturnValueOnce(refresh.promise);
    show(
      'zh',
      <AddFriendsToTripDialog
        open
        existingMemberIds={[]}
        tripHashCode="abc123"
        onClose={vi.fn()}
        onSubmit={vi.fn()}
      />
    );
    const field = screen.getByLabelText(zh.friends.searchLabel);
    if (typing) {
      field.focus();
      fireEvent.change(field, { target: { value: '@mika' } });
    }
    await act(async () =>
      refresh.resolve(success({ ...data, friends: [{ ...request, status: 'accepted' }] }))
    );
    const choice = await screen.findByRole('checkbox');
    await waitFor(() => expect(typing ? field : choice).toHaveFocus());
    expect(field).toHaveValue(typing ? '@mika' : '');
  }
);
it.each([true, false])(
  'offers to share the trip link only with someone outside the roster (member=%s)',
  async (member) => {
    const t = zh.friends;
    const submit = vi.fn();
    api.findFriend.mockResolvedValue(success(profile));
    api.sendFriendRequest.mockImplementation(async () => {
      data.outgoing = [{ ...request, requested_by_me: true }];
      return success({ status: 'pending' });
    });
    show(
      'zh',
      <AddFriendsToTripDialog
        open
        existingMemberIds={member ? ['peer'] : []}
        tripHashCode="abc123"
        inviteBy="opaque"
        onClose={vi.fn()}
        onSubmit={submit}
      />
    );
    const input = await screen.findByLabelText(t.searchLabel);
    expect(screen.getByText(t.rules)).toBeVisible();
    fireEvent.change(input, { target: { value: 'alice' } });
    fireEvent.click(button(t.search));
    fireEvent.click(await screen.findByRole('button', { name: member ? t.addFriend : t.send }));
    await waitFor(() =>
      expect(api.sendFriendRequest).toHaveBeenCalledExactlyOnceWith('peer', 'me', undefined)
    );
    await screen.findByText(t.requestPending);
    if (member) {
      expect(screen.getByText(t.alreadyMember)).toBeVisible();
      expect(screen.queryByText(t.inviteToTrip)).toBeNull();
    } else {
      fireEvent.click(await screen.findByRole('button', { name: t.inviteToTrip }));
      expect(screen.getByText(window.location.origin + '/join/abc123?by=opaque')).toBeVisible();
      fireEvent.change(input, { target: { value: 'bob' } });
      expect(screen.queryByText(t.inviteToTrip)).toBeNull();
    }
    expect(submit).not.toHaveBeenCalled();
  }
);

it('hides empty history and shows only the shared count and trip of the matching accepted friend', async () => {
  data.friends = [
    { ...request, status: 'accepted' },
    {
      ...request,
      id: 'second',
      user: { ...profile, id: 'second', display_name: 'Bob' },
      status: 'accepted',
    },
  ];
  api.getSharedFriendTrips.mockResolvedValue(
    success({
      peer: { name: '小琉球', count: 2, when: 'latest' },
      outsider: { name: 'private', count: 5, when: 'next' },
    })
  );
  show();
  const shared = await screen.findByText(/共同旅行 2 趟.*小琉球/);
  expect(button('刪除好友「Alice」')).toHaveTextContent(zh.friends.remove);
  expect(button('刪除好友「Bob」')).toHaveTextContent(zh.friends.remove);
  expect(shared.closest('div')).toHaveTextContent('Alice');
  expect(screen.getAllByText(/共同旅行/)).toHaveLength(1);
  expect(screen.queryByText(/private/)).toBeNull();
});
