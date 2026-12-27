import type { ActionResult } from '@/actions/types';
import { ROUTES } from '@/constants/routes';
import type { LoginInput, RegisterInput } from '@/lib/validation';

type SessionCommand =
  | { action: 'login'; input: LoginInput }
  | { action: 'register'; input: RegisterInput }
  | { action: 'logout' };

async function changeSession(command: SessionCommand): Promise<ActionResult<null>> {
  const response = await fetch(ROUTES.WEB_SESSION, {
    method: 'POST',
    mode: 'same-origin',
    credentials: 'same-origin',
    cache: 'no-store',
    redirect: 'error',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(command),
  });
  if (response.status === 204) return { success: true, data: null };
  if (!response.ok && response.headers.get('content-type')?.startsWith('application/json')) {
    const failure: ActionResult<null> = await response.json();
    if (failure?.success === false) return failure;
  }
  // Never treat an unexpected response (e.g. an offline page) as a session change.
  return {
    success: false,
    error: '',
    code: response.status === 400 ? 'VALIDATION_ERROR' : 'INTERNAL_ERROR',
  };
}

export const login = (input: LoginInput) => changeSession({ action: 'login', input });
export const register = (input: RegisterInput) => changeSession({ action: 'register', input });
export const logout = () => changeSession({ action: 'logout' });
