import { beforeEach, expect, it, vi } from 'vitest';
import type { Trip } from '@/api/contracts';
import { useTripShareEstimates } from './useTripShareEstimates';

const h = vi.hoisted(() => ({
  queries: vi.fn(),
  requestAs: vi.fn(),
  actor: 'a'.repeat(24),
  online: true,
  focused: true,
  status: 'signedIn',
}));
vi.mock('@tanstack/react-query', () => ({ useQueries: h.queries }));
vi.mock('expo-router', () => ({ useIsFocused: () => h.focused }));
vi.mock('@/features/auth/AuthProvider', () => ({
  useAuth: () => ({
    status: h.status,
    user: { id: h.actor },
    manager: {
      api: { environment: 'isolated' },
      getSignInVersion: () => 7,
      requestAs: h.requestAs,
    },
  }),
}));
vi.mock('@/providers/useOnline', () => ({ useOnline: () => h.online }));

const trip = {
  id: 'b'.repeat(24),
  mySpent: 8,
  ledger: { baseCurrency: 'USD', moneyScale: 2 },
} as Trip;
const item = { tripId: trip.id, mySpent: 8, displayAmount: 256, ledger: trip.ledger };
beforeEach(() => {
  h.queries.mockReset().mockReturnValue([]);
  h.requestAs.mockReset();
  h.status = 'signedIn';
  h.online = h.focused = true;
});
it('only queries visible, nonzero shares in the current account and sign-in', async () => {
  useTripShareEstimates([trip, { ...trip, id: 'ignored', mySpent: 0 }], 14);
  const [query] = h.queries.mock.calls[0][0].queries;
  expect(query.queryKey).toEqual([
    'isolated',
    h.actor,
    'trip-share-estimates',
    7,
    14,
    [trip.id],
    -new Date().getTimezoneOffset(),
  ]);
  const { signal } = new AbortController();
  await query.queryFn({ signal });
  expect(h.requestAs).toHaveBeenCalledWith(
    h.actor,
    '/me/trip-share-estimates?tripId=' +
      trip.id +
      '&offsetMinutes=' +
      -new Date().getTimezoneOffset(),
    expect.anything(),
    { signal }
  );
  h.online = false;
  useTripShareEstimates([trip], 14);
  h.online = true;
  h.focused = false;
  useTripShareEstimates([trip], 14);
  h.focused = true;
  h.status = 'local';
  useTripShareEstimates([trip], 14);
  for (const [opts] of h.queries.mock.calls.slice(1)) expect(opts.queries).toEqual([]);
});

const data = { displayCurrency: 'TWD', items: [item] };
it('matches a complete estimate to the visible share', () => {
  h.queries.mockReturnValue([{ data }]);
  expect(useTripShareEstimates([trip], 1).get(trip.id)).toEqual({ amount: 256, currency: 'TWD' });
});
it.each([
  { mySpent: 9 },
  { id: 'other' },
  { ledger: { baseCurrency: 'EUR', moneyScale: 2 as const } },
])('never associates estimates with a different amount, unit or trip %o', (change) => {
  h.queries.mockReturnValue([{ data }]);
  expect(useTripShareEstimates([{ ...trip, ...change }], 2).size).toBe(0);
});
it.each([{ isFetching: true }, { isError: true }])('hides stale estimates %o', (status) => {
  h.queries.mockReturnValue([{ data, ...status }]);
  expect(useTripShareEstimates([trip], 1).size).toBe(0);
});
