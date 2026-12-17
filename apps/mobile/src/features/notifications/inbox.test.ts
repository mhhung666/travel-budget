import { expect, it, vi } from 'vitest';
import { ApiError } from '@/api/client';
import type { SessionManager } from '@/api/session';
import { inboxMessages } from '@/i18n/inboxMessages';
import { formatIcuMessage } from '@/i18n/icu';
import { inboxSchema, type Inbox } from '@travel-budget/contracts';
import { InboxSession, badgeKey, inboxPath } from './inbox';

const account = 'a'.repeat(24),
  tripId = 'b'.repeat(24);
const event = {
  id: '1'.repeat(24),
  type: 'expense_added' as const,
  tripId,
  tripName: 'Private',
  description: 'Coffee',
  createdAt: '2026-10-02T01:00:00.000Z',
  read: true,
  actorName: 'Lin',
};
const friend = {
  id: '2'.repeat(24),
  type: 'friend_accepted' as const,
  tripId: null,
  read: false,
  createdAt: event.createdAt,
  actorName: 'Ray',
};
const page: Inbox = { unreadCount: 1, items: [event, friend] };
const empty: Inbox = { unreadCount: 0, items: [] };

async function setup() {
  const live = { version: 1, active: true, visible: true, user: account };
  const request = vi.fn().mockResolvedValueOnce(page);
  const manager = {
    getSignInVersion: () => live.version,
    getSnapshot: () => ({ status: 'signedIn', user: { id: live.user } }),
    api: { environment: 'https://test.invalid/api/v1' },
    requestAs: request,
  } as unknown as SessionManager;
  const session = new InboxSession(
    manager,
    () => live.active,
    () => () => {
      if (!live.visible) throw new ApiError('NOT_FOUND', 404);
    }
  );
  const open = vi.fn();
  session.start();
  await vi.waitFor(() => expect(session.getSnapshot().data).toEqual(page));
  return { session, manager, request, live, open };
}

it('only accepts a freshly authorized destination for a read item and ignores double taps', async () => {
  const { session, request, open } = await setup();
  request.mockResolvedValueOnce({ target: 'expenses', tripId });
  const first = session.mark(event, open);
  await session.mark(event, open);
  await first;
  expect(request).toHaveBeenCalledTimes(2);
  expect(request).toHaveBeenLastCalledWith(
    account,
    inboxPath,
    expect.anything(),
    expect.objectContaining({ method: 'PATCH', body: { action: 'open', id: event.id } })
  );
  expect(open).toHaveBeenCalledExactlyOnceWith({ target: 'expenses', tripId });
});
it('uses the viewed head to mark all and reads the new count, including late arrivals', async () => {
  const { session, request, open } = await setup();
  request
    .mockResolvedValueOnce({ target: 'all' })
    .mockResolvedValueOnce({ items: [friend], unreadCount: 1 });
  await session.mark('all', open);
  expect(request.mock.calls[1][3].body).toEqual({ action: 'all', throughId: event.id });
  expect(session.getSnapshot()).toMatchObject({
    busy: false,
    notice: 'marked',
    data: { unreadCount: 1 },
  });
  expect(open).not.toHaveBeenCalled();
});
it.each(['sign-in', 'blur', 'unmount', 'account', 'denied', 'mismatch'])(
  'drops late navigation after %s',
  async (reason) => {
    const { session, request, live, open } = await setup();
    request
      .mockImplementationOnce(async () => {
        if (reason === 'sign-in') live.version++;
        if (reason === 'account') live.user = 'c'.repeat(24);
        if (reason === 'blur') live.active = false;
        if (reason === 'unmount') session.stop();
        if (reason === 'denied') live.visible = false;
        return { target: 'expenses', tripId: reason === 'mismatch' ? 'e'.repeat(24) : tripId };
      })
      .mockResolvedValueOnce(empty);
    await session.mark(event, open);
    expect(open).not.toHaveBeenCalled();
    expect(session.getSnapshot().data?.items ?? []).toEqual([]);
  }
);
it('never resurrects a denied row on failed refresh and retries reads only', async () => {
  const { session, request, open } = await setup();
  request
    .mockRejectedValueOnce(new ApiError('NOT_FOUND', 404))
    .mockRejectedValueOnce(new ApiError('TIMEOUT'))
    .mockResolvedValueOnce(empty);
  await session.mark(event, open);
  expect(session.getSnapshot()).toMatchObject({
    busy: false,
    notice: 'unavailable',
    error: { code: 'TIMEOUT' },
  });
  expect(session.getSnapshot().data).toBeUndefined();
  await session.refresh();
  expect(session.getSnapshot().data).toEqual(empty);
  expect(request.mock.calls.filter((c) => c[3].method === 'PATCH')).toHaveLength(1);
  expect(open).not.toHaveBeenCalled();
});
it('rechecks read state instead of replaying a timed-out command or opening a stale friend link', async () => {
  const { session, request, open } = await setup();
  request.mockRejectedValueOnce(new ApiError('TIMEOUT')).mockResolvedValueOnce(empty);
  await session.mark(friend, open);
  await session.mark(friend, open);
  expect(session.getSnapshot()).toMatchObject({ notice: 'unconfirmed', data: empty });
  expect(request).toHaveBeenCalledTimes(3);
  expect(open).not.toHaveBeenCalled();
});
it('cancels reads on exit and separates the badge by account, environment and sign-in', async () => {
  const { session, manager, request, live } = await setup();
  const original = badgeKey(manager, account);
  live.version++;
  expect(badgeKey(manager, account)).not.toEqual(original);
  expect(original.slice(0, 2)).toEqual([manager.api.environment, account]);
  session.stop();
  expect(request.mock.calls[0][3].signal.aborted).toBe(true);
  expect(session.getSnapshot().data).toBeUndefined();
});
it('rejects unexpected payloads and renders all event types in every UI locale', () => {
  expect(
    inboxSchema.safeParse({ ...page, items: [{ ...friend, tripName: 'secret' }] }).success
  ).toBe(false);
  expect(
    inboxSchema.safeParse({ ...page, items: [{ ...event, meta: { comment_body: 'secret' } }] })
      .success
  ).toBe(false);
  for (const locale of ['zh', 'zh-CN', 'en', 'jp'] as const) {
    const t = inboxMessages[locale];
    expect(formatIcuMessage(locale, t.count, { count: 15 })).toContain('15');
    for (const type of [
      'expense_added',
      'expense_comment_added',
      'friend_request',
      'friend_accepted',
      'member_joined',
      'payment_recorded',
    ] as const)
      expect(formatIcuMessage(locale, t[type], { actor: '{A}' })).toContain('{A}');
  }
});
