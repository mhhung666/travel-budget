'use client';

import { confirmWebWrite, assertNoConfirmedWebWrite } from '@/lib/confirmedWebWrites';
import { useRef } from 'react';
import { saveExpenseOutbox } from '@/lib/expenseOutbox';
import {
  notifyManager,
  onlineManager,
  useMutation,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';

import type { UpdateExpenseInput } from '@/lib/validation';
import type { AuthUserWithCreatedAt } from '@/actions';
import type { Expense, Member, TripShell } from '@/types';
import { buildOptimisticExpense, newOptimisticId } from '@/lib/optimisticExpense';
import {
  expenseCreateMutationKey,
  executeExpenseCreate,
  expenseCreateRetryOptions,
  invalidateExpenseDerived,
  refreshAfterExpenseCreates,
  type CreateExpenseVars,
  type ExpenseCreateContext,
  reconcileExpenseCreate,
} from '@/lib/offlineMutations';
import { tripKeys } from './keys';
import { trackProductEvent } from '@/lib/productEvents';
import { addExpenseShellProjection, expenseShellDelta } from '@/lib/expenseShellProjection';

export type ExpenseOutcome = 'saved' | 'refreshFailed' | 'rejected';

export type ExpenseSubmission = {
  wasOffline: boolean;
  /** A committed expense is never a rejected draft, even when a read fails. */
  settled: Promise<ExpenseOutcome>;
};

// Forms sharing a client must capture, persist and apply each local projection in order.
// Serializing only the server mutation would still allow onMutate snapshots to race.
const preparationQueues = new WeakMap<QueryClient, Promise<void>>();

async function prepareExpenseCreate(
  client: QueryClient,
  prepare: () => Promise<ExpenseCreateContext>
): Promise<ExpenseCreateContext> {
  const previous = preparationQueues.get(client) ?? Promise.resolve();
  const result = previous.then(prepare);
  // A failed local write must not prevent the next submission from being saved.
  const settled = result.then(
    () => {},
    () => {}
  );
  preparationQueues.set(client, settled);
  try {
    return await result;
  } finally {
    if (preparationQueues.get(client) === settled) preparationQueues.delete(client);
  }
}

/**
 * Expense create/update/delete mutations for a trip.
 *
 * `create` is **offline-capable** (ROADMAP #5 Phase 2): it optimistically inserts
 * a placeholder expense (see {@link buildOptimisticExpense}) so the row appears
 * instantly, and when offline the mutation pauses and is replayed on reconnect
 * (the matching global defaults in {@link registerOfflineMutationDefaults} let it
 * survive a reload). `update`/`delete` stay online-only and are guarded in the UI.
 *
 * On settle each invalidates the expenses query plus the derived settlement /
 * stats / activity queries so those views refetch in the background.
 */
export function useExpenseMutations(tripId: string) {
  const queryClient = useQueryClient();
  const acknowledgements = useRef(
    new WeakMap<
      CreateExpenseVars,
      {
        resolve: (wasOffline: boolean) => void;
        reject: (error: unknown) => void;
        refreshed?: Promise<boolean>;
      }
    >()
  );
  const invalidate = () => invalidateExpenseDerived(queryClient, tripId);

  const create = useMutation({
    mutationKey: expenseCreateMutationKey,
    mutationFn: (vars: CreateExpenseVars) => executeExpenseCreate(queryClient, vars),
    ...expenseCreateRetryOptions,
    onMutate: (vars: CreateExpenseVars): Promise<ExpenseCreateContext> =>
      prepareExpenseCreate(queryClient, async () => {
        await assertNoConfirmedWebWrite(queryClient, vars.tripId);
        const wasOffline = !onlineManager.isOnline();
        if (vars.contractVersion === 2 && vars.input.base_currency !== 'TWD' && wasOffline)
          throw new Error('ledger.onlineOnly');
        if (wasOffline) {
          trackProductEvent('offline_expense', { state: 'queued' });
        }
        const key = tripKeys.expenses(vars.tripId);
        // Stop in-flight refetches from clobbering the optimistic insert.
        await queryClient.cancelQueries({ queryKey: key });
        await queryClient.cancelQueries({ queryKey: tripKeys.shell(vars.tripId) });
        const members = queryClient.getQueryData<Member[]>(tripKeys.members(vars.tripId)) ?? [];
        const shellKey = tripKeys.shell(vars.tripId);
        const previousShell = queryClient.getQueryData<TripShell>(shellKey);
        const currentUser = queryClient.getQueryData<AuthUserWithCreatedAt | null>(
          tripKeys.currentUser
        );
        const optimistic = buildOptimisticExpense(vars.input, {
          tripId: vars.tripId,
          members,
          id: newOptimisticId(),
          createdAt: new Date().toISOString(),
        });
        let appliedShell: TripShell | undefined;
        if (previousShell && currentUser) {
          const personalShare =
            vars.input.splits.find((split) => split.user_id === currentUser.id)?.share_amount ?? 0;
          const today = new Date();
          const todayKey = [
            today.getFullYear(),
            String(today.getMonth() + 1).padStart(2, '0'),
            String(today.getDate()).padStart(2, '0'),
          ].join('-');
          appliedShell = addExpenseShellProjection(previousShell, vars.input.client_request_id!, {
            expense_count: 1,
            total_spent: personalShare,
            today_spent:
              vars.input.date === todayKey
                ? vars.input.original_amount * vars.input.exchange_rate
                : 0,
          });
        }
        const context = { optimisticId: optimistic.id, previousShell, appliedShell, wasOffline };
        await saveExpenseOutbox(queryClient, vars, context, 'pending');
        // Publish the share before the row and notify React about both in one batch.
        notifyManager.batch(() => {
          if (previousShell && appliedShell) {
            const delta = expenseShellDelta(previousShell, appliedShell);
            // Another request may settle while IndexedDB is writing. Apply only this
            // contribution to the current value, without reviving a rejected one.
            queryClient.setQueryData<TripShell>(shellKey, (current) =>
              current
                ? addExpenseShellProjection(current, vars.input.client_request_id!, delta)
                : current
            );
          }
          queryClient.setQueryData<Expense[]>(key, (old = []) => [optimistic, ...old]);
        });
        acknowledgements.current.get(vars)?.resolve(wasOffline);
        return context;
      }),
    onError: (_err, vars, ctx) => {
      acknowledgements.current.get(vars)?.reject(_err);
      reconcileExpenseCreate(queryClient, vars, ctx);
      if (ctx?.wasOffline) {
        trackProductEvent('offline_expense', { state: 'failed' });
      }
    },
    onSuccess: (data, vars, ctx) => {
      reconcileExpenseCreate(queryClient, vars, ctx, data);
      trackProductEvent('activation_step', { step: 'expense_created' });
      if (ctx?.wasOffline) {
        trackProductEvent('offline_expense', { state: 'synced' });
      }
    },
    onSettled: (_data, _err, vars) => {
      // Keep reads out of the mutation lifecycle. Otherwise useExpenses would
      // keep rendering a pending copy beside the committed row while we refresh.
      const refreshed = refreshAfterExpenseCreates(queryClient, vars);
      const acknowledgement = acknowledgements.current.get(vars);
      if (acknowledgement) acknowledgement.refreshed = refreshed;
    },
  });

  const update = useMutation({
    mutationFn: ({ expenseId, input }: { expenseId: string; input: UpdateExpenseInput }) =>
      confirmWebWrite(queryClient, {
        operation: 'expense.update',
        tripId,
        expenseId,
        body: {
          ...input,
          base_currency: input.base_currency!,
          client_request_id: input.client_request_id ?? crypto.randomUUID(),
          expected_revision: input.expected_revision!,
        },
      }).then(invalidate),
  });

  const remove = useMutation({
    mutationFn: (expense: Expense) =>
      confirmWebWrite(queryClient, {
        operation: 'expense.delete',
        tripId,
        expenseId: expense.id,
        body: {
          client_request_id: crypto.randomUUID(),
          base_currency: expense.ledger!.baseCurrency,
          expected_revision: expense.revision!,
        },
      }).then(invalidate),
  });

  // Allocate per submission, without mutating a caller's reusable form data.
  const withRequestId = (vars: CreateExpenseVars): CreateExpenseVars => ({
    ...vars,
    input: {
      ...vars.input,
      client_request_id: vars.input.client_request_id ?? crypto.randomUUID(),
    },
  });
  return {
    create: {
      ...create,
      enqueue: async (vars: CreateExpenseVars): Promise<ExpenseSubmission> => {
        const request = withRequestId(vars);
        const local = new Promise<boolean>((resolve, reject) => {
          acknowledgements.current.set(request, { resolve, reject });
        });
        const settled: Promise<ExpenseOutcome> = create.mutateAsync(request).then(
          async () =>
            (await acknowledgements.current.get(request)?.refreshed) ? 'saved' : 'refreshFailed',
          () => 'rejected'
        );
        const wasOffline = await local;
        // Let the queued query observers update before the form uncovers the
        // ledger. The network write continues independently.
        await new Promise<void>(notifyManager.schedule);
        return { wasOffline, settled };
      },
      mutate: ((vars, options) =>
        create.mutate(withRequestId(vars), options)) as typeof create.mutate,
      mutateAsync: ((vars, options) =>
        create.mutateAsync(withRequestId(vars), options)) as typeof create.mutateAsync,
    },
    update,
    remove,
  };
}
