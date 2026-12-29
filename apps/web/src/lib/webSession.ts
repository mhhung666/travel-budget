import type { ActionResult, ErrorCode } from '@/actions/types';
import { announceSessionChange, checkTabAccount } from './sessionChange';
import { ROUTES } from '@/constants/routes';
import type { LoginInput, RegisterInput } from '@/lib/validation';

type SessionCommand =
  | { action: 'login'; input: LoginInput }
  | { action: 'register'; input: RegisterInput }
  | { action: 'logout'; expectedAccount?: string };

const errors: Partial<Record<number, ErrorCode>> = {
  400: 'VALIDATION_ERROR',
  401: 'UNAUTHORIZED',
  409: 'CONFLICT',
  429: 'RATE_LIMITED',
};

async function changeSession(
  command: SessionCommand
): Promise<ActionResult<null | 'loginRequired'>> {
  const response = await fetch(ROUTES.WEB_SESSION, {
    method: 'POST',
    mode: 'same-origin',
    credentials: 'same-origin',
    cache: 'no-store',
    redirect: 'error',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(command),
  }).catch(() => null);
  if (response?.status === 204) {
    announceSessionChange();
    return { success: true, data: null };
  }
  if (response?.status === 201 && command.action === 'register')
    return { success: true, data: 'loginRequired' };

  // Never display raw network errors or bodies from intermediary/offline pages.
  const code = errors[response?.status ?? 0] ?? 'INTERNAL_ERROR';
  if (
    command.action === 'logout' &&
    command.expectedAccount !== undefined &&
    code === 'UNAUTHORIZED'
  )
    return checkTabAccount({ success: false, code, error: 'ACCOUNT_CHANGED' });
  const retryAfter = Number(response?.headers.get('retry-after'));
  return {
    success: false,
    error: code,
    code,
    ...(code === 'RATE_LIMITED' &&
      Number.isSafeInteger(retryAfter) &&
      retryAfter > 0 && { retryAfter }),
  };
}

export const login = (input: LoginInput) => changeSession({ action: 'login', input });
export const register = (input: RegisterInput) => changeSession({ action: 'register', input });
export const logout = (expectedAccount?: string) =>
  changeSession({ action: 'logout', expectedAccount });

/** A status check cannot sign out a replacement login or repeat a deletion. */
export async function checkDeletionResult(expectedAccount: string, requestId: string) {
  const response = await fetch(ROUTES.WEB_SESSION, {
    method: 'POST',
    mode: 'same-origin',
    credentials: 'same-origin',
    cache: 'no-store',
    redirect: 'error',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'deletionStatus', expectedAccount, requestId }),
  });
  if (response.status === 204) return 'deleted';
  if (response.status === 404) return 'unconfirmed';
  return response.status === 401 ? 'signedOut' : 'unknown';
}
