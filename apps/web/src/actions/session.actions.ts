'use server';

import { headers } from 'next/headers';
import { getSession } from '@/lib/auth';
import { accountEnvironment } from '@/lib/accountAdapter';
import { AccountEntryError } from '@/lib/accountEntry';
import { AccountPasswordError } from '@/lib/accountPassword';
import {
  accountSessions,
  type AccountSession,
  SessionManagementError,
} from '@/lib/accountSessions';
import { logger } from '@/lib/logger';
import { accountMismatch } from './accountScope';
import type { ActionResult } from './types';

async function manage(
  expectedAccount: string,
  operation: Parameters<typeof accountSessions>[3]
): Promise<ActionResult<AccountSession[]>> {
  try {
    const session = await getSession();
    if (!session || typeof expectedAccount !== 'string')
      return { success: false, code: 'UNAUTHORIZED', error: 'UNAUTHORIZED' };
    const mismatch = accountMismatch(session, expectedAccount);
    if (mismatch) return mismatch;
    const { db, context } = await accountEnvironment(await headers());
    return { success: true, data: await accountSessions(db, session, context, operation) };
  } catch (error) {
    if (error instanceof SessionManagementError)
      return { success: false, code: error.code, error: error.code };
    if (error instanceof AccountEntryError && error.code === 'RATE_LIMITED')
      return {
        success: false,
        code: 'RATE_LIMITED',
        error: error.code,
        retryAfter: error.retryAfter,
      };
    if (error instanceof AccountPasswordError)
      return { success: false, code: 'VALIDATION_ERROR', error: error.code };
    logger.error('Account session operation failed');
    return { success: false, code: 'INTERNAL_ERROR', error: 'INTERNAL_ERROR' };
  }
}

export async function listAccountSessions(expectedAccount: string) {
  return manage(expectedAccount, { kind: 'list' });
}

export async function revokeAccountSession(input: unknown, expectedAccount: string) {
  return manage(expectedAccount, { kind: 'revoke', input });
}
