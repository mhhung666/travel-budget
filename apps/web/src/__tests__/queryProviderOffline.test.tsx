import type { PropsWithChildren } from 'react';
import { act, fireEvent, render, renderHook, waitFor } from '@testing-library/react';
import {
  QueryClient,
  dehydrate,
  onlineManager,
  useIsRestoring,
  useQueryClient,
} from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkTabAccount } from '@/lib/sessionChange';
import { ActionQueryError } from '@/lib/actionQuery';
import { QueryProvider, useQueryPersistenceControls } from '@/components/providers/QueryProvider';
import { useExpenseMutations } from '@/hooks/queries/useExpenseMutations';
import { tripKeys } from '@/hooks/queries/keys';
import {
  createExpenseOutbox,
  getExpenseOutboxKey,
  expenseOutboxQueryKey,
  type ExpenseOutbox,
} from '@/lib/expenseOutbox';
import {
  createQueryPersister,
  getQueryPersistKey,
  PERSIST_BUSTER,
  PERSIST_MAX_AGE,
} from '@/lib/queryPersister';
import type { TripShell } from '@/types';
import { buildOptimisticExpense } from '@/lib/optimisticExpense';

const { storage, createLedgerExpense, writeGate } = vi.hoisted(() => ({
  storage: new Map<string, string>(),
  createLedgerExpense: vi.fn(),
  writeGate: vi.fn(async () => {}),
}));
// Keep the real async persister, JSON serialization and provider lifecycle.
// Only replace the browser's IndexedDB boundary with isolated storage.
vi.mock('idb-keyval', () => ({
  get: async (key: string) => storage.get(key),
  set: async (key: string, value: string) => {
    storage.set(key, value);
  },
  update: async (key: string, updater: (value: unknown) => unknown) => {
    await writeGate();
    storage.set(key, structuredClone(updater(storage.get(key))) as string);
  },
  del: async (key: string) => {
    storage.delete(key);
  },
}));
vi.mock('@/actions', () => ({ createLedgerExpense }));
vi.mock('@/lib/productEvents', () => ({ trackProductEvent: vi.fn() }));

const vars = {
  tripId: 'trip',
  contractVersion: 2 as const,
  input: {
    base_currency: 'TWD',
    payer_id: 'user',
    description: 'Offline dinner',
    original_amount: 100,
    currency: 'TWD',
    exchange_rate: 1,
    category: 'food',
    date: '2026-09-12',
    splits: [{ user_id: 'user', share_amount: 100 }],
  },
};
const expenseKey = tripKeys.expenses(vars.tripId);
const shellKey = tripKeys.shell(vars.tripId);
let scope = '';
let persistKey = '';
beforeEach(() => {
  scope = `user:offline-test:${crypto.randomUUID()}`;
  persistKey = getQueryPersistKey(scope);
});
const wrapper = ({ children }: PropsWithChildren) => (
  <QueryProvider cacheScope={scope} authenticated>
    {children}
  </QueryProvider>
);
function useProbe() {
  return {
    client: useQueryClient(),
    restoring: useIsRestoring(),
    ...useQueryPersistenceControls(),
    ...useExpenseMutations('trip'),
  };
}
function persisted() {
  return JSON.parse(storage.get(persistKey) ?? '{}').clientState;
}
afterEach(() => {
  vi.restoreAllMocks();
  onlineManager.setOnline(true);
  storage.clear();
  createLedgerExpense.mockReset();
  writeGate.mockReset();
});

