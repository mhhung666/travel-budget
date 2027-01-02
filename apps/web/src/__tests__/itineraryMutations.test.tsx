import type { PropsWithChildren } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import { tripKeys } from '@/hooks/queries/keys';
import { useItineraryMutations } from '@/hooks/queries/useItineraryMutations';

const actions = vi.hoisted(() => ({
  create: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
  activity: vi.fn(),
}));
vi.mock('@/actions', () => ({
  createItineraryDay: actions.create,
  deleteItineraryDay: actions.remove,
  updateItineraryDay: actions.update,
  mutateItineraryActivity: actions.activity,
}));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));
afterEach(cleanup);

function setup() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const keys = [
    tripKeys.detail('trip'),
    tripKeys.list,
    tripKeys.visitedPlacesFor(null, '2027-01-01'),
    tripKeys.mapRoute('member-trip-id'),
    tripKeys.itinerary('trip'),
    tripKeys.photos('trip'),
    tripKeys.expenses('trip'),
    tripKeys.activityExpenses('trip'),
    tripKeys.stats('trip'),
  ];
  keys.forEach((key) => client.setQueryData(key, []));
  const wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return { client, ...renderHook(() => useItineraryMutations('trip'), { wrapper }) };
}

it('refreshes trip dates after another admin removes the start date', async () => {
  actions.create.mockResolvedValue({
    success: false,
    error: 'missing start',
    code: 'TRIP_START_DATE_REQUIRED',
  });
  const { client, result } = setup();
  await act(async () => {
    await expect(
      result.current.create.mutateAsync({ title: 'Draft', content: '' })
    ).rejects.toMatchObject({ code: 'TRIP_START_DATE_REQUIRED' });
  });
  expect(client.getQueryState(tripKeys.detail('trip'))?.isInvalidated).toBe(true);
  expect(client.getQueryState(tripKeys.itinerary('trip'))?.isInvalidated).toBe(true);
});

it('invalidates cached expense relations and statistics after deleting a day', async () => {
  actions.remove.mockResolvedValue({ success: true, data: null });
  const { client, result } = setup();
  await act(async () => {
    await result.current.remove.mutateAsync('day');
  });
  for (const key of [
    tripKeys.mapRoute('member-trip-id'),
    tripKeys.list,
    tripKeys.itinerary('trip'),
    tripKeys.photos('trip'),
    tripKeys.expenses('trip'),
    tripKeys.activityExpenses('trip'),
    tripKeys.stats('trip'),
  ]) {
    expect(client.getQueryState(key)?.isInvalidated).toBe(true);
  }
});

it('refreshes the map and the card when a day area changes, even from the code route', async () => {
  const { client, result } = setup();
  const day = { id: 'day', day_number: 2, revision: 2, location: null, activities: [] };
  actions.update.mockResolvedValueOnce({ success: true, data: day });
  await act(async () => {
    await result.current.update.mutateAsync({
      dayId: 'day',
      data: { location: null, expected_revision: 1 },
    });
  });
  expect(client.getQueryState(tripKeys.mapRoute('member-trip-id'))?.isInvalidated).toBe(true);
  expect(client.getQueryState(tripKeys.list)?.isInvalidated).toBe(true);
});

it('refreshes the movement and its warnings on activity edits without reloading card totals', async () => {
  const { client, result } = setup();
  const day = { id: 'day', day_number: 1, revision: 2, activities: [] };
  actions.activity.mockResolvedValueOnce({ success: true, data: day });
  await act(async () => {
    await result.current.mutateActivity.mutateAsync({
      dayId: 'day',
      data: { operation: 'delete', activity_id: 'a', expected_activity_revision: 1 },
    });
  });
  expect(client.getQueryState(tripKeys.mapRoute('member-trip-id'))?.isInvalidated).toBe(true);
  expect(client.getQueryState(tripKeys.visitedPlacesFor(null, '2027-01-01'))?.isInvalidated).toBe(
    true
  );
  expect(client.getQueryState(tripKeys.list)?.isInvalidated).toBe(false);
});

it('publishes server revisions in day order before success, ignores late revisions and removes deleted days', async () => {
  const { client, result } = setup();
  const key = tripKeys.itinerary('trip');
  const third = { id: '3', day_number: 3, revision: 1, activities: [] };
  const day = { id: '1', day_number: 1, revision: 1, activities: [] };
  client.setQueryData(key, [third]);
  actions.create.mockResolvedValue({ success: true, data: day });
  await act(async () => {
    await result.current.create.mutateAsync({ title: 'Day 1', content: '' });
  });
  expect(client.getQueryData(key)).toEqual([day, third]);
  const updated = { ...day, revision: 3, activities: [{ id: 'A', title: 'Boarding' }] };
  actions.activity
    .mockResolvedValueOnce({ success: true, data: updated })
    .mockResolvedValueOnce({ success: true, data: { ...day, revision: 2 } });
  for (const id of ['a', 'b']) {
    await act(async () => {
      await result.current.mutateActivity.mutateAsync({
        dayId: '1',
        data: { operation: 'delete', activity_id: id, expected_activity_revision: 1 },
      });
    });
    expect(client.getQueryData(key)).toEqual([updated, third]);
  }
  actions.remove.mockResolvedValue({ success: true, data: null });
  await act(async () => {
    await result.current.remove.mutateAsync('1');
  });
  expect(client.getQueryData(key)).toEqual([third]);
  client.clear();
  await act(async () => {
    await result.current.create.mutateAsync({ title: 'Late', content: '' });
  });
  expect(client.getQueryData(key)).toBeUndefined();
});
