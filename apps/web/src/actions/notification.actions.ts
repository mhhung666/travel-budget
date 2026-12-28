'use server';

import { inboxCommandInput, type InboxCommand, type InboxResult } from '@travel-budget/contracts';
import { countUnreadNotifications, readInbox, markInboxRead } from '@/lib/notificationInbox';
import { logger } from '@/lib/logger';
import { accountMismatch } from './accountScope';
import { withAuth } from './withAuth';
import type { ActionResult } from './types';

async function getResult<T>(work: () => Promise<T>): Promise<ActionResult<T>> {
  try {
    return { success: true, data: await work() };
  } catch (error) {
    logger.error('Notification inbox error', error);
    return { success: false, error: 'INTERNAL_ERROR', code: 'INTERNAL_ERROR' };
  }
}

export const getNotifications = withAuth(
  async (session, expectedAccount?: string) =>
    accountMismatch(session, expectedAccount) ?? getResult(() => readInbox(session.userId))
);
export const getUnreadNotificationCount = withAuth(
  async (session, expectedAccount?: string) =>
    accountMismatch(session, expectedAccount) ??
    getResult(() => countUnreadNotifications(session.userId))
);

async function mark(user: string, command: InboxCommand): Promise<ActionResult<InboxResult>> {
  const parsed = inboxCommandInput.safeParse(command);
  if (!parsed.success)
    return { success: false, error: 'VALIDATION_ERROR', code: 'VALIDATION_ERROR' };
  const result = await getResult(() => markInboxRead(user, parsed.data));
  if (!result.success) return result;
  if (!result.data) return { success: false, error: 'NOT_FOUND', code: 'NOT_FOUND' };
  return { success: true, data: result.data };
}

export const markNotificationRead = withAuth(
  async (session, id: string, expectedAccount?: string) =>
    accountMismatch(session, expectedAccount) ?? mark(session.userId, { action: 'open', id })
);
export const markAllNotificationsRead = withAuth(
  async (session, throughId: string, expectedAccount?: string) =>
    accountMismatch(session, expectedAccount) ?? mark(session.userId, { action: 'all', throughId })
);
