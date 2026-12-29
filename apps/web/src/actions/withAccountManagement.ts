import { headers } from 'next/headers';
import { getSession } from '@/lib/auth';
import { accountEnvironment } from '@/lib/accountAdapter';
import { AccountEntryError } from '@/lib/accountEntry';
import { AccountPasswordError } from '@/lib/accountPassword';
import { AccountManagementError } from '@/lib/accountManagementError';
import type { SessionPayload } from '@/lib/auth';
import { logger } from '@/lib/logger';
import { accountMismatch } from './accountScope';
import type { ActionResult } from './types';

export async function withAccountManagement<T>(
  expectedAccount: string,
  operation: (
    env: Awaited<ReturnType<typeof accountEnvironment>>,
    session: SessionPayload
  ) => Promise<T>
): Promise<ActionResult<T>> {
  try {
    const session = await getSession();
    if (!session || typeof expectedAccount !== 'string')
      return { success: false, code: 'UNAUTHORIZED', error: 'UNAUTHORIZED' };
    const mismatch = accountMismatch(session, expectedAccount);
    if (mismatch) return mismatch;
    const env = await accountEnvironment(await headers());
    return { success: true, data: await operation(env, session) };
  } catch (error) {
    if (error instanceof AccountManagementError)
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
    logger.error('Account management operation failed');
    return { success: false, code: 'INTERNAL_ERROR', error: 'INTERNAL_ERROR' };
  }
}
