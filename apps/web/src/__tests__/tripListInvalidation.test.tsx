vi.mock('@/lib/confirmedWebWrites', () => ({ confirmWebWrite: vi.fn(async () => ({})) }));
import type { PropsWithChildren } from 'react';
import { act, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { tripKeys } from '@/hooks/queries/keys';
import { invalidateExpenseDerived } from '@/lib/offlineMutations';

const recordPayment = vi.hoisted(() => vi.fn());
const deletePayment = vi.hoisted(() => vi.fn());
const setTripBudget = vi.hoisted(() => vi.fn());
const updateTrip = vi.hoisted(() => vi.fn());
const getTrips = vi.hoisted(() => vi.fn());
vi.mock('@/actions', () => ({
  recordPayment,
  deletePayment,
  remindPayment: vi.fn(),
  setTripBudget,
  updateTrip,
  getTrips,
  deleteTrip: vi.fn(),
  regenerateHashCode: vi.fn(),
  archiveTrip: vi.fn(),
  unarchiveTrip: vi.fn(),
  setTripCurrencySettings: vi.fn(),
  createExpense: vi.fn(),
}));
vi.mock('@/lib/productEvents', () => ({ trackProductEvent: vi.fn() }));
import { usePaymentMutations } from '@/hooks/queries/usePaymentMutations';
import { useTripMutations } from '@/hooks/queries/useTripMutations';

let client: QueryClient;
const wrapper = ({ children }: PropsWithChildren) => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
);

function seedList() {
  client.setQueryData(tripKeys.list, []);
  expect(client.getQueryState(tripKeys.list)?.isInvalidated).toBe(false);
}

beforeEach(() => {
  vi.clearAllMocks();
  client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
});

// 首頁卡片的「我的花費／結算狀態」來自 tripKeys.list，改動這些資料後必須重抓。
describe('trips list summary invalidation', () => {
  it.each(['trip', 'code123'])(
    'publishes an edit from %s before refreshing and ignores stale reads',
    async (route) => {
      const original = {
        id: 'trip',
        hash_code: 'code123',
        name: 'Old',
        start_date: null,
        end_date: null,
      };
      const card = { ...original, my_spent: 500, my_balance: -120, member_count: 2 };
      const anchor = { ...original, id: 'unrelated' };
      const shell = {
        ...original,
        role: 'admin',
        total_spent: 500,
        expenseProjection: { ongoing: 1 },
      };
      const next = { name: 'Saved', start_date: '2027-01-02', end_date: '2027-01-04' };
      const saved = { ...original, ...next, budget: { total: 2000 }, description: 'Member edit' };
      client.setQueryData(tripKeys.list, [card, anchor]);
      for (const id of ['trip', 'code123']) {
        client.setQueryData(tripKeys.shell(id), shell);
        client.setQueryData(tripKeys.detail(id), original);
      }
      const late = Promise.withResolvers<void>();
      const outdated = [
        client.fetchQuery({
          queryKey: tripKeys.list,
          queryFn: async () => {
            await late.promise;
            return [card];
          },
        }),
        client.fetchQuery({
          queryKey: tripKeys.shell(route),
          queryFn: async () => {
            await late.promise;
            return shell;
          },
        }),
        client.fetchQuery({
          queryKey: tripKeys.detail(route),
          queryFn: async () => {
            await late.promise;
            return original;
          },
        }),
      ].map((p) => p.catch(() => undefined));
      getTrips.mockReturnValueOnce(new Promise(() => {}));
      updateTrip.mockResolvedValueOnce({ success: true, data: saved });
      const { result } = renderHook(() => useTripMutations(route), { wrapper });
      await act(() =>
        result.current.update.mutateAsync({ name: ' Saved ', start_date: next.start_date })
      );
      expect(client.getQueryData(tripKeys.shell(route))).toEqual({ ...shell, ...next });
      expect(client.getQueryData(tripKeys.list)).toEqual([{ ...card, ...next }, anchor]);
      late.resolve();
      await Promise.all(outdated);
      for (const id of ['trip', 'code123']) {
        expect(client.getQueryData(tripKeys.shell(id))).toEqual({ ...shell, ...next });
        expect(client.getQueryData(tripKeys.detail(id))).toEqual(
          id === route ? saved : { ...original, ...next }
        );
      }
      expect(client.getQueryData(tripKeys.list)).toEqual([{ ...card, ...next }, anchor]);
      expect(updateTrip).toHaveBeenCalledOnce();
      client.clear();
    }
  );

  it('keeps the previous title on a rejected edit and never restores cleared data on a late success', async () => {
    client.setQueryData(tripKeys.shell('trip'), { id: 'trip', name: 'Old' });
    const { result } = renderHook(() => useTripMutations('trip'), { wrapper });
    updateTrip.mockResolvedValueOnce({ success: false, error: 'FORBIDDEN' });
    await act(async () => {
      await expect(result.current.update.mutateAsync({ name: 'New' })).rejects.toThrow('FORBIDDEN');
    });
    expect(client.getQueryData(tripKeys.shell('trip'))).toMatchObject({ name: 'Old' });
    const late = Promise.withResolvers<unknown>();
    updateTrip.mockReturnValueOnce(late.promise);
    await act(async () => {
      const edit = result.current.update.mutateAsync({ name: 'New' });
      client.clear();
      late.resolve({ success: true, data: { id: 'trip', hash_code: 'code123', name: 'New' } });
      await edit;
    });
    expect(client.getQueryCache().getAll()).toHaveLength(0);
  });

  it('expense changes invalidate the trips list', async () => {
    seedList();
    expect(await invalidateExpenseDerived(client, 'trip')).toBe(true);
    expect(client.getQueryState(tripKeys.list)?.isInvalidated).toBe(true);
  });

  it('recording and deleting a payment invalidate the trips list', async () => {
    recordPayment.mockResolvedValue({ success: true, data: {} });
    deletePayment.mockResolvedValue({ success: true, data: undefined });
    const { result } = renderHook(() => usePaymentMutations('trip'), { wrapper });

    seedList();
    await act(() => result.current.record.mutateAsync({ from: 'a', to: 'b', amount: 1 } as never));
    expect(client.getQueryState(tripKeys.list)?.isInvalidated).toBe(true);

    seedList();
    await act(() =>
      result.current.remove.mutateAsync({
        paymentId: 'p1',
        revision: 'a'.repeat(64),
        baseCurrency: 'TWD',
      })
    );
    expect(client.getQueryState(tripKeys.list)?.isInvalidated).toBe(true);
  });

  it('setting the budget invalidates the trips list', async () => {
    setTripBudget.mockResolvedValue({ success: true, data: { id: 'trip' } });
    const { result } = renderHook(() => useTripMutations('trip'), { wrapper });

    seedList();
    await act(() => result.current.setBudget.mutateAsync({ budget: 100 } as never));
    expect(client.getQueryState(tripKeys.list)?.isInvalidated).toBe(true);
  });
});
