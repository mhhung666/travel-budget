import type { PropsWithChildren } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import {
  QueryClient,
  QueryClientProvider,
  QueryObserver,
  notifyManager,
  onlineManager,
  dehydrate,
  hydrate,
} from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Expense, TripShell } from '@/types';
import { tripKeys } from '@/hooks/queries/keys';
import { registerOfflineMutationDefaults } from '@/lib/offlineMutations';
import { buildOptimisticExpense } from '@/lib/optimisticExpense';

const createLedgerExpense = vi.hoisted(() => vi.fn());
const getTrips = vi.hoisted(() => vi.fn());
vi.mock('@/actions', () => ({ createLedgerExpense, getTrips }));
vi.mock('@/lib/productEvents', () => ({ trackProductEvent: vi.fn() }));
import { useExpenseMutations } from '@/hooks/queries/useExpenseMutations';
const vars = {
  tripId: 'trip',
  contractVersion: 2 as const,
  input: {
    base_currency: 'TWD',
    payer_id: 'user',
    description: 'Dinner',
    original_amount: 100,
    currency: 'TWD',
    exchange_rate: 1,
    category: 'food',
    date: '2026-09-07',
    splits: [{ user_id: 'user', share_amount: 100 }],
  },
};
const saved = buildOptimisticExpense(vars.input, {
  tripId: 'trip',
  id: 'saved',
  members: [],
  createdAt: '2026-09-07T00:00:00Z',
});
const key = tripKeys.expenses('trip');
let client: QueryClient;
const extraClients: QueryClient[] = [];
const wrapper = ({ children }: PropsWithChildren) => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
);
function makeClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
}
beforeEach(() => {
  vi.clearAllMocks();
  onlineManager.setOnline(true);
  client = makeClient();
  registerOfflineMutationDefaults(client);
});
afterEach(() => {
  client.clear();
  for (const extra of extraClients) extra.clear();
  extraClients.length = 0;
  onlineManager.setOnline(true);
});
describe('expense optimistic and offline acceptance', () => {
  it('uses the ledger currency for offline entries even when the receipt currency differs', async () => {
    onlineManager.setOnline(false);
    const { result } = renderHook(() => useExpenseMutations('trip'), { wrapper });
    await act(async () => {
      await expect(
        result.current.create.enqueue({
          ...vars,
          input: { ...vars.input, base_currency: 'JPY', original_amount: 20, exchange_rate: 5 },
        })
      ).rejects.toThrow('ledger.onlineOnly');
      expect(client.getQueryData(key)).toBeUndefined();

      const input = { ...vars.input, currency: 'JPY', original_amount: 500, exchange_rate: 0.2 };
      createLedgerExpense.mockResolvedValueOnce({
        success: true,
        data: buildOptimisticExpense(input, {
          id: saved.id,
          tripId: vars.tripId,
          createdAt: saved.created_at,
          members: [],
        }),
      });
      const queued = await result.current.create.enqueue({ ...vars, input });
      expect(queued.wasOffline).toBe(true);
      expect(createLedgerExpense).not.toHaveBeenCalled();
      onlineManager.setOnline(true);
      await expect(queued.settled).resolves.toBe('saved');
      expect(createLedgerExpense).toHaveBeenCalledOnce();
      expect(client.getQueryData(key)).toMatchObject([{ currency: 'JPY', amount: 100 }]);
    });
  });

  it.each([true, false])(
    'separates local acknowledgement and server outcome (online=%s)',
    async (online) => {
      onlineManager.setOnline(online);
      let reply!: (value: unknown) => void;
      createLedgerExpense.mockReturnValueOnce(
        new Promise((resolve) => {
          reply = resolve;
        })
      );
      const { result } = renderHook(() => useExpenseMutations('trip'), { wrapper });
      const savedLocally = await result.current.create.enqueue(vars);
      expect(savedLocally.wasOffline).toBe(!online);
      expect(client.getQueryData<Expense[]>(key)?.[0].id).toMatch(/^optimistic_/);
      if (!online) {
        expect(createLedgerExpense).not.toHaveBeenCalled();
        onlineManager.setOnline(true);
      }
      await waitFor(() => expect(createLedgerExpense).toHaveBeenCalledOnce());
      reply(
        online ? { success: true, data: saved } : { success: false, error: 'VALIDATION_ERROR' }
      );
      await expect(savedLocally.settled).resolves.toBe(online ? 'saved' : 'rejected');
      expect(client.getQueryData(key)).toEqual(online ? [saved] : []);
    }
  );
  it.each([true, false])(
    'waits for visible trip totals without keeping a second pending row (read succeeds=%s)',
    async (success) => {
      const card = { id: 'trip', my_spent: 0, ledger: { baseCurrency: 'TWD', moneyScale: 2 } };
      client.setQueryData(tripKeys.list, [card]);
      const observer = new QueryObserver(client, { queryKey: tripKeys.list, staleTime: Infinity });
      const release = observer.subscribe(() => {});
      let reply!: (value: unknown) => void;
      getTrips.mockReturnValueOnce(new Promise((resolve) => (reply = resolve)));
      createLedgerExpense.mockResolvedValueOnce({ success: true, data: saved });
      const { result } = renderHook(() => useExpenseMutations('trip'), { wrapper });
      try {
        const submission = await result.current.create.enqueue(vars);
        const notice = vi.fn();
        void submission.settled.then(notice);
        await waitFor(() => expect(getTrips).toHaveBeenCalledOnce());
        expect(client.isMutating()).toBe(0);
        expect(client.getQueryData(key)).toEqual([saved]);
        expect(notice).not.toHaveBeenCalled();
        reply(
          success ? { success, data: [{ ...card, my_spent: 100 }] } : { success, error: 'timeout' }
        );
        await expect(submission.settled).resolves.toBe(success ? 'saved' : 'refreshFailed');
        expect(client.getQueryData(tripKeys.list)).toEqual([
          { ...card, my_spent: success ? 100 : 0 },
        ]);
        expect(createLedgerExpense).toHaveBeenCalledOnce();
        expect(client.getQueryData(key)).toEqual([saved]);
      } finally {
        release();
      }
    }
  );
  it('waits for cards reopened during a totals read and reports a real read error without resending', async () => {
    const card = { id: 'trip', my_spent: 0, ledger: { baseCurrency: 'TWD', moneyScale: 2 } };
    client.setQueryData(tripKeys.list, [card]);
    let finishList!: (value: unknown) => void;
    let finishRows!: (value: Expense[]) => void;
    getTrips.mockReturnValueOnce(new Promise((resolve) => (finishList = resolve)));
    createLedgerExpense.mockResolvedValueOnce({ success: true, data: saved });
    const release = new QueryObserver(client, {
      queryKey: key,
      initialData: [] as Expense[],
      staleTime: Infinity,
      queryFn: () => new Promise<Expense[]>((resolve) => (finishRows = resolve)),
    }).subscribe(() => {});
    const { result } = renderHook(() => useExpenseMutations('trip'), { wrapper });
    const submission = await result.current.create.enqueue(vars);
    const notice = vi.fn();
    void submission.settled.then(notice);
    await waitFor(() => expect(getTrips).toHaveBeenCalledOnce());
    const leaveCards = new QueryObserver(client, { queryKey: tripKeys.list }).subscribe(() => {});
    try {
      finishRows([saved]);
      await waitFor(() => expect(client.getQueryState(key)?.fetchStatus).toBe('idle'));
      expect(notice).not.toHaveBeenCalled();
      finishList({ success: false, error: 'timeout' });
      await expect(submission.settled).resolves.toBe('refreshFailed');
      expect(client.getQueryData(key)).toEqual([saved]);
      expect(createLedgerExpense).toHaveBeenCalledOnce();
      expect(getTrips).toHaveBeenCalledOnce();
    } finally {
      leaveCards();
      release();
    }
  });
  it('waits for an active alternate route without copying a private expense across routes', async () => {
    const other = tripKeys.expenses('code123');
    client.setQueryData(tripKeys.shell('trip'), { id: 'trip', hash_code: 'code123' });
    client.setQueryData(other, []);
    let finish!: (rows: Expense[]) => void;
    const read = vi.fn(() => new Promise<Expense[]>((resolve) => (finish = resolve)));
    const observer = new QueryObserver(client, {
      queryKey: other,
      queryFn: read,
      staleTime: Infinity,
    });
    const release = observer.subscribe(() => {});
    createLedgerExpense.mockResolvedValueOnce({ success: true, data: saved });
    const { result } = renderHook(() => useExpenseMutations('trip'), { wrapper });
    try {
      const submission = await result.current.create.enqueue(vars);
      const notice = vi.fn();
      void submission.settled.then(notice);
      await waitFor(() => expect(read).toHaveBeenCalledOnce());
      expect(client.getQueryData(other)).toEqual([]);
      expect(notice).not.toHaveBeenCalled();
      finish([saved]);
      await expect(submission.settled).resolves.toBe('saved');
      expect(client.getQueryData(other)).toEqual([saved]);
    } finally {
      release();
    }
  });
  it('shows an immediate placeholder and reconciles to the committed DTO', async () => {
    let resolve!: (value: unknown) => void;
    createLedgerExpense.mockReturnValue(
      new Promise((r) => {
        resolve = r;
      })
    );
    const { result } = renderHook(() => useExpenseMutations('trip'), { wrapper });
    act(() => result.current.create.mutate(vars));
    await waitFor(() =>
      expect(client.getQueryData<Expense[]>(key)?.[0].id).toMatch(/^optimistic_/)
    );
    expect(result.current.create.isPending).toBe(true);
    await act(async () => {
      resolve({ success: true, data: saved });
    });
    await waitFor(() => expect(result.current.create.isSuccess).toBe(true));
    expect(client.getQueryData(key)).toEqual([saved]);
  });
  it('notifies the summary and pending row before the form can close', async () => {
    onlineManager.setOnline(false);
    const shellKey = tripKeys.shell('trip');
    client.setQueryData(shellKey, { id: 'trip', expense_count: 0, total_spent: 0, today_spent: 0 });
    client.setQueryData(tripKeys.currentUser, { id: 'user' });
    const totals: (number | undefined)[] = [];
    const shown = vi.fn();
    const releaseSummary = new QueryObserver<TripShell>(client, {
      queryKey: shellKey,
      enabled: false,
    }).subscribe(notifyManager.batchCalls(({ data }) => shown(data?.total_spent)));
    const release = new QueryObserver<Expense[]>(client, {
      queryKey: key,
      enabled: false,
    }).subscribe(({ data }) => {
      if (data?.length) totals.push(client.getQueryData<TripShell>(shellKey)?.total_spent);
    });
    const { result } = renderHook(() => useExpenseMutations('trip'), { wrapper });
    try {
      await result.current.create.enqueue({
        ...vars,
        input: {
          ...vars.input,
          original_amount: 130,
          splits: [
            { user_id: 'user', share_amount: 65 },
            { user_id: 'friend', share_amount: 65 },
          ],
        },
      });
      expect(totals).toEqual([65]);
      expect(shown).toHaveBeenCalledWith(65);
      expect(createLedgerExpense).not.toHaveBeenCalled();
    } finally {
      releaseSummary();
      release();
    }
  });
  it('does not replace the second projection with the first server total during quick entry', async () => {
    const shellKey = tripKeys.shell('trip');
    const base = { id: 'trip', expense_count: 0, total_spent: 0, today_spent: 0 };
    client.setQueryData(shellKey, base);
    client.setQueryData(tripKeys.currentUser, { id: 'user' });
    const read = vi.fn(async () => ({ ...base, total_spent: 200, expense_count: 2 }));
    const observer = new QueryObserver(client, {
      queryKey: shellKey,
      queryFn: read,
      staleTime: Infinity,
    });
    const release = observer.subscribe(() => {});
    const replies: ((value: unknown) => void)[] = [];
    createLedgerExpense.mockImplementation(() => new Promise((resolve) => replies.push(resolve)));
    const { result } = renderHook(() => useExpenseMutations('trip'), { wrapper });
    try {
      const first = await result.current.create.enqueue(vars);
      const second = await result.current.create.enqueue(vars);
      await waitFor(() => expect(replies).toHaveLength(2));
      replies[0]({ success: true, data: saved });
      await waitFor(() => expect(client.isMutating()).toBe(1));
      expect(read).not.toHaveBeenCalled();
      expect(client.getQueryData(shellKey)).toMatchObject({ total_spent: 200 });
      replies[1]({ success: true, data: { ...saved, id: 'second' } });
      await expect(Promise.all([first.settled, second.settled])).resolves.toEqual([
        'saved',
        'saved',
      ]);
      expect(read).toHaveBeenCalledOnce();
      expect(client.getQueryData(shellKey)).toMatchObject({ total_spent: 200 });
    } finally {
      release();
    }
  });
  it('does not report a failed refresh when the next entry cancels an earlier totals read', async () => {
    const shellKey = tripKeys.shell('trip');
    const base = { id: 'trip', expense_count: 0, total_spent: 0, today_spent: 0 };
    client.setQueryData(shellKey, base);
    client.setQueryData(tripKeys.currentUser, { id: 'user' });
    const read = vi.fn(async () => ({ ...base, total_spent: 200, expense_count: 2 }));
    read.mockImplementationOnce(() => new Promise(() => {}));
    const release = new QueryObserver(client, {
      queryKey: shellKey,
      queryFn: read,
      staleTime: Infinity,
    }).subscribe(() => {});
    createLedgerExpense.mockResolvedValueOnce({ success: true, data: saved });
    createLedgerExpense.mockResolvedValueOnce({ success: true, data: { ...saved, id: 'second' } });
    const { result } = renderHook(() => useExpenseMutations('trip'), { wrapper });
    try {
      const first = await result.current.create.enqueue(vars);
      await waitFor(() => expect(read).toHaveBeenCalledOnce());
      const second = await result.current.create.enqueue(vars);
      await expect(Promise.all([first.settled, second.settled])).resolves.toEqual([
        'saved',
        'saved',
      ]);
      expect(client.getQueryData(shellKey)).toMatchObject({ total_spent: 200, expense_count: 2 });
      expect(client.getQueryData<Expense[]>(key)?.map((row) => row.id)).toEqual([
        'second',
        'saved',
      ]);
      expect(createLedgerExpense).toHaveBeenCalledTimes(2);
    } finally {
      release();
    }
  });
  it.each(['transport', 'server'])(
    'retries an ambiguous %s failure using one request key',
    async (failure) => {
      if (failure === 'transport')
        createLedgerExpense.mockRejectedValueOnce(new TypeError('Failed to fetch'));
      else
        createLedgerExpense.mockResolvedValueOnce({
          success: false,
          code: 'INTERNAL_ERROR',
          error: 'INTERNAL_ERROR',
        });
      createLedgerExpense.mockResolvedValueOnce({ success: true, data: saved });
      const { result } = renderHook(() => useExpenseMutations('trip'), { wrapper });
      act(() => result.current.create.mutate(vars));
      await waitFor(() => expect(result.current.create.failureCount).toBe(1));
      expect(client.getQueryData<Expense[]>(key)?.[0].id).toMatch(/^optimistic_/);
      await waitFor(() => expect(result.current.create.isSuccess).toBe(true), { timeout: 3000 });
      expect(createLedgerExpense).toHaveBeenCalledTimes(2);
      expect(createLedgerExpense.mock.calls[1][1]).toEqual(createLedgerExpense.mock.calls[0][1]);
      expect(client.getQueryData(key)).toEqual([saved]);
      expect(vars.input).not.toHaveProperty('client_request_id');
    }
  );
  it('does not send a delayed retry after logout clears the mutation cache', async () => {
    createLedgerExpense.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const { result } = renderHook(() => useExpenseMutations('trip'), { wrapper });
    act(() => result.current.create.mutate(vars));
    await waitFor(() => expect(result.current.create.failureCount).toBe(1));
    act(() => client.clear());
    await waitFor(() => expect(result.current.create.isError).toBe(true), { timeout: 3000 });
    expect(createLedgerExpense).toHaveBeenCalledOnce();
  });
  it('allocates distinct keys when submitting the same form object twice', async () => {
    createLedgerExpense.mockResolvedValue({ success: true, data: saved });
    const { result } = renderHook(() => useExpenseMutations('trip'), { wrapper });
    await act(async () => {
      await result.current.create.mutateAsync(vars);
    });
    await act(async () => {
      await result.current.create.mutateAsync(vars);
    });
    expect(createLedgerExpense.mock.calls[0][1].client_request_id).not.toBe(
      createLedgerExpense.mock.calls[1][1].client_request_id
    );
    expect(vars.input).not.toHaveProperty('client_request_id');
  });
  it('removes the placeholder even when no cache existed before a rejected create', async () => {
    createLedgerExpense.mockResolvedValue({ success: false, error: 'VALIDATION_ERROR' });
    const { result } = renderHook(() => useExpenseMutations('trip'), { wrapper });
    act(() => result.current.create.mutate(vars));
    await waitFor(() => expect(result.current.create.isError).toBe(true));
    expect(client.getQueryData(key)).toEqual([]);
  });
  it('rolls back its shell projection on failure', async () => {
    const shell = { expense_count: 1, total_spent: 10, today_spent: 10 } as TripShell;
    client.setQueryData(tripKeys.shell('trip'), shell);
    client.setQueryData(tripKeys.currentUser, { id: 'user' });
    createLedgerExpense.mockResolvedValue({ success: false, error: 'FAILED' });
    const { result } = renderHook(() => useExpenseMutations('trip'), { wrapper });
    act(() => result.current.create.mutate(vars));
    await waitFor(() => expect(result.current.create.isError).toBe(true));
    expect(client.getQueryData(tripKeys.shell('trip'))).toEqual(shell);
  });
  it('does not erase a different concurrent successful create when an older create fails', async () => {
    let fail!: (value: unknown) => void;
    createLedgerExpense.mockReturnValueOnce(
      new Promise((r) => {
        fail = r;
      })
    );
    const { result } = renderHook(() => useExpenseMutations('trip'), { wrapper });
    act(() => result.current.create.mutate(vars));
    await waitFor(() => expect(createLedgerExpense).toHaveBeenCalledOnce());
    createLedgerExpense.mockResolvedValueOnce({ success: true, data: saved });
    act(() =>
      result.current.create.mutate({ ...vars, input: { ...vars.input, description: 'Second' } })
    );
    await waitFor(() =>
      expect(client.getQueryData<Expense[]>(key)?.some((item) => item.id === 'saved')).toBe(true)
    );
    await act(async () => {
      fail({ success: false, error: 'FAILED' });
    });
    await waitFor(() => expect(client.getQueryData(key)).toEqual([saved]));
  });
  it.each([
    { order: [0, 1], success: false },
    { order: [1, 0], success: false },
    { order: [0, 1], success: true },
    { order: [1, 0], success: true },
  ])(
    'removes only rejected contributions in settlement order $order (second succeeds=$success)',
    async ({ order, success }) => {
      const base = { expense_count: 7, total_spent: 169, today_spent: 169 } as TripShell;
      client.setQueryData(tripKeys.shell('trip'), base);
      client.setQueryData(tripKeys.currentUser, { id: 'user' });
      const replies: ((value: unknown) => void)[] = [];
      createLedgerExpense.mockImplementation(() => new Promise((resolve) => replies.push(resolve)));
      const mounted = renderHook(() => useExpenseMutations('trip'), { wrapper });
      try {
        for (const amount of [41, 43]) {
          await act(async () => {
            await mounted.result.current.create.enqueue({
              ...vars,
              input: {
                ...vars.input,
                original_amount: amount,
                splits: [{ user_id: 'user', share_amount: amount }],
              },
            });
          });
        }
        await waitFor(() => expect(replies).toHaveLength(2));
        expect(client.getQueryData(tripKeys.shell('trip'))).toMatchObject({ total_spent: 253 });
        let total = 253;
        for (const index of order) {
          const accepted = index === 1 && success;
          await act(async () =>
            replies[index](
              accepted
                ? { success: true, data: saved }
                : { success: false, error: 'VALIDATION_ERROR' }
            )
          );
          if (!accepted) total -= [41, 43][index];
          await waitFor(() =>
            expect(client.getQueryData(tripKeys.shell('trip'))).toMatchObject({
              total_spent: total,
            })
          );
        }
        expect(client.getQueryData<Expense[]>(key)).toHaveLength(success ? 1 : 0);
        if (!success) expect(client.getQueryData(tripKeys.shell('trip'))).toEqual(base);
      } finally {
        mounted.unmount();
      }
    }
  );
  it.each([
    { success: true, newerShell: false },
    { success: false, newerShell: false },
    { success: false, newerShell: true },
  ])(
    'reconciles a persisted mutation: success=$success, newerShell=$newerShell',
    async ({ success, newerShell }) => {
      const shell = {
        expense_count: 1,
        total_spent: 10,
        today_spent: 10,
        currency_settings: { default_currency: 'TWD', currencies: [{ code: 'TWD', rate: null }] },
      } as TripShell;
      client.setQueryData(tripKeys.shell('trip'), shell);
      client.setQueryData(tripKeys.currentUser, { id: 'user' });
      onlineManager.setOnline(false);
      const { result, unmount } = renderHook(() => useExpenseMutations('trip'), { wrapper });
      act(() => result.current.create.mutate(vars));
      await waitFor(() => expect(result.current.create.isPaused).toBe(true));
      await waitFor(() => expect(client.getQueryData<Expense[]>(key)?.length).toBe(1));
      expect(createLedgerExpense).not.toHaveBeenCalled();
      const projectedShell = client.getQueryData(tripKeys.shell('trip'));
      const snapshot = JSON.parse(JSON.stringify(dehydrate(client)));
      unmount();
      client.clear();
      const resumed = makeClient();
      extraClients.push(resumed);
      registerOfflineMutationDefaults(resumed);
      hydrate(resumed, snapshot);
      const refreshedShell = { ...shell, name: 'Updated trip', expense_count: 5, total_spent: 500 };
      if (newerShell) resumed.setQueryData(tripKeys.shell('trip'), refreshedShell);
      createLedgerExpense.mockResolvedValue(
        success ? { success: true, data: saved } : { success: false, error: 'FAILED' }
      );
      onlineManager.setOnline(true);
      await resumed.resumePausedMutations();
      expect(createLedgerExpense).toHaveBeenCalledExactlyOnceWith(
        vars.tripId,
        expect.objectContaining({ ...vars.input, client_request_id: expect.any(String) })
      );
      expect(resumed.getQueryData(key)).toEqual(success ? [saved] : []);
      expect(resumed.getQueryData(tripKeys.shell('trip'))).toEqual(
        newerShell ? refreshedShell : success ? projectedShell : shell
      );
      expect(resumed.getMutationCache().getAll()[0].state.status).toBe(
        success ? 'success' : 'error'
      );
    }
  );
});

it('does not retry a definitive UUID/content conflict as a transport error', async () => {
  createLedgerExpense.mockResolvedValue({ success: false, error: 'CONFLICT', code: 'CONFLICT' });
  const { result } = renderHook(() => useExpenseMutations('trip'), { wrapper });
  await act(async () => {
    result.current.create.mutate(vars);
  });
  await waitFor(() => expect(result.current.create.isError).toBe(true));
  expect(createLedgerExpense).toHaveBeenCalledOnce();
  expect(client.getQueryData(key)).toEqual([]);
});

it('refuses to send a request without the v2 contract version', async () => {
  const { contractVersion: _version, ...legacy } = vars;
  const { result } = renderHook(() => useExpenseMutations('trip'), { wrapper });
  await act(async () => {
    result.current.create.mutate(legacy);
  });
  await waitFor(() => expect(result.current.create.isError).toBe(true));
  expect(result.current.create.error?.message).toBe('Legacy expense request is not sent');
  expect(createLedgerExpense).not.toHaveBeenCalled();
});
