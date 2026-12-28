// @vitest-environment node
import { expect, it, vi } from 'vitest';
import {
  cancelEmailChange,
  confirmEmailChange,
  getCurrentUser,
  getNotificationPrefs,
  requestEmailChange,
  saveCurrencyPreference,
  updateNotificationPrefs,
  updateProfile,
} from '@/actions/auth.actions';
import {
  getNotifications,
  getUnreadNotificationCount,
  markNotificationRead,
  markAllNotificationsRead,
} from '@/actions/notification.actions';
import { setAvatar, removeAvatar } from '@/actions/avatar.actions';
import { createAvatarUploadUrl } from '@/actions/upload.actions';
import {
  getPushSubscriptions,
  savePushSubscription,
  deletePushSubscription,
} from '@/actions/push.actions';

const h = vi.hoisted(() => ({
  session: vi.fn(),
  connect: vi.fn(async () => {
    throw new Error('unexpected data access');
  }),
}));
vi.mock('@/lib/auth', () => ({ getSession: h.session }));
vi.mock('@/lib/mongodb', () => ({ dbConnect: h.connect }));

it('never runs profile, password, verification, preference or avatar actions against a replacement login', async () => {
  const original = 'a'.repeat(24);
  const current = 'b'.repeat(24);
  const changed = { success: false, code: 'UNAUTHORIZED', error: 'ACCOUNT_CHANGED' };
  h.session.mockResolvedValue({ userId: current });
  const endpoint = 'https://example.invalid/push';
  for (const expected of [original, '']) {
    const responses = await Promise.all([
      getCurrentUser(expected),
      updateProfile({ display_name: 'Edited in A' }, expected),
      updateProfile({ current_password: 'first secret', new_password: 'second secret' }, expected),
      requestEmailChange({ new_email: 'new@example.invalid' }, expected),
      cancelEmailChange(expected),
      confirmEmailChange({ code: '123456' }, expected),
      saveCurrencyPreference({ preferredCurrency: 'USD' }, expected),
      getNotificationPrefs(expected),
      getNotifications(expected),
      getUnreadNotificationCount(expected),
      markNotificationRead('c'.repeat(24), expected),
      markAllNotificationsRead('c'.repeat(24), expected),
      updateNotificationPrefs({ notify_by_email: false }, expected),
      getPushSubscriptions(expected),
      savePushSubscription({ endpoint, keys: { p256dh: 'key', auth: 'auth' } }, expected),
      deletePushSubscription(endpoint, expected),
      createAvatarUploadUrl('image/webp', 1024, expected),
      setAvatar('avatar.webp', expected),
      removeAvatar(expected),
    ]);
    for (const result of responses) expect(result).toEqual(changed);
  }
  expect(h.connect).not.toHaveBeenCalled();
  h.session.mockResolvedValue(null);
  expect(await getCurrentUser(original)).toEqual(changed);
  expect(await getCurrentUser('')).toEqual({ success: true, data: null });
  expect(await getCurrentUser()).toEqual({ success: true, data: null });
  expect(await updateProfile({ display_name: 'unsaved' }, original)).toMatchObject({
    code: 'UNAUTHORIZED',
  });
  expect(h.connect).not.toHaveBeenCalled();
});
