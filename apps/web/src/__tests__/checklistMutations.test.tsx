import type { PropsWithChildren } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Checklist } from '@/types';
import { tripKeys } from '@/hooks/queries/keys';

const updateChecklistItem = vi.fn();
const addChecklistItem = vi.fn();
const removeChecklistItem = vi.fn();

vi.mock('@/actions', () => ({
  createChecklist: vi.fn(),
  createChecklistWithItems: vi.fn(),
  updateChecklist: vi.fn(),
  deleteChecklist: vi.fn(),
  addChecklistItem: (...args: unknown[]) => addChecklistItem(...args),
  updateChecklistItem: (...args: unknown[]) => updateChecklistItem(...args),
  removeChecklistItem: (...args: unknown[]) => removeChecklistItem(...args),
}));

import { useChecklistMutations } from '@/hooks/queries/useChecklistMutations';

const TRIP_ID = 'trip-1';
const LIST_ID = 'list-1';
const ITEM_ID = 'item-1';
const VIEWER_ID = 'user-1';

const initialChecklist: Checklist = {
  id: LIST_ID,
  trip_id: TRIP_ID,
  kind: 'todo',
  title: 'Before departure',
  items: [
    {
      id: ITEM_ID,
      text: 'Passport',
      done: false,
      done_by: [],
      assignee_id: null,
      assignee_name: null,
    },
  ],
  created_at: '2026-09-01T00:00:00.000Z',
  updated_at: '2026-09-01T00:00:00.000Z',
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('useChecklistMutations', () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    vi.clearAllMocks();
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    queryClient.setQueryData(tripKeys.checklists(TRIP_ID), [initialChecklist]);
    queryClient.setQueryData(tripKeys.currentUser, { id: VIEWER_ID });
  });

  const wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );

  it('checks an item immediately and reconciles without invalidating the list query', async () => {
    const response = deferred<{
      success: true;
      data: Checklist;
    }>();
    updateChecklistItem.mockReturnValue(response.promise);
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
    const { result } = renderHook(() => useChecklistMutations(TRIP_ID), { wrapper });

    act(() => {
      result.current.updateItem.mutate({
        checklistId: LIST_ID,
        itemId: ITEM_ID,
        data: { done: true },
      });
    });

    await waitFor(() => {
      const item = queryClient.getQueryData<Checklist[]>(tripKeys.checklists(TRIP_ID))?.[0]
        .items[0];
      expect(item).toMatchObject({ done: true, done_by: [VIEWER_ID] });
      expect(result.current.pendingItemIds.has(ITEM_ID)).toBe(true);
    });

    response.resolve({
      success: true,
      data: {
        ...initialChecklist,
        updated_at: '2026-09-02T00:00:00.000Z',
        items: [{ ...initialChecklist.items[0], done: true, done_by: [VIEWER_ID] }],
      },
    });

    await waitFor(() => {
      expect(result.current.pendingItemIds.has(ITEM_ID)).toBe(false);
      expect(invalidate).not.toHaveBeenCalled();
    });
  });

  const key = tripKeys.checklists(TRIP_ID);
  const entries = () => queryClient.getQueryData<Checklist[]>(key)![0].items;
  const added = { ...initialChecklist.items[0], id: 'item-2', text: 'Tickets' };

  it('reconciles two quick additions independently even when the second response arrives first', async () => {
    const first = deferred<{ success: true; data: Checklist }>();
    const second = deferred<{ success: true; data: Checklist }>();
    addChecklistItem.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const { result } = renderHook(() => useChecklistMutations(TRIP_ID), { wrapper });
    const next = { ...added, id: 'item-3' }; // Equal text is a valid second item.
    const initial = initialChecklist.items[0];
    act(() => result.current.addItem.mutate({ checklistId: LIST_ID, data: { text: added.text } }));
    await waitFor(() => expect(entries()).toHaveLength(2));
    act(() => result.current.addItem.mutate({ checklistId: LIST_ID, data: { text: next.text } }));
    await waitFor(() => expect(entries()).toHaveLength(3));
    second.resolve({ success: true, data: { ...initialChecklist, items: [initial, added, next] } });
    await waitFor(() => expect(entries()[2].id).toBe(next.id));
    first.resolve({ success: true, data: { ...initialChecklist, items: [initial, added] } });
    await waitFor(() => expect(entries()).toEqual([initial, added, next]));
  });

  it.each(['toggle', 'remove'] as const)(
    'a failed %s never restores the temporary ID of a successful addition',
    async (op) => {
      const add = deferred<{ success: true; data: Checklist }>();
      const fail = deferred<never>();
      addChecklistItem.mockReturnValueOnce(add.promise);
      const change = op === 'toggle' ? updateChecklistItem : removeChecklistItem;
      change.mockReturnValueOnce(fail.promise);
      const { result } = renderHook(() => useChecklistMutations(TRIP_ID), { wrapper });
      act(() =>
        result.current.addItem.mutate({ checklistId: LIST_ID, data: { text: added.text } })
      );
      await waitFor(() => expect(entries()[1].id).toMatch(/^optimistic-/));
      act(() => {
        const args = { checklistId: LIST_ID, itemId: ITEM_ID };
        if (op === 'toggle') result.current.updateItem.mutate({ ...args, data: { done: true } });
        else result.current.removeItem.mutate(args);
      });
      await waitFor(() => expect(change).toHaveBeenCalledTimes(1));
      const saved = [initialChecklist.items[0], added];
      add.resolve({ success: true, data: { ...initialChecklist, items: saved } });
      await waitFor(() => expect(entries().at(-1)?.id).toBe(added.id));
      fail.reject(new Error('offline'));
      await waitFor(() => expect(entries()).toEqual(saved));
    }
  );

  it.each([true, false])(
    'keeps one confirmed item if a refetch includes it: %s',
    async (included) => {
      const add = deferred<{ success: true; data: Checklist }>();
      addChecklistItem.mockReturnValueOnce(add.promise);
      const { result } = renderHook(() => useChecklistMutations(TRIP_ID), { wrapper });
      act(() =>
        result.current.addItem.mutate({ checklistId: LIST_ID, data: { text: added.text } })
      );
      await waitFor(() => expect(entries()[1].id).toMatch(/^optimistic-/));
      const confirmed = { ...initialChecklist, items: [...initialChecklist.items, added] };
      queryClient.setQueryData(key, [included ? confirmed : initialChecklist]);
      add.resolve({ success: true, data: confirmed });
      await waitFor(() => expect(result.current.addItem.isSuccess).toBe(true));
      expect(entries()).toEqual(confirmed.items);
    }
  );

  it('a rejected addition removes just its own pending item', async () => {
    const add = deferred<never>();
    addChecklistItem.mockReturnValueOnce(add.promise);
    const { result } = renderHook(() => useChecklistMutations(TRIP_ID), { wrapper });
    act(() => result.current.addItem.mutate({ checklistId: LIST_ID, data: { text: 'failed' } }));
    await waitFor(() => expect(entries()).toHaveLength(2));
    const checked = { ...initialChecklist.items[0], done: true, done_by: [VIEWER_ID] };
    updateChecklistItem.mockResolvedValueOnce({
      success: true,
      data: { ...initialChecklist, items: [checked] },
    });
    await act(async () => {
      await result.current.updateItem.mutateAsync({
        checklistId: LIST_ID,
        itemId: ITEM_ID,
        data: { done: true },
      });
    });
    add.reject(new Error('offline'));
    await waitFor(() => expect(entries()).toEqual([checked]));
  });

  it('restores the previous item when the server rejects the update', async () => {
    const response = deferred<never>();
    updateChecklistItem.mockReturnValue(response.promise);
    const { result } = renderHook(() => useChecklistMutations(TRIP_ID), { wrapper });

    act(() => {
      result.current.updateItem.mutate({
        checklistId: LIST_ID,
        itemId: ITEM_ID,
        data: { done: true },
      });
    });
    await waitFor(() =>
      expect(
        queryClient.getQueryData<Checklist[]>(tripKeys.checklists(TRIP_ID))?.[0].items[0].done
      ).toBe(true)
    );

    response.reject(new Error('network'));

    await waitFor(() =>
      expect(
        queryClient.getQueryData<Checklist[]>(tripKeys.checklists(TRIP_ID))?.[0].items[0].done
      ).toBe(false)
    );
  });
});