describe('QueryProvider offline startup', () => {
  it('unmounts private UI before logout cleanup completes, even when cleanup fails', async () => {
    const gate = Promise.withResolvers<void>();
    const failed = vi.fn();
    function Account() {
      const { clearForLogout } = useQueryPersistenceControls();
      return <button onClick={() => clearForLogout().catch(failed)}>Private account</button>;
    }
    const view = render(<Account />, { wrapper });
    try {
      vi.spyOn(QueryClient.prototype, 'cancelQueries').mockReturnValueOnce(gate.promise);
      fireEvent.click(view.getByRole('button', { name: 'Private account' }));
      expect(view.queryByText('Private account')).toBeNull();
      const error = new Error('Cleanup unavailable');
      await act(async () => {
        gate.reject(error);
      });
      expect(failed).toHaveBeenCalledWith(error);
      expect(view.queryByText('Private account')).toBeNull();
    } finally {
      view.unmount();
    }
  });

  it.each([
    [new TypeError('Failed to fetch'), true],
    [new TypeError('Load failed'), true],
    [new TypeError('NetworkError when attempting to fetch resource.'), true],
    [new TypeError('Cannot read properties of undefined'), false],
    [new ActionQueryError('UNAUTHORIZED', 'UNAUTHORIZED'), false],
    [new ActionQueryError('FORBIDDEN', 'FORBIDDEN'), false],
    [new ActionQueryError('Failed to fetch', 'INTERNAL_ERROR'), false],
  ] as const)(
    'saves the last good trips only after a transport failure (%s)',
    async (error, keep) => {
      const mounted = renderHook(useProbe, { wrapper });
      try {
        await waitFor(() => expect(mounted.result.current.restoring).toBe(false));
        const { client } = mounted.result.current;
        const data = [{ id: 'last-list', name: 'Saved trip' }];
        const updatedAt = Date.now() - 120000;
        client.setQueryData(tripKeys.list, data, { updatedAt });
        Object.assign(error, { privateDiagnostic: 'never persist this' });
        await expect(
          client.fetchQuery({
            queryKey: tripKeys.list,
            retry: false,
            staleTime: 0,
            queryFn: async () => {
              throw error;
            },
          })
        ).rejects.toBe(error);
        // Force a flush after the error (not just the earlier successful read).
        client.setQueryData(['after-trip-failure'], 1);
        await waitFor(() => expect(storage.get(persistKey)).toContain('after-trip-failure'), {
          timeout: 3000,
        });
        const restored = await createQueryPersister(scope).restoreClient();
        const saved = restored?.clientState.queries.find((row) => row.queryKey[0] === 'trips');
        if (keep) {
          expect(saved?.state).toMatchObject({
            data,
            dataUpdatedAt: updatedAt,
            status: 'success',
            isInvalidated: true,
            error: null,
            fetchFailureReason: null,
            fetchStatus: 'idle',
          });
        } else expect(saved).toBeUndefined();
        expect(storage.get(persistKey)).not.toContain('never persist this');
        expect(client.getQueryState(tripKeys.list)).toMatchObject({ status: 'error', error });
        const other = await createQueryPersister('user:another').restoreClient();
        expect(other?.clientState.queries.some((row) => row.queryKey[0] === 'trips')).toBe(false);
      } finally {
        mounted.unmount();
      }
    }
  );

  it('does not extend an expired trip list or carry a transport error without data', async () => {
    const mounted = renderHook(useProbe, { wrapper });
    try {
      await waitFor(() => expect(mounted.result.current.restoring).toBe(false));
      const { client } = mounted.result.current;
      const read = () =>
        client.fetchQuery({
          queryKey: tripKeys.list,
          retry: false,
          staleTime: 0,
          queryFn: async () => {
            throw new TypeError('Load failed');
          },
        });
      await expect(read()).rejects.toThrow('Load failed');
      client.setQueryData(['after-empty-read'], 1);
      await waitFor(() => expect(storage.get(persistKey)).toContain('after-empty-read'), {
        timeout: 3000,
      });
      expect(persisted().queries.map((q: { queryKey: unknown[] }) => q.queryKey)).toEqual([
        ['after-empty-read'],
      ]);
      client.setQueryData(tripKeys.list, [{ id: 'expired-list' }], {
        updatedAt: Date.now() - PERSIST_MAX_AGE - 1,
      });
      await expect(read()).rejects.toThrow('Load failed');
      client.setQueryData(['after-expiry'], 1);
      await waitFor(() => expect(storage.get(persistKey)).toContain('after-expiry'), {
        timeout: 3000,
      });
      expect(storage.get(persistKey)).not.toContain('expired-list');
    } finally {
      mounted.unmount();
    }
  });

  it('does not persist personal budget estimates or AI draft links with the trip shell', async () => {
    const mounted = renderHook(useProbe, { wrapper });
    try {
      await waitFor(() => expect(mounted.result.current.restoring).toBe(false));
      const { client } = mounted.result.current;
      client.setQueryData(['personal-budget', 'user', 'USD', 'trip'], { todaySpent: 91.23 });
      client.setQueryData(
        ['trip-ai-drafts', 'user', 'trip'],
        [{ href: '/settings/assistants/ledger/private-draft' }]
      );
      client.setQueryData(shellKey, { id: 'trip' });
      await waitFor(
        () =>
          expect(persisted()?.queries.map((q: { queryKey: unknown[] }) => q.queryKey)).toEqual([
            shellKey,
          ]),
        { timeout: 3000 }
      );
      expect(storage.get(persistKey)).not.toContain('91.23');
      expect(storage.get(persistKey)).not.toContain('private-draft');
    } finally {
      mounted.unmount();
    }
  });
  it('persists the schedule without member booking codes or private attachment references', async () => {
    const mounted = renderHook(useProbe, { wrapper });
    try {
      await waitFor(() => expect(mounted.result.current.restoring).toBe(false));
      const { client } = mounted.result.current;
      const key = tripKeys.itinerary('trip');
      const day = {
        activities: [
          {
            title: 'Airport',
            confirmation_code: 'TEST-CODE',
            ticket_details: { kind: 'flight', fields: { seat: 'TEST-SEAT' } },
            ticketDetails: { kind: 'hotel', fields: { room: 'TEST-ROOM' } },
            attachments: [{ key: 'itinerary/trip/private.pdf' }],
          },
        ],
      };
      client.setQueryData(key, [day]);
      await waitFor(() => expect(storage.get(persistKey)).toContain('Airport'), { timeout: 3000 });
      expect(storage.get(persistKey)).not.toMatch(
        /TEST-CODE|private\.pdf|TEST-SEAT|TEST-ROOM|ticketDetails|ticket_details/
      );
      expect(client.getQueryData(key)).toEqual([day]);
    } finally {
      mounted.unmount();
    }
  });
  it.each(['different-tab', 'server'])(
    'retires a stale account on %s without deleting or sending its offline queue',
    async (source) => {
      const online = vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);
      onlineManager.setOnline(false);
      const id = crypto.randomUUID();
      const pending = { ...vars, input: { ...vars.input, client_request_id: id } };
      const outbox = createExpenseOutbox(scope);
      await outbox.write({ vars: pending, status: 'pending', createdAt: Date.now() });
      const ready = vi.fn();
      function Owner() {
        const restoring = useIsRestoring();
        if (!restoring) ready();
        return <p>private report</p>;
      }
      const view = render(<Owner />, { wrapper });
      try {
        await waitFor(() => expect(ready).toHaveBeenCalled());
        act(() => {
          window.dispatchEvent(
            new StorageEvent('storage', { key: 'unrelated', newValue: 'changed' })
          );
          checkTabAccount({ success: false, code: 'RESOURCE_CHANGED', error: 'RESOURCE_CHANGED' });
        });
        expect(view.getByText('private report')).toBeVisible();
        act(() => {
          if (source === 'different-tab') {
            window.dispatchEvent(
              new StorageEvent('storage', {
                key: 'travel-budget:session-changed',
                newValue: 'changed',
              })
            );
          } else {
            checkTabAccount({ success: false, code: 'UNAUTHORIZED', error: 'ACCOUNT_CHANGED' });
          }
        });
        expect(await view.findByText('sessionChanged')).toBeVisible();
        expect(view.queryByText('private report')).toBeNull();
        expect(view.getByRole('button', { name: 'checkSession' })).toBeDisabled();
        online.mockReturnValue(true);
        await act(async () => window.dispatchEvent(new Event('online')));
        expect(view.getByRole('button', { name: 'checkSession' })).toBeEnabled();
        expect(createLedgerExpense).not.toHaveBeenCalled();
        expect((await outbox.read())[id]).toMatchObject({ vars: pending, status: 'pending' });
      } finally {
        view.unmount();
      }
    }
  );

  it.each([true, false])(
    'restores personal reports only if the stored account matches the document (match %s)',
    async (matches) => {
      const snapshot = new QueryClient();
      const owner = scope.slice('user:'.length);
      snapshot.setQueryData(tripKeys.currentUser, { id: matches ? owner : 'other' });
      snapshot.setQueryData(['stats', 'TWD'], { totalExpenses: 4 });
      storage.set(
        persistKey,
        JSON.stringify({
          timestamp: Date.now(),
          buster: PERSIST_BUSTER,
          clientState: dehydrate(snapshot),
        })
      );
      const restored = await createQueryPersister(scope).restoreClient();
      expect(restored?.clientState.queries.map((q) => q.queryKey)).toEqual(
        matches ? [tripKeys.currentUser, ['stats', 'TWD']] : []
      );
      snapshot.clear();
    }
  );

  it('keeps the independent pending expense when an older read snapshot belongs to another account', async () => {
    const snapshot = new QueryClient();
    snapshot.setQueryData(tripKeys.currentUser, { id: 'other' });
    snapshot.setQueryData(expenseKey, [{ id: 'other-expense' }]);
    storage.set(
      persistKey,
      JSON.stringify({
        timestamp: Date.now(),
        buster: PERSIST_BUSTER,
        clientState: dehydrate(snapshot),
      })
    );
    const requestId = crypto.randomUUID();
    const pending = { ...vars, input: { ...vars.input, client_request_id: requestId } };
    const outbox = createExpenseOutbox(scope);
    await outbox.write({ vars: pending, status: 'pending', createdAt: Date.now() });
    const restored = await createQueryPersister(scope).restoreClient();
    expect(restored?.clientState.mutations).toMatchObject([
      { state: { variables: pending, isPaused: true } },
    ]);
    expect(restored?.clientState.queries).toMatchObject([
      { queryKey: expenseKey, state: { data: [{ id: 'optimistic_' + requestId }] } },
    ]);
    expect((await outbox.read())[requestId].vars).toEqual(pending);
    expect(createLedgerExpense).not.toHaveBeenCalled();
    snapshot.clear();
  });

  it.each([{ trips: [] }, { trips: [{ id: 'previous-trip' }] }])(
    'keeps offline trip cards but revalidates after a reload before the next cache flush ($trips)',
    async ({ trips }) => {
      const snapshot = new QueryClient();
      snapshot.setQueryData(tripKeys.list, trips);
      storage.set(
        persistKey,
        JSON.stringify({
          timestamp: Date.now(),
          buster: PERSIST_BUSTER,
          clientState: dehydrate(snapshot),
        })
      );
      const restored = await createQueryPersister(scope).restoreClient();
      expect(restored?.clientState.queries[0].state).toMatchObject({
        data: trips,
        isInvalidated: true,
      });
      snapshot.clear();
    }
  );

  it('revalidates both map layers after a rapid reload without discarding offline pins', async () => {
    const snapshot = new QueryClient();
    const picks = [{ placeReview: 'unresolved', lat: 22.28, lon: 114.175 }];
    snapshot.setQueryData(tripKeys.visitedPlacesFor(2026, '2026-05-03'), picks);
    snapshot.setQueryData(tripKeys.visitedPlacesFor(null, '2026-05-03'), picks);
    snapshot.setQueryData([...tripKeys.mapPhotos, 'all'], picks);
    storage.set(
      persistKey,
      JSON.stringify({
        timestamp: Date.now(),
        buster: PERSIST_BUSTER,
        clientState: dehydrate(snapshot),
      })
    );
    const restored = await createQueryPersister(scope).restoreClient();
    expect(restored?.clientState.queries).toHaveLength(3);
    for (const query of restored!.clientState.queries)
      expect(query.state).toMatchObject({ data: picks, isInvalidated: true });
    snapshot.clear();
  });

  it('keeps the offline itinerary but revalidates a fresh disk snapshot on reload', async () => {
    const snapshot = new QueryClient();
    const key = tripKeys.itinerary('trip');
    const beforeDelete = [{ id: 'day', activities: [{ id: 'removed' }] }];
    snapshot.setQueryData(key, beforeDelete);
    const list = [{ id: 'daily', items: [{ id: 'optimistic-unconfirmed' }] }];
    snapshot.setQueryData(tripKeys.checklists('trip'), list);
    const linked = [{ id: 'expense', activity_id: 'removed' }];
    snapshot.setQueryData(tripKeys.expenses('trip'), linked);
    snapshot.setQueryData(tripKeys.activityExpenses('trip'), { groups: [] });
    snapshot.setQueryData(shellKey, { id: 'trip' });
    storage.set(
      persistKey,
      JSON.stringify({
        timestamp: Date.now(),
        buster: PERSIST_BUSTER,
        clientState: dehydrate(snapshot),
      })
    );
    const restored = await createQueryPersister(scope).restoreClient();
    const queries = restored?.clientState.queries;
    expect(queries?.find((q) => q.queryKey[2] === 'checklists')?.state).toMatchObject({
      data: list,
      isInvalidated: true,
    });
    expect(queries?.find((q) => q.queryKey[2] === 'itinerary')?.state).toMatchObject({
      data: beforeDelete,
      isInvalidated: true,
    });
    expect(queries?.find((q) => q.queryKey[2] === 'expenses')?.state).toMatchObject({
      data: linked,
      isInvalidated: true,
    });
    expect(queries?.find((q) => q.queryKey[2] === 'activityExpenses')?.state.isInvalidated).toBe(
      true
    );
    expect(queries?.find((q) => q.queryKey[2] === 'shell')?.state.isInvalidated).toBe(false);
    snapshot.clear();
  });

  it('does not acknowledge or send until IndexedDB commits, and survives immediate reload without a cache snapshot', async () => {
    const browserOnline = vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);
    let release!: () => void;
    writeGate.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        })
    );
    let mounted = renderHook(useProbe, { wrapper });
    await waitFor(() => expect(mounted.result.current.restoring).toBe(false));
    let acknowledged = false;
    let queued!: Promise<void>;
    act(() => {
      queued = mounted.result.current.create.enqueue(vars).then(() => {
        acknowledged = true;
      });
    });
    await waitFor(() => expect(writeGate).toHaveBeenCalledOnce());
    expect(acknowledged).toBe(false);
    expect(createLedgerExpense).not.toHaveBeenCalled();
    await act(async () => {
      release();
      await queued;
    });
    expect(acknowledged).toBe(true);
    mounted.unmount();
    storage.delete(persistKey);
    mounted = renderHook(useProbe, { wrapper });
    await waitFor(() => expect(mounted.result.current.restoring).toBe(false));
    expect(mounted.result.current.client.getQueryData<unknown[]>(expenseKey)).toHaveLength(1);
    expect(createLedgerExpense).not.toHaveBeenCalled();
    createLedgerExpense.mockResolvedValue({
      success: true,
      data: buildOptimisticExpense(vars.input, {
        tripId: 'trip',
        id: 'saved',
        members: [],
        createdAt: new Date().toISOString(),
      }),
    });
    browserOnline.mockReturnValue(true);
    act(() => window.dispatchEvent(new Event('online')));
    await waitFor(() => expect(createLedgerExpense).toHaveBeenCalledOnce());
    await waitFor(() =>
      expect(mounted.result.current.client.getMutationCache().getAll()[0].state.status).toBe(
        'success'
      )
    );
    mounted.unmount();
  });
  it('rejects a submission when local storage fails, without sending or inserting a placeholder', async () => {
    vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(true);
    const mounted = renderHook(useProbe, { wrapper });
    await waitFor(() => expect(mounted.result.current.restoring).toBe(false));
    writeGate.mockRejectedValueOnce(new DOMException('Storage is full', 'QuotaExceededError'));
    await act(async () => {
      await expect(mounted.result.current.create.enqueue(vars)).rejects.toThrow('Storage is full');
    });
    expect(createLedgerExpense).not.toHaveBeenCalled();
    expect(mounted.result.current.client.getQueryData(expenseKey)).toBeUndefined();
    expect(storage.get(getExpenseOutboxKey(scope))).toBeUndefined();
    mounted.unmount();
  });
  it.each(['expired', 'incompatible', 'corrupt'])(
    'keeps the outbox when the query cache is %s',
    async (kind) => {
      vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);
      let mounted = renderHook(useProbe, { wrapper });
      await waitFor(() => expect(mounted.result.current.restoring).toBe(false));
      await act(async () => {
        await mounted.result.current.create.enqueue(vars);
      });
      mounted.unmount();
      storage.set(
        persistKey,
        kind === 'corrupt'
          ? 'invalid json'
          : JSON.stringify({
              timestamp: kind === 'expired' ? 1 : Date.now(),
              buster: kind === 'incompatible' ? 'old' : PERSIST_BUSTER,
              clientState: { mutations: [], queries: [] },
            })
      );
      mounted = renderHook(useProbe, { wrapper });
      await waitFor(() => expect(mounted.result.current.restoring).toBe(false));
      expect(mounted.result.current.client.getMutationCache().getAll()).toHaveLength(1);
      expect(mounted.result.current.client.getQueryData<unknown[]>(expenseKey)).toHaveLength(1);
      expect(createLedgerExpense).not.toHaveBeenCalled();
      mounted.unmount();
    }
  );
  it('retains a rejected draft after reload and replaces it atomically when corrected', async () => {
    const browserOnline = vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(true);
    createLedgerExpense.mockResolvedValue({
      success: false,
      code: 'FORBIDDEN',
      error: 'Membership removed',
    });
    let mounted = renderHook(useProbe, { wrapper });
    await waitFor(() => expect(mounted.result.current.restoring).toBe(false));
    await act(async () => {
      await mounted.result.current.create.enqueue(vars);
    });
    await waitFor(() => expect(mounted.result.current.create.isError).toBe(true));
    const entries =
      mounted.result.current.client.getQueryData<ExpenseOutbox>(expenseOutboxQueryKey)!;
    const original = Object.values(entries)[0];
    expect(original).toMatchObject({
      status: 'failed',
      error: 'Membership removed',
      vars: { input: vars.input },
    });
    expect(mounted.result.current.hasPausedMutations()).toBe(true);
    mounted.unmount();
    browserOnline.mockReturnValue(false);
    mounted = renderHook(useProbe, { wrapper });
    await waitFor(() => expect(mounted.result.current.restoring).toBe(false));
    expect(mounted.result.current.client.getMutationCache().getAll()).toHaveLength(0);
    expect(mounted.result.current.client.getQueryData(expenseOutboxQueryKey)).toEqual(entries);
    writeGate.mockRejectedValueOnce(new Error('Disk full'));
    const correction = {
      ...vars,
      replacesRequestId: original.vars.input.client_request_id,
      input: { ...vars.input, description: 'Corrected dinner' },
    };
    await act(async () => {
      await expect(mounted.result.current.create.enqueue(correction)).rejects.toThrow('Disk full');
    });
    expect(mounted.result.current.client.getQueryData(expenseOutboxQueryKey)).toEqual(entries);
    await act(async () => {
      await mounted.result.current.create.enqueue(correction);
    });
    const corrected = Object.values(
      mounted.result.current.client.getQueryData<ExpenseOutbox>(expenseOutboxQueryKey)!
    );
    expect(corrected.filter((e) => e.status === 'failed')).toHaveLength(0);
    expect(corrected.filter((e) => e.status === 'pending')).toHaveLength(1);
    expect(corrected.find((e) => e.status === 'pending')?.vars.input.description).toBe(
      'Corrected dinner'
    );
    await act(async () => {
      await expect(mounted.result.current.create.enqueue(correction)).rejects.toThrow(
        'already been replaced'
      );
    });
    expect(createLedgerExpense).toHaveBeenCalledOnce();
    const journalBeforeLogout = structuredClone(storage.get(getExpenseOutboxKey(scope)));
    await act(async () => {
      await mounted.result.current.clearForLogout();
    });
    expect(storage.get(getExpenseOutboxKey(scope))).toEqual(journalBeforeLogout);
    mounted.unmount();
  });
  it.each([false, true])(
    'keeps concurrent submissions consistent when the first storage write fails=%s',
    async (failFirst) => {
      vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);
      const mounted = renderHook(() => ({ first: useProbe(), second: useProbe() }), { wrapper });
      try {
        await waitFor(() => expect(mounted.result.current.first.restoring).toBe(false));
        const client = mounted.result.current.first.client;
        act(() => {
          client.setQueryData(shellKey, { expense_count: 0, total_spent: 0, today_spent: 0 });
          client.setQueryData(tripKeys.currentUser, { id: 'user' });
        });
        if (failFirst) writeGate.mockRejectedValueOnce(new Error('Disk full'));
        const today = new Date();
        const date = [
          today.getFullYear(),
          String(today.getMonth() + 1).padStart(2, '0'),
          String(today.getDate()).padStart(2, '0'),
        ].join('-');
        await act(async () => {
          const results = await Promise.allSettled([
            mounted.result.current.first.create.enqueue({
              ...vars,
              input: { ...vars.input, date },
            }),
            mounted.result.current.second.create.enqueue({
              ...vars,
              input: { ...vars.input, date },
            }),
          ]);
          expect(results.map((result) => result.status)).toEqual([
            failFirst ? 'rejected' : 'fulfilled',
            'fulfilled',
          ]);
        });
        const count = failFirst ? 1 : 2;
        expect(client.getQueryData<unknown[]>(expenseKey)).toHaveLength(count);
        expect(
          Object.values(client.getQueryData<ExpenseOutbox>(expenseOutboxQueryKey)!)
        ).toHaveLength(count);
        expect(client.getQueryData(shellKey)).toMatchObject({
          expense_count: count,
          total_spent: count * 100,
          today_spent: count * 100,
        });
        expect(createLedgerExpense).not.toHaveBeenCalled();
      } finally {
        mounted.unmount();
      }
    }
  );
  it('does not revive a rejected contribution when another local write finishes later', async () => {
    vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(true);
    let rejectFirst!: (value: unknown) => void;
    createLedgerExpense.mockReturnValueOnce(
      new Promise((resolve) => {
        rejectFirst = resolve;
      })
    );
    createLedgerExpense.mockImplementation(() => new Promise(() => {}));
    const mounted = renderHook(useProbe, { wrapper });
    try {
      await waitFor(() => expect(mounted.result.current.restoring).toBe(false));
      const client = mounted.result.current.client;
      act(() => {
        client.setQueryData(shellKey, { expense_count: 7, total_spent: 169, today_spent: 169 });
        client.setQueryData(tripKeys.currentUser, { id: 'user' });
      });
      await act(async () => {
        await mounted.result.current.create.enqueue(vars);
      });
      await waitFor(() => expect(createLedgerExpense).toHaveBeenCalledOnce());
      let release!: () => void;
      writeGate.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            release = resolve;
          })
      );
      let second!: ReturnType<typeof mounted.result.current.create.enqueue>;
      act(() => {
        second = mounted.result.current.create.enqueue(vars);
      });
      await waitFor(() => expect(release).toBeDefined());
      await act(async () => {
        rejectFirst({ success: false, error: 'VALIDATION_ERROR' });
      });
      await waitFor(() =>
        expect(client.getQueryData(shellKey)).toMatchObject({ total_spent: 169 })
      );
      await act(async () => {
        release();
        await second;
      });
      expect(client.getQueryData(shellKey)).toMatchObject({ expense_count: 8, total_spent: 269 });
      expect(client.getQueryData<unknown[]>(expenseKey)).toHaveLength(1);
    } finally {
      mounted.unmount();
    }
  });
  it('combines projections from separate tabs and refreshes derived cached reads', async () => {
    vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);
    const base = { expense_count: 4, total_spent: 82, today_spent: 82 };
    const first = { expense_count: 5, total_spent: 113, today_spent: 113 };
    const second = { expense_count: 5, total_spent: 119, today_spent: 119 };
    const snapshot = new QueryClient();
    snapshot.setQueryData(shellKey, first);
    storage.set(
      persistKey,
      JSON.stringify({
        timestamp: Date.now(),
        buster: PERSIST_BUSTER,
        clientState: dehydrate(snapshot),
      })
    );
    for (const [amount, projection] of [
      [31, first],
      [37, second],
    ] as const) {
      const requestId = crypto.randomUUID();
      await createExpenseOutbox(scope).write({
        vars: {
          ...vars,
          input: { ...vars.input, client_request_id: requestId, original_amount: amount },
        },
        status: 'pending',
        createdAt: Date.now(),
        context: {
          optimisticId: `optimistic_${requestId}`,
          wasOffline: true,
          previousShell: base as TripShell,
          appliedShell: projection as TripShell,
        },
      });
    }
    const mounted = renderHook(useProbe, { wrapper });
    await waitFor(() => expect(mounted.result.current.restoring).toBe(false));
    expect(mounted.result.current.client.getQueryData(shellKey)).toMatchObject({
      expense_count: 6,
      total_spent: 150,
      today_spent: 150,
    });
    expect(mounted.result.current.client.getQueryState(shellKey)?.isInvalidated).toBe(true);
    expect(mounted.result.current.client.getQueryData<unknown[]>(expenseKey)).toHaveLength(2);
    expect(createLedgerExpense).not.toHaveBeenCalled();
    mounted.unmount();
    snapshot.clear();
  });
  it.each([
    ['failed', 'pending'],
    ['pending', 'failed'],
    ['failed', 'failed'],
  ] as const)(
    'unwinds sequential %s and %s projections before restoring pending totals',
    async (firstStatus, secondStatus) => {
      vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);
      const base = { expense_count: 4, total_spent: 82, today_spent: 82 };
      const first = { expense_count: 5, total_spent: 113, today_spent: 113 };
      const second = { expense_count: 6, total_spent: 150, today_spent: 150 };
      const snapshot = new QueryClient();
      snapshot.setQueryData(shellKey, second);
      storage.set(
        persistKey,
        JSON.stringify({
          timestamp: Date.now(),
          buster: PERSIST_BUSTER,
          clientState: dehydrate(snapshot),
        })
      );
      for (const [amount, previousShell, appliedShell, status] of [
        [31, base, first, firstStatus],
        [37, first, second, secondStatus],
      ] as const) {
        const requestId = crypto.randomUUID();
        await createExpenseOutbox(scope).write({
          vars: {
            ...vars,
            input: { ...vars.input, client_request_id: requestId, original_amount: amount },
          },
          status,
          createdAt: Date.now(),
          context: {
            optimisticId: `optimistic_${requestId}`,
            wasOffline: true,
            previousShell: previousShell as TripShell,
            appliedShell: appliedShell as TripShell,
          },
        });
      }
      const mounted = renderHook(useProbe, { wrapper });
      await waitFor(() => expect(mounted.result.current.restoring).toBe(false));
      const pendingCount = Number(firstStatus === 'pending') + Number(secondStatus === 'pending');
      const pendingAmount =
        (firstStatus === 'pending' ? 31 : 0) + (secondStatus === 'pending' ? 37 : 0);
      expect(mounted.result.current.client.getQueryData(shellKey)).toMatchObject({
        expense_count: 4 + pendingCount,
        total_spent: 82 + pendingAmount,
        today_spent: 82 + pendingAmount,
      });
      expect(mounted.result.current.client.getQueryData<unknown[]>(expenseKey) ?? []).toHaveLength(
        pendingCount
      );
      expect(createLedgerExpense).not.toHaveBeenCalled();
      mounted.unmount();
      snapshot.clear();
    }
  );
  it('never sends a request queued before v2 and leaves it for the user to discard', async () => {
    const base = { expense_count: 4, total_spent: 82, today_spent: 82 };
    const legacyShell = { expense_count: 5, total_spent: 113, today_spent: 113 };
    const both = { expense_count: 6, total_spent: 150, today_spent: 150 };
    const snapshot = new QueryClient();
    snapshot.setQueryData(shellKey, both);
    storage.set(
      persistKey,
      JSON.stringify({
        timestamp: Date.now(),
        buster: PERSIST_BUSTER,
        clientState: dehydrate(snapshot),
      })
    );
    const legacyId = crypto.randomUUID();
    const currentId = crypto.randomUUID();
    // The legacy record has no contract version and no base currency, as old bundles saved it.
    const { contractVersion: _version, ...legacyVars } = vars;
    const { base_currency: _unit, ...legacyInput } = vars.input;
    for (const [entryVars, previousShell, appliedShell] of [
      [
        {
          ...legacyVars,
          input: { ...legacyInput, client_request_id: legacyId, original_amount: 31 },
        },
        base,
        legacyShell,
      ],
      [
        { ...vars, input: { ...vars.input, client_request_id: currentId, original_amount: 37 } },
        legacyShell,
        both,
      ],
    ] as const) {
      await createExpenseOutbox(scope).write({
        vars: entryVars,
        status: 'pending',
        createdAt: Date.now(),
        context: {
          optimisticId: `optimistic_${entryVars.input.client_request_id}`,
          wasOffline: true,
          previousShell: previousShell as TripShell,
          appliedShell: appliedShell as TripShell,
        },
      });
    }
    let resolve!: (value: unknown) => void;
    createLedgerExpense.mockReturnValue(new Promise((done) => (resolve = done)));
    const mounted = renderHook(useProbe, { wrapper });
    await waitFor(() => expect(mounted.result.current.restoring).toBe(false));
    // Only the v2 request is projected and replayed.
    expect(mounted.result.current.client.getQueryData(shellKey)).toMatchObject({
      expense_count: 5,
      total_spent: 119,
      today_spent: 119,
    });
    expect(mounted.result.current.client.getQueryData<{ id: string }[]>(expenseKey)).toEqual([
      expect.objectContaining({ id: `optimistic_${currentId}` }),
    ]);
    await waitFor(() => expect(createLedgerExpense).toHaveBeenCalledOnce());
    expect(createLedgerExpense.mock.calls[0][1].client_request_id).toBe(currentId);
    // Not even a failing mutation is created for the legacy record.
    expect(
      mounted.result.current.client
        .getMutationCache()
        .getAll()
        .map(
          (mutation) =>
            (mutation.state.variables as { input: { client_request_id?: string } }).input
              .client_request_id
        )
    ).toEqual([currentId]);
    await act(async () => {
      resolve({
        success: true,
        data: buildOptimisticExpense(vars.input, {
          tripId: 'trip',
          id: 'saved',
          members: [],
          createdAt: '2026-09-07T00:00:00Z',
        }),
      });
    });
    await waitFor(async () =>
      expect((await createExpenseOutbox(scope).read())[currentId].status).toBe('done')
    );
    // The legacy record is kept unresolved: it still blocks logout until explicitly discarded.
    expect((await createExpenseOutbox(scope).read())[legacyId].status).toBe('pending');
    expect(mounted.result.current.hasPausedMutations()).toBe(true);
    expect(createLedgerExpense).toHaveBeenCalledOnce();
    mounted.unmount();
    snapshot.clear();
  });
  it.each([true, false])(
    'recovers a newer durable baseline only when the cached snapshot is older (older=%s)',
    async (older) => {
      const now = Date.now();
      const stale = { expense_count: 5, total_spent: 113, today_spent: 113 } as TripShell;
      const base = { ...stale, expense_count: 6, total_spent: 150, today_spent: 150 };
      const first = { ...base, expense_count: 7, total_spent: 191, today_spent: 191 };
      const second = { ...base, expense_count: 8, total_spent: 234, today_spent: 234 };
      const snapshot = new QueryClient();
      snapshot.setQueryData(shellKey, stale);
      storage.set(
        persistKey,
        JSON.stringify({
          timestamp: now - (older ? 2000 : 0),
          buster: PERSIST_BUSTER,
          clientState: dehydrate(snapshot),
        })
      );
      for (const [id, previousShell, appliedShell, status, offset] of [
        ['first', base, first, 'failed', 1000],
        ['second', first, second, 'pending', 500],
      ] as const) {
        await createExpenseOutbox(scope).write({
          vars: { ...vars, input: { ...vars.input, client_request_id: id } },
          status,
          createdAt: now - offset,
          context: {
            optimisticId: `optimistic_${id}`,
            wasOffline: true,
            previousShell,
            appliedShell,
          },
        });
      }
      const restored = await createQueryPersister(scope).restoreClient();
      expect(
        restored!.clientState.queries.find((q) => q.queryKey[2] === 'shell')!.state.data
      ).toMatchObject({ total_spent: older ? 193 : 113 });
      snapshot.clear();
    }
  );
  it.each(['failed', 'done', 'pending'] as const)(
    'reconciles a second journal transition after persisting a partially restored summary: %s',
    async (nextStatus) => {
      const base = { expense_count: 7, total_spent: 169, today_spent: 169 } as TripShell;
      const first = { ...base, expense_count: 8, total_spent: 210, today_spent: 210 };
      const second = { ...base, expense_count: 9, total_spent: 253, today_spent: 253 };
      const snapshot = new QueryClient();
      snapshot.setQueryData(shellKey, second);
      storage.set(
        persistKey,
        JSON.stringify({
          timestamp: Date.now(),
          buster: PERSIST_BUSTER,
          clientState: dehydrate(snapshot),
        })
      );
      const outbox = createExpenseOutbox(scope);
      for (const [id, previousShell, appliedShell, status] of [
        ['first', base, first, 'failed'],
        ['second', first, second, 'pending'],
      ] as const) {
        await outbox.write({
          vars: { ...vars, input: { ...vars.input, client_request_id: id } },
          status,
          createdAt: Date.now(),
          context: {
            optimisticId: `optimistic_${id}`,
            wasOffline: true,
            previousShell,
            appliedShell,
          },
        });
      }
      const restored = await createQueryPersister(scope).restoreClient();
      const shell = () =>
        restored!.clientState.queries.find((q) => q.queryKey[2] === 'shell')!.state.data;
      expect(shell()).toMatchObject({ expense_count: 8, total_spent: 212, today_spent: 212 });
      storage.set(persistKey, JSON.stringify(restored));
      const entry = (await outbox.read()).second;
      await outbox.write({
        ...entry,
        status: nextStatus,
        expense:
          nextStatus === 'done'
            ? buildOptimisticExpense(vars.input, {
                tripId: 'trip',
                id: 'saved',
                members: [],
                createdAt: new Date().toISOString(),
              })
            : undefined,
      });
      for (let reload = 0; reload < 2; reload++) {
        const again = await createQueryPersister(scope).restoreClient();
        expect(
          again!.clientState.queries.find((q) => q.queryKey[2] === 'shell')!.state.data
        ).toMatchObject({
          expense_count: nextStatus === 'failed' ? 7 : 8,
          total_spent: nextStatus === 'failed' ? 169 : 212,
          today_spent: nextStatus === 'failed' ? 169 : 212,
        });
        storage.set(persistKey, JSON.stringify(again));
      }
      snapshot.clear();
    }
  );
  it.each([false, true])(
    'preserves a queue across repeated offline starts (legacy=%s)',
    async (legacy) => {
      const owner = scope.slice('user:'.length);
      const request = {
        ...vars,
        input: { ...vars.input, payer_id: owner, splits: [{ user_id: owner, share_amount: 100 }] },
      };
      const browserOnline = vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(true);
      onlineManager.setOnline(true);
      let mounted = renderHook(useProbe, { wrapper });
      await waitFor(() => expect(mounted.result.current.restoring).toBe(false));
      browserOnline.mockReturnValue(false);
      act(() => window.dispatchEvent(new Event('offline')));
      const shell = { expense_count: 0, total_spent: 0, today_spent: 0 };
      act(() => {
        mounted.result.current.client.setQueryData(shellKey, shell);
        mounted.result.current.client.setQueryData(tripKeys.currentUser, { id: owner });
        mounted.result.current.create.mutate(request);
      });
      await waitFor(() => expect(mounted.result.current.create.isPaused).toBe(true));
      await waitFor(() => expect(persisted()?.mutations[0]?.state.context).toBeDefined(), {
        timeout: 3000,
      });
      let expectedRequestId = persisted().mutations[0].state.variables.input.client_request_id;
      if (legacy) {
        const oldCache = JSON.parse(storage.get(persistKey)!);
        delete oldCache.clientState.mutations[0].state.variables.input.client_request_id;
        // Legacy caches predate client-side projection provenance.
        for (const query of oldCache.clientState.queries)
          if (query.queryKey[2] === 'shell') delete query.state.data.expenseProjection;
        delete oldCache.clientState.mutations[0].state.context.appliedShell.expenseProjection;
        expectedRequestId = oldCache.clientState.mutations[0].state.context.optimisticId.replace(
          /^optimistic_/,
          ''
        );
        storage.set(persistKey, JSON.stringify(oldCache));
        storage.delete(getExpenseOutboxKey(scope));
      }
      const optimistic = mounted.result.current.client.getQueryData(expenseKey);
      const projectedShell = mounted.result.current.client.getQueryData<TripShell>(shellKey)!;
      expect(projectedShell).toMatchObject({ expense_count: 1, total_spent: 100 });

      for (let reload = 0; reload < 2; reload++) {
        mounted.unmount();
        // A fresh JS realm starts online even though the browser remains offline.
        onlineManager.setOnline(true);
        mounted = renderHook(useProbe, { wrapper });
        await waitFor(() => expect(mounted.result.current.restoring).toBe(false));
        expect(mounted.result.current.client.getMutationCache().getAll()[0].state).toMatchObject({
          status: 'pending',
          isPaused: true,
        });
        expect(mounted.result.current.client.getQueryData(expenseKey)).toEqual(optimistic);
        expect(mounted.result.current.client.getQueryData(shellKey)).toMatchObject({
          expense_count: projectedShell.expense_count,
          total_spent: projectedShell.total_spent,
          today_spent: projectedShell.today_spent,
        });
        // Force a persisted cache update and wait past the real throttle window.
        act(() => mounted.result.current.client.setQueryData(['reload'], reload));
        await waitFor(
          () =>
            expect(
              persisted()?.queries.some(
                (q: { queryKey: string[]; state: { data: number } }) =>
                  q.queryKey[0] === 'reload' && q.state.data === reload
              )
            ).toBe(true),
          { timeout: 3000 }
        );
        expect(persisted().mutations).toHaveLength(1);
        expect(createLedgerExpense).not.toHaveBeenCalled();
      }

      const saved = buildOptimisticExpense(request.input, {
        tripId: vars.tripId,
        id: 'saved',
        members: [],
        createdAt: '2026-09-12T00:00:00Z',
      });
      createLedgerExpense.mockResolvedValue({ success: true, data: saved });
      browserOnline.mockReturnValue(true);
      act(() => window.dispatchEvent(new Event('online')));
      await waitFor(() =>
        expect(mounted.result.current.client.getQueryData(expenseKey)).toEqual([saved])
      );
      expect(createLedgerExpense).toHaveBeenCalledExactlyOnceWith(
        vars.tripId,
        expect.objectContaining({ ...request.input, client_request_id: expectedRequestId })
      );
      await waitFor(() => expect(persisted()?.mutations).toEqual([]), { timeout: 3000 });
      mounted.unmount();
    }
  );
  it.each(['in-flight', 'retrying'])(
    'restores a %s request after reload and reuses its original key',
    async (phase) => {
      const browserOnline = vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(true);
      onlineManager.setOnline(true);
      let reject!: (reason: Error) => void;
      createLedgerExpense.mockReturnValueOnce(
        new Promise((_resolve, fail) => {
          reject = fail;
        })
      );
      let mounted = renderHook(useProbe, { wrapper });
      await waitFor(() => expect(mounted.result.current.restoring).toBe(false));
      act(() => mounted.result.current.create.mutate(vars));
      await waitFor(() => expect(createLedgerExpense).toHaveBeenCalledOnce());
      const sent = structuredClone(createLedgerExpense.mock.calls[0][1]);
      expect(sent.client_request_id).toEqual(expect.any(String));
      if (phase === 'retrying') {
        browserOnline.mockReturnValue(false);
        act(() => window.dispatchEvent(new Event('offline')));
        await act(async () => reject(new TypeError('Failed to fetch')));
        await waitFor(() => expect(mounted.result.current.create.failureCount).toBe(1));
        await waitFor(() => expect(mounted.result.current.create.isPaused).toBe(true), {
          timeout: 3000,
        });
      }
      // In-flight remains online: persistence must not require isPaused.
      await waitFor(() => expect(persisted()?.mutations[0]?.state.variables.input).toEqual(sent), {
        timeout: 3000,
      });
      await waitFor(() => expect(persisted()?.mutations[0]?.state.context).toBeDefined(), {
        timeout: 3000,
      });
      const optimistic = mounted.result.current.client.getQueryData(expenseKey);
      mounted.unmount();
      browserOnline.mockReturnValue(false);
      onlineManager.setOnline(false);
      mounted = renderHook(useProbe, { wrapper });
      await waitFor(() => expect(mounted.result.current.restoring).toBe(false));
      expect(mounted.result.current.client.getMutationCache().getAll()[0].state).toMatchObject({
        status: 'pending',
        isPaused: true,
      });
      expect(mounted.result.current.client.getQueryData(expenseKey)).toEqual(optimistic);
      const saved = buildOptimisticExpense(vars.input, {
        tripId: vars.tripId,
        id: 'committed-before-reload',
        members: [],
        createdAt: '2026-09-12T00:00:00Z',
      });
      createLedgerExpense.mockResolvedValue({ success: true, data: saved });
      browserOnline.mockReturnValue(true);
      act(() => window.dispatchEvent(new Event('online')));
      await waitFor(() =>
        expect(mounted.result.current.client.getQueryData(expenseKey)).toEqual([saved])
      );
      expect(createLedgerExpense).toHaveBeenCalledTimes(2);
      expect(createLedgerExpense.mock.calls[1][1]).toEqual(sent);
      await waitFor(() => expect(persisted()?.mutations).toEqual([]), { timeout: 3000 });
      mounted.unmount();
    }
  );
});
