import { beforeEach, expect, it, vi } from 'vitest';
import { type PersonalBudget, personalBudgetSchema } from '@travel-budget/contracts';
import { usePersonalBudget } from './usePersonalBudget';
import { ApiError } from '@/api/client';

type Options = {
  queryKey: unknown[];
  enabled: boolean;
  queryFn: (arg: { signal: AbortSignal }) => Promise<PersonalBudget>;
};
const h = vi.hoisted(() => ({
  active: true,
  online: true,
  focused: true,
  visible: true,
  version: 1,
  actor: 'member',
  query: vi.fn<(o: Options) => { data: PersonalBudget; isError?: boolean; isFetching?: boolean }>(),
  send: vi.fn(),
  before: vi.fn(),
  pause: vi.fn(),
}));
vi.mock('react', async (load) => ({
  ...(await load<typeof import('react')>()),
  useSyncExternalStore: (_: unknown, read: () => boolean) => read(),
}));
vi.mock('@tanstack/react-query', () => ({
  useQuery: h.query,
  focusManager: { subscribe: vi.fn(), isFocused: () => h.active },
}));
vi.mock('expo-router', () => ({ useIsFocused: () => h.focused }));
vi.mock('@/features/auth/AuthProvider', () => ({
  useAuth: () => ({
    manager: { getSignInVersion: () => h.version, api: { environment: 'test' }, requestAs: h.send },
    status: 'signedIn',
    user: h.actor ? { id: h.actor } : null,
  }),
}));
vi.mock('@/providers/useOnline', () => ({ useOnline: () => h.online }));
vi.mock('@/features/localDrafts/provider', () => ({
  useDraftCatalog: () => ({ catalog: { isVisible: () => h.visible } }),
}));
vi.mock('@/features/expenses/readGuard', () => ({
  expenseReadGuard: async () => h.before,
  expenseReadWait: (e: ApiError) => (e.status === 429 ? 3000 : 0),
}));
vi.mock('@/storage/pendingExpenseDatabase', () => ({
  openMutationStore: async () => ({ pause: h.pause }),
}));

const source = { tripId: 'a'.repeat(24), currency: 'TWD', spent: 10, total: 30, version: 1 };
const day = new Date(2026, 11, 17, 23, 59);
const row: PersonalBudget = {
  ...source,
  day: '2026-12-17',
  todaySpent: 2,
  ledger: { baseCurrency: 'TWD', moneyScale: 2 },
  startDate: null,
  endDate: null,
  display: null,
};
beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(h, {
    online: true,
    active: true,
    visible: true,
    focused: true,
    actor: 'member',
    version: 1,
  });
  h.query.mockReturnValue({ data: row });
  h.send.mockResolvedValue(row);
});
it('requests a session-bound estimate in local time, checks after receipt and discards it after leaving', async () => {
  expect(usePersonalBudget(source, day)).toEqual(row);
  const config = h.query.mock.calls[0][0];
  expect(config).toMatchObject({ enabled: true, gcTime: 0, retry: false });
  expect(config.queryKey.slice(0, 6)).toEqual([
    'test',
    'member',
    'personal-budget',
    source.tripId,
    1,
    1,
  ]);
  const signal = new AbortController().signal;
  await config.queryFn({ signal });
  expect(h.send).toHaveBeenCalledWith(
    'member',
    '/trips/' + source.tripId + '/personal-budget?offsetMinutes=' + -day.getTimezoneOffset(),
    personalBudgetSchema,
    { signal, beforeSend: h.before }
  );
  expect(h.before).toHaveBeenCalledOnce();
  h.version++;
  await expect(config.queryFn({ signal })).rejects.toThrow('CANCELLED');
  expect(h.send).toHaveBeenCalledOnce();
});
it.each(['active', 'online', 'focused', 'visible', 'actor'] as const)(
  'hides the estimate when %s disappears',
  (key) => {
    if (key === 'actor') h.actor = '';
    else h[key] = false;
    expect(usePersonalBudget(source, day)).toBeNull();
    expect(h.query.mock.calls[0][0].enabled).toBe(false);
  }
);
it.each([{ currency: 'USD' }, { total: null }, { spent: 9 }, { tripId: 'b'.repeat(24) }])(
  'rejects estimates after changing %o',
  (change) => {
    expect(usePersonalBudget({ ...source, ...change }, day)).toBeNull();
  }
);
it('never adds stale totals after a day change or a rejected refresh', () => {
  expect(usePersonalBudget(source, new Date(2026, 11, 18))).toBeNull();
  h.query.mockReturnValue({ data: row, isError: true });
  expect(usePersonalBudget(source, day)).toBeNull();
  h.query.mockReturnValue({ data: row, isFetching: true });
  expect(usePersonalBudget(source, day)).toBeNull();
});
it('observes the shared wait when the rate limit is reached', async () => {
  usePersonalBudget(source, day);
  const config = h.query.mock.calls[0][0];
  h.send.mockRejectedValueOnce(new ApiError('RATE_LIMITED', 429));
  await expect(config.queryFn({ signal: new AbortController().signal })).rejects.toThrow(
    'RATE_LIMITED'
  );
  expect(h.pause).toHaveBeenCalledWith({ environment: 'test', accountId: 'member' }, 3000);
});
