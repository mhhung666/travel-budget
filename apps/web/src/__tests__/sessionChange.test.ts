import { afterEach, expect, it, vi } from 'vitest';
import { login, logout, register } from '@/lib/webSession';
import { checkTabAccount, onSessionChange } from '@/lib/sessionChange';

const input = { username: 'local-traveller', password: 'password example' };
const signup = { ...input, email: 'owner@example.invalid', display_name: 'Member' };
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('signals other documents only after confirmed cookie changes and never stores credentials', async () => {
  const changed = vi.fn();
  const stop = onSessionChange(changed);
  const set = vi.spyOn(Storage.prototype, 'setItem');
  const request = vi.fn();
  vi.stubGlobal('fetch', request);
  try {
    request.mockResolvedValueOnce(new Response(null, { status: 401 }));
    await login(input);
    request.mockResolvedValueOnce(new Response(null, { status: 201 }));
    await register(signup);
    request.mockRejectedValueOnce(new Error('offline'));
    await logout();
    expect(set).not.toHaveBeenCalled();
    for (const commit of [() => login(input), () => register(signup), logout]) {
      request.mockResolvedValueOnce(new Response(null, { status: 204 }));
      expect(await commit()).toEqual({ success: true, data: null });
    }
    expect(set.mock.calls).toEqual(
      Array.from({ length: 3 }, () => ['travel-budget:session-changed', 'changed'])
    );
    expect(localStorage.getItem('travel-budget:session-changed')).toBeNull();
    expect(changed).not.toHaveBeenCalled();
    const refusal = { success: false, error: 'ACCOUNT_CHANGED', code: 'UNAUTHORIZED' } as const;
    expect(checkTabAccount(refusal)).toBe(refusal);
    expect(changed).toHaveBeenCalledOnce();
    expect(set).toHaveBeenCalledTimes(3);
    stop();
    checkTabAccount(refusal);
    expect(changed).toHaveBeenCalledOnce();
  } finally {
    stop();
  }
});

it('does not turn a confirmed login into a failed one if the browser denies storage', async () => {
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('denied');
  });
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(null, { status: 204 }))
  );
  expect(await login(input)).toEqual({ success: true, data: null });
});
