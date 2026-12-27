import type { PropsWithChildren } from 'react';
import { IsRestoringProvider, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useOverviewPrefetch } from '@/components/layout/useOverviewPrefetch';
import { ROUTES } from '@/constants/routes';
import { tripKeys } from '@/hooks/queries/keys';
import { localDateKey } from '@/lib/tripStatus';

const session = vi.hoisted(() => ({ scope: 'user:a', online: true }));
vi.mock('@/components/providers/QueryProvider', () => ({ usePrivateScope: () => session.scope }));
vi.mock('@/hooks/useOnlineStatus', () => ({ useOnlineStatus: () => session.online }));

const client = new QueryClient();
afterEach(() => {
  cleanup();
  client.clear();
  session.scope = 'user:a';
  session.online = true;
});

function mount(userId = 'a', restoring = false) {
  return renderHook(() => useOverviewPrefetch(userId), {
    wrapper: ({ children }: PropsWithChildren) => (
      <QueryClientProvider client={client}>
        <IsRestoringProvider value={restoring}>{children}</IsRestoringProvider>
      </QueryClientProvider>
    ),
  });
}

it('only prefetches overview routes with the matching cached data, without starting or pinning queries', async () => {
  const { result } = mount();
  expect(result.current(ROUTES.TRIPS)).toBeUndefined();
  expect(result.current(ROUTES.MAP)).toBeUndefined();
  const cache = client.getQueryCache();
  expect(cache.getAll()).toHaveLength(0);
  act(() => {
    client.setQueryData(tripKeys.list, [{ id: 't' }], { updatedAt: 1 });
    client.setQueryData(tripKeys.visitedPlacesFor(null, '2000-02-02'), []);
    client.setQueryData(tripKeys.visitedPlacesFor(2025, localDateKey()), []);
  });
  expect(result.current(ROUTES.TRIPS)).toBe(true);
  expect(result.current(ROUTES.MAP)).toBeUndefined();
  const places = tripKeys.visitedPlacesFor(null, localDateKey());
  act(() => {
    client.setQueryData(places, [], { updatedAt: 1 });
  });
  expect(result.current(ROUTES.MAP)).toBe(true);
  for (const href of [ROUTES.STATS, ROUTES.SETTINGS, ROUTES.TRIP_DETAIL('t')]) {
    expect(result.current(href)).toBeUndefined();
  }
  expect(cache.getAll().every((q) => q.getObserversCount() === 0)).toBe(true);
  expect(client.isFetching()).toBe(0);
  await act(() => client.invalidateQueries({ queryKey: tripKeys.visitedPlaces }));
  expect(result.current(ROUTES.MAP)).toBeUndefined();
  expect(result.current(ROUTES.TRIPS)).toBe(true);
  act(() => client.clear());
  expect(result.current(ROUTES.TRIPS)).toBeUndefined();
});

it.each([
  ['other user', 'user:b', true, false],
  ['guest', '', true, false],
  ['offline', 'user:a', false, false],
  ['restoring', 'user:a', true, true],
] as const)('does not request a full route prefetch when %s', (_, scope, online, restoring) => {
  session.scope = scope;
  session.online = online;
  client.setQueryData(tripKeys.list, [{ id: 'private' }]);
  client.setQueryData(tripKeys.visitedPlacesFor(null, localDateKey()), []);
  const { result } = mount('a', restoring);
  expect(result.current(ROUTES.TRIPS)).toBeUndefined();
  expect(result.current(ROUTES.MAP)).toBeUndefined();
});
