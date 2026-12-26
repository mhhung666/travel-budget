import { otherTripRoute, refreshTripList } from '@/hooks/queries/tripListCache';
import { claimWebTripWrite } from './webWriteCoordination';
import { saveWebCooldown, assertWebCooldown } from './confirmedWebWrites';
import { replaceEqualDeep, type QueryClient } from '@tanstack/react-query';
import { isLegacyExpenseRequest, saveExpenseOutbox } from './expenseOutbox';
import { createLedgerExpense } from '@/actions';
import type { ActionResult } from '@/actions';
import type { CreateExpenseInput } from '@/lib/validation';
import { tripKeys } from '@/hooks/queries/keys';
import { trackProductEvent } from '@/lib/productEvents';
import type { Expense, TripShell } from '@/types';
import { removeExpenseShellProjection, type ProjectedExpenseShell } from './expenseShellProjection';

export interface ExpenseCreateContext {
  optimisticId: string;
  previousShell?: TripShell;
  appliedShell?: TripShell;
  wasOffline: boolean;
}

/** Remove only this mutation's placeholder; never restore a stale whole-list snapshot. */
export function reconcileExpenseCreate(
  queryClient: QueryClient,
  vars: CreateExpenseVars,
  context: ExpenseCreateContext | undefined,
  expense?: Expense
) {
  if (
    !queryClient
      .getMutationCache()
      .getAll()
      .some((m) => m.state.variables === vars)
  )
    return;
  const key = tripKeys.expenses(vars.tripId);
  if (expense || context?.optimisticId) {
    queryClient.setQueryData<Expense[]>(key, (current = []) => {
      const remaining = current.filter(
        (item) => item.id !== context?.optimisticId && item.id !== expense?.id
      );
      return expense ? [expense, ...remaining] : remaining;
    });
  }
  const shell = queryClient.getQueryData<ProjectedExpenseShell>(tripKeys.shell(vars.tripId));
  if (!expense && shell?.expenseProjection && vars.input.client_request_id) {
    queryClient.setQueryData(
      tripKeys.shell(vars.tripId),
      removeExpenseShellProjection(shell, vars.input.client_request_id)
    );
  } else if (
    !expense &&
    context?.previousShell &&
    context.appliedShell &&
    replaceEqualDeep(
      context.appliedShell,
      queryClient.getQueryData(tripKeys.shell(vars.tripId))
    ) === context.appliedShell
  ) {
    // Compare values because persistence restores the context and cache as separate objects.
    // Only restore an unchanged projection; preserve concurrent/refetched changes.
    queryClient.setQueryData(tripKeys.shell(vars.tripId), context.previousShell);
  }
}

/**
 * Offline-queued mutation plumbing (ROADMAP #5 Phase 2).
 *
 * Expense creation is the one write supported offline: when the device is
 * offline the mutation is paused (default `networkMode: 'online'`), persisted to
 * IndexedDB alongside the query cache, and replayed on reconnect — including
 * after a full reload, which is why the mutation function must be re-registered
 * here via {@link registerOfflineMutationDefaults} (only the mutation key +
 * variables are serialized, never the function).
 *
 * Edit/delete remain online-only (guarded in the UI), so they don't need this.
 */

/** Mutation key shared by the live `useExpenseMutations` create + the defaults. */
export const expenseCreateMutationKey = ['expenses', 'create'] as const;

/** Variables for a create mutation — `tripId` is carried so a resumed (post
 * reload) mutation can target the right trip without a live component. */
export interface CreateExpenseVars {
  tripId: string;
  /** Missing only on records queued before v2, which are never sent. */
  contractVersion?: 2;
  input: CreateExpenseInput;
  /** Atomically replace a rejected draft only after its corrected submission is durable. */
  replacesRequestId?: string;
}

export async function unwrap<T>(p: Promise<ActionResult<T>>): Promise<T> {
  const result = await p;
  if (!result.success) throw new Error(result.error);
  return result.data;
}

class RetryableExpenseError extends Error {}

/** A rejected transport cannot tell us whether the server committed. Reuse the same key. */
export async function executeExpenseCreate(
  queryClient: QueryClient,
  vars: CreateExpenseVars
): Promise<Expense> {
  // Clearing the cache on logout does not cancel TanStack's existing retry timer.
  // Never send a removed request under a later authenticated session.
  if (
    !queryClient
      .getMutationCache()
      .getAll()
      .some((mutation) => mutation.state.variables === vars)
  ) {
    throw new Error('Expense request was cleared');
  }
  if (isLegacyExpenseRequest(vars)) throw new Error('Legacy expense request is not sent');
  const context = queryClient
    .getMutationCache()
    .getAll()
    .find((m) => m.state.variables === vars)?.state.context as ExpenseCreateContext | undefined;
  // A restored request must also reach durable storage before any network send.
  try {
    await saveExpenseOutbox(queryClient, vars, context, 'pending');
  } catch {
    throw new RetryableExpenseError('Unable to save expense locally');
  }
  if (
    !queryClient
      .getMutationCache()
      .getAll()
      .some((m) => m.state.variables === vars)
  )
    throw new Error('Expense request was cleared');
  try {
    await assertWebCooldown(queryClient);
    await claimWebTripWrite(queryClient, vars.tripId, vars.input.client_request_id!);
  } catch (error) {
    throw new RetryableExpenseError(error instanceof Error ? error.message : String(error));
  }
  if (
    !queryClient
      .getMutationCache()
      .getAll()
      .some((m) => m.state.variables === vars)
  )
    throw new Error('Expense request was cleared');
  let result: ActionResult<Expense>;
  try {
    result = await createLedgerExpense(vars.tripId, vars.input);
  } catch (error) {
    throw new RetryableExpenseError(error instanceof Error ? error.message : String(error));
  }
  if (!result.success) {
    if (result.retryAfter) {
      await saveWebCooldown(queryClient, result.retryAfter);
      throw new RetryableExpenseError(result.error);
    }
    if (result.code === 'INTERNAL_ERROR') throw new RetryableExpenseError(result.error);
    try {
      await saveExpenseOutbox(queryClient, vars, context, 'failed', result.error);
    } catch {
      throw new RetryableExpenseError('Unable to save expense failure');
    }
    throw new Error(result.error);
  }
  try {
    await saveExpenseOutbox(queryClient, vars, context, 'done', undefined, result.data);
  } catch {
    throw new RetryableExpenseError('Unable to save expense confirmation');
  }
  return result.data;
}

