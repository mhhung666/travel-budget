import { QueryClient } from '@tanstack/react-query';
import { travelMapSchema, type MapTrip } from '@travel-budget/contracts';
import { expect, it, vi } from 'vitest';
import { DraftCatalog } from '@/features/localDrafts/catalog';
import type { DraftTripStore } from '@/storage/draftTrips';
import { travelMapOptions } from './queries';

const date = '2026-01-01';
const scope = { environment: 'fixture', accountId: 'me' };
const trip: MapTrip = {
  id: '1'.repeat(24),
  name: 'Only a member can see this',
  planned: false,
  stops: [],
  startDate: date,
  endDate: null,
};
const other = { ...trip, id: '2'.repeat(24) };

function setup() {
  const catalog = new DraftCatalog(async () => ({ deny: vi.fn() }) as unknown as DraftTripStore);
  const manager = {
    api: { environment: scope.environment },
    getSignInVersion: () => 2,
    requestAs: vi.fn().mockResolvedValue({ trips: [trip, other] }),
  };
  const options = travelMapOptions(manager, scope.accountId, date, catalog);
  return { catalog, manager, options, client: new QueryClient() };
}

it('keys by server, actor, login and day, requests only the local date, and avoids durable cache', async () => {
  const { catalog, manager, options, client } = setup();
  const key = (source = manager, user = 'me', today = date) =>
    travelMapOptions(source, user, today, catalog).queryKey;
  expect(options.queryKey).not.toEqual(key({ ...manager, api: { environment: 'other' } }));
  expect(options.queryKey).not.toEqual(key(manager, 'other'));
  expect(options.queryKey).not.toEqual(key({ ...manager, getSignInVersion: () => 3 }));
  expect(options.queryKey).not.toEqual(key(manager, 'me', '2025-12-31'));
  expect(options.gcTime).toBe(0);
  expect(options.refetchOnMount).toBe('always');
  expect(options.retry).toBe(false);
  await expect(client.fetchQuery(options)).resolves.toEqual([trip, other]);
  expect(manager.requestAs).toHaveBeenCalledExactlyOnceWith(
    'me',
    '/me/map?date=' + date,
    travelMapSchema,
    { signal: expect.any(AbortSignal) }
  );
});

it('suppresses denied trips without affecting another account', async () => {
  const { catalog, options, client } = setup();
  await catalog.deny(scope, trip.id);
  await catalog.deny({ ...scope, accountId: 'other' }, other.id);
  await expect(client.fetchQuery(options)).resolves.toEqual([other]);
});
it('rejects a response that started before access was revoked', async () => {
  const { catalog, manager, options, client } = setup();
  const pending = Promise.withResolvers<{ trips: MapTrip[] }>();
  manager.requestAs.mockReturnValueOnce(pending.promise);
  const result = client.fetchQuery(options);
  await catalog.deny(scope, trip.id);
  pending.resolve({ trips: [trip] });
  await expect(result).rejects.toMatchObject({ code: 'CANCELLED' });
  expect(client.getQueryData(options.queryKey)).toBeUndefined();
});
it('aborts member reads on unmount and never restores a late result', async () => {
  const { manager, options, client } = setup();
  const pending = Promise.withResolvers<{ trips: MapTrip[] }>();
  manager.requestAs.mockReturnValueOnce(pending.promise);
  const result = client.fetchQuery(options).catch(() => undefined);
  await client.cancelQueries({ queryKey: options.queryKey });
  expect(manager.requestAs.mock.calls[0][3].signal.aborted).toBe(true);
  pending.resolve({ trips: [trip] });
  await result;
  expect(client.getQueryData(options.queryKey)).toBeUndefined();
});
