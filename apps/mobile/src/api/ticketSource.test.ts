import { expect, it, vi } from 'vitest';
import { ticketKinds } from '@travel-budget/contracts';
import { DraftCatalog } from '@/features/localDrafts/catalog';
import { ApiClient, type Fetcher } from './client';
import { SessionManager } from './session';
import { ticketSource } from './ticketSource';

it('requests supported kinds on the member wallet only and keeps attachment paths unchanged', async () => {
  const user = { id: '1'.repeat(24), username: 'ann', displayName: 'Ann' };
  const tripId = '2'.repeat(24);
  const activityId = '3'.repeat(24);
  const file = { id: 'a'.repeat(64), contentType: 'image/png', size: 200 };
  const item = {
    activityId,
    dayNumber: 1,
    date: '2026-12-20',
    time: '14:00',
    title: 'Gallery',
    type: 'sightseeing',
    files: [file],
    confirmationCode: 'PRIVATE',
    ticketDetails: { kind: 'attraction', fields: { entrySlot: '14:30', ticketCount: '2' } },
  };
  const ok = (data: unknown) => Response.json({ data });
  const fetcher = vi
    .fn<Fetcher>()
    .mockResolvedValueOnce(
      ok({ user, accessToken: 'access', refreshToken: 'refresh', expiresIn: 900 })
    )
    .mockResolvedValueOnce(ok({ tripId, items: [item] }))
    .mockResolvedValueOnce(
      ok({
        ...file,
        activityId,
        url: 'https://file.example/ticket',
        expiresAt: Date.now() + 300000,
      })
    );
  const manager = new SessionManager(
    new ApiClient('https://test.example/api/v1', fetcher),
    { get: vi.fn(), set: vi.fn(), clear: vi.fn() },
    vi.fn()
  );
  await manager.login(user.username, 'password');
  const openStore = vi.fn();
  const source = ticketSource(manager, user.id, tripId, new DraftCatalog(openStore));
  const signal = new AbortController().signal;
  expect((await source.list(signal)).items).toEqual([item]);
  await source.file(activityId, file.id, signal);
  const path = 'https://test.example/api/v2/trips/' + tripId + '/itinerary/tickets';
  expect(fetcher.mock.calls[1][0]).toBe(path + '?ticketKinds=' + ticketKinds.join(','));
  expect(fetcher.mock.calls[2][0]).toBe(path + '/' + activityId + '/' + file.id);
  expect(openStore).not.toHaveBeenCalled();
});
