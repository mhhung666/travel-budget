import { type PropsWithChildren } from 'react';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import { tripKeys } from '@/hooks/queries/keys';
import { tripListQuery } from '@/hooks/queries/tripListCache';
import { useMemberMutations } from '@/hooks/queries/useMemberMutations';
import { useNoteMutations } from '@/hooks/queries/useNotes';
import { invalidateExpenseDerived } from '@/lib/offlineMutations';

const h = vi.hoisted(() => ({ getTrips: vi.fn(), add: vi.fn(), note: vi.fn() }));
vi.mock('@/actions', () => ({ getTrips: h.getTrips, addVirtualMember: h.add, createNote: h.note }));
vi.mock('@/hooks/queries/fetcher', () => ({ clearTripAccessModes: vi.fn() }));
const id = '1'.repeat(24);
const code = 'tripabc1';
const trip = {
  id,
  hash_code: code,
  member_count: 1,
  my_spent: 0,
  my_balance: 0,
  ledger: { baseCurrency: 'TWD', moneyScale: 2 },
};
function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  client.setQueryData(tripKeys.list, [trip]);
  client.setQueryData(tripKeys.members(code), [{ id: 'me' }]);
  client.setQueryData(tripKeys.shell(code), { ...trip, role: 'admin' });
  client.setQueryData(tripKeys.shell(id), { ...trip, role: 'admin' });
  return { client, wrapper };
}
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it('keeps the roster, disabled quick-add list and alternate trip route consistent after a virtual member and equal split', async () => {
  const { client, wrapper } = setup();
  const member = { id: 'virtual', display_name: 'A', is_virtual: true };
  h.add.mockResolvedValue({ success: true, data: member });
  h.getTrips.mockReturnValueOnce(new Promise(() => {}));
  const { result } = renderHook(
    () => {
      useQuery({ ...tripListQuery, enabled: false });
      return useMemberMutations(code);
    },
    { wrapper }
  );
  await act(async () => {
    await result.current.addVirtual.mutateAsync('A');
  });
  expect(client.getQueryData(tripKeys.members(code))).toEqual([{ id: 'me' }, member]);
  expect(client.getQueryData(tripKeys.list)).toMatchObject([{ member_count: 2 }]);
  expect(client.getQueryData(tripKeys.shell(code))).toMatchObject({ member_count: 2 });
  expect(client.getQueryState(tripKeys.shell(id))?.isInvalidated).toBe(true);
  expect(h.getTrips).toHaveBeenCalledOnce();
  const summary = { ...trip, member_count: 2, my_spent: 500, my_balance: 500 };
  h.getTrips.mockResolvedValue({ success: true, data: [summary] });
  await act(async () => {
    expect(await invalidateExpenseDerived(client, id)).toBe(true);
  });
  await waitFor(() => expect(client.getQueryData(tripKeys.list)).toEqual([summary]));
  await act(async () => {
    expect(await invalidateExpenseDerived(client, id)).toBe(true);
  });
  await waitFor(() => expect(client.isFetching()).toBe(0));
  expect(client.getQueryData(tripKeys.list)).toEqual([summary]);
  client.clear();
});

it('never publishes a rejected member and does not repopulate removed caches with a late success', async () => {
  const { client, wrapper } = setup();
  h.add.mockResolvedValueOnce({ success: false, error: 'FORBIDDEN' });
  const { result } = renderHook(() => useMemberMutations(code), { wrapper });
  await act(async () => {
    await expect(result.current.addVirtual.mutateAsync('A')).rejects.toThrow();
  });
  expect(client.getQueryData(tripKeys.members(code))).toEqual([{ id: 'me' }]);
  client.clear();
  h.add.mockResolvedValueOnce({ success: true, data: { id: 'late' } });
  await act(async () => {
    await result.current.addVirtual.mutateAsync('A');
  });
  expect(client.getQueryData(tripKeys.members(code))).toBeUndefined();
  expect(client.getQueryData(tripKeys.list)).toBeUndefined();
  expect(h.getTrips).not.toHaveBeenCalled();
});

it('displays a new shared note once below pinned notes without waiting for a second read', async () => {
  const { client, wrapper } = setup();
  const pinned = { id: '1', pinned: true },
    previous = { id: '2', pinned: false },
    note = { id: '3', text: 'Airport', pinned: false };
  client.setQueryData(tripKeys.notes(id), [pinned, previous]);
  h.note.mockResolvedValue({ success: true, data: note });
  const { result } = renderHook(() => useNoteMutations(id), { wrapper });
  await act(async () => {
    await result.current.create.mutateAsync({ text: 'Airport' });
    await result.current.create.mutateAsync({ text: 'Airport' });
  });
  expect(client.getQueryData(tripKeys.notes(id))).toEqual([pinned, note, previous]);
  client.clear();
});