export const expenseCreateRetryOptions = {
  retry: (_failureCount: number, error: Error) => error instanceof RetryableExpenseError,
  retryDelay: (attempt: number) => Math.min(1000 * 2 ** attempt, 30_000),
};

const pendingRefreshes = new WeakMap<QueryClient, Map<string, Promise<boolean>>>();

/** Consecutive entries share a single read after the last write. An earlier
 * server snapshot would otherwise erase a later optimistic contribution.
 * Never await this from onSettled: the mutation is still pending there. */
export function refreshAfterExpenseCreates(client: QueryClient, vars: CreateExpenseVars) {
  const cache = client.getMutationCache();
  if (!cache.getAll().some((mutation) => mutation.state.variables === vars))
    return Promise.resolve(false);
  const { tripId } = vars;
  const other = otherTripRoute(client, tripId);
  const key = other ? [tripId, other].sort().join(':') : tripId;
  const pending = pendingRefreshes.get(client) ?? new Map<string, Promise<boolean>>();
  pendingRefreshes.set(client, pending);
  const current = pending.get(key);
  if (current) return current;

  const refreshed = new Promise<boolean>((resolve) => {
    const unsubscribe = cache.subscribe((event) => {
      if (event.type !== 'updated' && event.type !== 'removed') return;
      const writing = client.isMutating({
        mutationKey: expenseCreateMutationKey,
        predicate: (mutation) => {
          const id = (mutation.state.variables as CreateExpenseVars | undefined)?.tripId;
          return id === tripId || (other !== undefined && id === other);
        },
      });
      if (writing) return;
      unsubscribe();
      pending.delete(key);
      // Clearing the session removes pending mutations. Do not start new reads.
      resolve(event.type === 'removed' ? false : invalidateExpenseDerived(client, tripId));
    });
  });
  pending.set(key, refreshed);
  return refreshed;
}

/** Refresh the totals on the current screen. A failed read after a successful
 * write must never mark the journal entry as failed or trigger a second send. */
export async function invalidateExpenseDerived(client: QueryClient, tripId: string) {
  const other = otherTripRoute(client, tripId);
  const routes = other ? [tripId, other] : [tripId];
  const totals = routes.flatMap((id) => [
    tripKeys.expenses(id),
    tripKeys.shell(id),
    tripKeys.settlement(id),
    tripKeys.stats(id),
    tripKeys.activityExpenses(id),
  ]);
  const refresh = Promise.all([
    ...totals.map((queryKey) => client.invalidateQueries({ queryKey })),
    refreshTripList(client),
  ]);
  for (const id of routes) {
    void client.invalidateQueries({ queryKey: tripKeys.expenseTags(id) });
    void client.invalidateQueries({ queryKey: tripKeys.activity(id) });
  }
  await refresh;
  // A picker or tab can become visible while its background read is in flight.
  // Join that read without restarting it or issuing another write.
  const visible = [tripKeys.list, ...totals].flatMap((queryKey) => {
    const query = client.getQueryCache().find({ queryKey });
    return query?.isActive() ? [query] : [];
  });
  await Promise.allSettled(
    visible.filter((q) => q.state.fetchStatus === 'fetching').map((q) => q.promise)
  );
  // The next optimistic entry cancels the previous read, leaving the saved
  // values marked stale. Only a completed read error warrants a warning.
  return !visible.some(
    (q) => q.isActive() && q.state.status === 'error' && q.state.fetchStatus === 'idle'
  );
}

/**
 * Register the global create-expense mutation defaults on the QueryClient. Call
 * once at app start (see QueryProvider). Supplies the `mutationFn` so paused
 * mutations rehydrated from storage can resume after a reload, and an `onSettled`
 * that reconciles the cache once the replay lands.
 */
export function registerOfflineMutationDefaults(queryClient: QueryClient): void {
  queryClient.setMutationDefaults(expenseCreateMutationKey, {
    mutationFn: (vars: CreateExpenseVars) => executeExpenseCreate(queryClient, vars),
    ...expenseCreateRetryOptions,
    onSuccess: (data, vars, context: ExpenseCreateContext | undefined) => {
      reconcileExpenseCreate(queryClient, vars, context, data);
      trackProductEvent('activation_step', { step: 'expense_created' });
      trackProductEvent('offline_expense', { state: 'synced' });
    },
    onError: (_error, vars, context: ExpenseCreateContext | undefined) => {
      reconcileExpenseCreate(queryClient, vars, context);
      trackProductEvent('offline_expense', { state: 'failed' });
    },
    onSettled: (_data, _error, vars) => {
      if (vars) void refreshAfterExpenseCreates(queryClient, vars);
    },
  });
}
