import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister';
import type { CreateExpenseVars, ExpenseCreateContext } from './offlineMutations';
import type { PersistedClient } from '@tanstack/react-query-persist-client';
import { get, set, del } from 'idb-keyval';
import { createExpenseOutbox, isLegacyExpenseRequest } from './expenseOutbox';
import { buildOptimisticExpense } from './optimisticExpense';
import { tripKeys } from '@/hooks/queries/keys';
import { replaceEqualDeep } from '@tanstack/react-query';
import type { Expense } from '@/types';
import {
  expenseShellDelta,
  projectExpenseShell,
  type ProjectedExpenseShell,
} from './expenseShellProjection';

/**
 * IndexedDB-backed persister for the TanStack Query cache (ROADMAP #5 Phase 1).
 *
 * Persisting query results to IndexedDB is what makes the app readable offline:
 * trip/expense/settlement data fetched via server actions is dehydrated to disk
 * and rehydrated on next load, so a previously-viewed trip still renders with no
 * network. IndexedDB (not localStorage) because a long trip's expense list can
 * exceed localStorage's ~5MB budget.
 *
 * Bump {@link PERSIST_BUSTER} whenever the cached shape changes (or query keys
 * are restructured) so stale caches are dropped instead of rehydrated wrong.
 */

const LEGACY_IDB_KEY = 'travel-budget-rq-cache';
const IDB_KEY_PREFIX = `${LEGACY_IDB_KEY}:`;

/** Cache-shape version. Bump to invalidate every client's persisted cache. */
export const PERSIST_BUSTER = 'v28-friend-invitations';

/** 7 days: long enough to cover a trip offline, short enough to self-clean. */
export const PERSIST_MAX_AGE = 7 * 24 * 60 * 60 * 1000;

export function getQueryPersistKey(cacheScope: string): string {
  return `${IDB_KEY_PREFIX}${encodeURIComponent(cacheScope)}`;
}

export function isTripListKey(key: readonly unknown[]) {
  return key.length === 1 && key[0] === tripKeys.list[0];
}

const transportMessages = new Set([
  'Failed to fetch',
  'Load failed',
  'NetworkError when attempting to fetch resource.',
]);

// A disconnected browser can report navigator.onLine=true. A failed background
// read must not evict the last good list from this account's next offline start.
// Only project a successful snapshot onto disk, leaving the live error and retry
// controls intact. No action error, failed first read or diagnostic is persisted.
function offlineSnapshot(client: PersistedClient, scope: string): PersistedClient {
  const { clientState } = client;
  const list = clientState.queries.find((query) => isTripListKey(query.queryKey));
  if (!list || (list.state.status === 'success' && !list.state.fetchFailureReason)) return client;

  const { state } = list;
  const queries = clientState.queries.filter((query) => query !== list);
  const failures = [state.error, state.fetchFailureReason].filter((error) => error != null);
  if (
    scope.startsWith('user:') &&
    Array.isArray(state.data) &&
    Date.now() - state.dataUpdatedAt <= PERSIST_MAX_AGE &&
    failures.length > 0 &&
    failures.every((error) => error instanceof TypeError && transportMessages.has(error.message))
  ) {
    queries.push({
      ...list,
      state: {
        ...state,
        status: 'success',
        fetchStatus: 'idle',
        isInvalidated: true,
        error: null,
        errorUpdatedAt: 0,
        errorUpdateCount: 0,
        fetchFailureCount: 0,
        fetchFailureReason: null,
      },
    });
  }
  return { ...client, clientState: { ...clientState, queries } };
}

export function createQueryPersister(cacheScope: string) {
  let active = true;
  const cache = createAsyncStoragePersister({
    key: getQueryPersistKey(cacheScope),
    // Keep the offline schedule; booking references and attachment keys only
    // belong in a user's explicitly encrypted wallet, never in a plain query.
    serialize: (client) =>
      JSON.stringify(offlineSnapshot(client, cacheScope), (key, value) => {
        if (key === 'confirmation_code') return '';
        if (key === 'ticket_details' || key === 'ticketDetails') return undefined;
        if (
          key === 'attachments' &&
          Array.isArray(value) &&
          value.some((item) => typeof item?.key === 'string' && item.key.startsWith('itinerary/'))
        )
          return [];
        return value;
      }),
    deserialize: (serialized) => {
      const client: PersistedClient = JSON.parse(serialized);
      for (const mutation of client.clientState.mutations) {
        if (
          mutation.mutationKey?.[0] === 'expenses' &&
          mutation.mutationKey?.[1] === 'create' &&
          mutation.state.status === 'pending'
        ) {
          // The previous page's in-flight request no longer has a live retryer.
          // Restore it as paused so resumePausedMutations can replay the same key.
          mutation.state.isPaused = true;
          const vars = mutation.state.variables as CreateExpenseVars;
          const context = mutation.state.context as ExpenseCreateContext | undefined;
          // Legacy queues already carry a UUID in their placeholder. Reuse it so even
          // a second reload before the upgraded cache flush gets the same request key.
          const legacyId = context?.optimisticId?.replace(/^optimistic_/, '');
          if (vars?.input && !vars.input.client_request_id) {
            vars.input.client_request_id =
              legacyId && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(legacyId)
                ? legacyId
                : crypto.randomUUID();
          }
        }
      }
      return client;
    },
    storage: {
      getItem: (key) => get(key),
      setItem: (key, value) => (active ? set(key, value) : Promise.resolve()),
      removeItem: (key) => del(key),
    },
    // Coalesce rapid cache writes (navigating between trip tabs) into one flush.
    throttleTime: 1000,
  });
  const outbox = createExpenseOutbox(cacheScope);
  return {
    ...cache,
    stop: () => {
      active = false;
    },
    // Read-cache expiry and logout do not delete unresolved UUIDs from the independent journal.
    removeClient: cache.removeClient,
    restoreClient: async () => {
      let saved;
      try {
        saved = await cache.restoreClient();
      } catch {
        /* A damaged read cache must not hide the independent outbox. */
      }
      let entries = await outbox.read();
      // Import old queues before allowing cache expiry/buster handling to remove them.
      for (const mutation of saved?.clientState.mutations ?? []) {
        const vars = mutation.state.variables as CreateExpenseVars;
        if (
          mutation.mutationKey?.[0] === 'expenses' &&
          mutation.mutationKey?.[1] === 'create' &&
          vars?.input?.client_request_id &&
          !entries[vars.input.client_request_id]
        ) {
          await outbox.write({
            vars,
            context: mutation.state.context as ExpenseCreateContext,
            status: mutation.state.status === 'error' ? 'failed' : 'pending',
            createdAt: mutation.state.submittedAt,
          });
        }
      }
      entries = await outbox.read();
      const fresh =
        saved && saved.buster === PERSIST_BUSTER && Date.now() - saved.timestamp <= PERSIST_MAX_AGE;
      const client: PersistedClient = fresh
        ? saved!
        : {
            timestamp: Date.now(),
            buster: PERSIST_BUSTER,
            clientState: { mutations: [], queries: [] },
          };
      // Older tabs could accept a profile from a replacement cookie. Do
      // not restore a mixed read snapshot. Keep the owner's independent
      // outbox and pending mutations so a login change never erases work.
      const account = client.clientState.queries.find(
        (query) => query.queryKey[0] === tripKeys.currentUser[0]
      )?.state.data;
      if (
        account &&
        typeof account === 'object' &&
        'id' in account &&
        'user:' + account.id !== cacheScope
      )
        client.clientState.queries = [];
      client.clientState.mutations = client.clientState.mutations.filter(
        (m) => m.mutationKey?.[0] !== 'expenses' || m.mutationKey?.[1] !== 'create'
      );
      const placeholders = new Map<string, Expense>();
      // The journal is authoritative; stale query snapshots must not resurrect placeholders.
      for (const query of client.clientState.queries) {
        if (
          query.queryKey[0] === 'trip' &&
          query.queryKey[2] === 'expenses' &&
          Array.isArray(query.state.data)
        ) {
          for (const expense of query.state.data as Expense[])
            placeholders.set(expense.id, expense);
          query.state.data = (query.state.data as Expense[]).filter(
            (e) => !e.id.startsWith('optimistic_')
          );
        }
      }
      // Multiple tabs can have independent projections based on the same server total.
      // Unwind pending and failed local projections, including sequential submissions,
      // then include every durable pending entry once. Rejected drafts contribute no totals.
      for (const query of client.clientState.queries) {
        // A hard reload can beat the throttled flush after trip creation
        // or place confirmation. Keep the snapshots available offline and
        // revalidate the list and the corresponding layers on the next read.
        if (
          query.queryKey[0] === tripKeys.list[0] ||
          query.queryKey[0] === tripKeys.visitedPlaces[0] ||
          query.queryKey[0] === tripKeys.mapPhotos[0]
        )
          query.state.isInvalidated = true;
        if (query.queryKey[0] !== 'trip') continue;
        // A reload can precede the disk flush replacing a temporary ID or a linked expense.
        // Keep the offline snapshot available and revalidate it when online.
        if (
          ['itinerary', 'activityExpenses', 'expenses', 'checklists'].includes(
            String(query.queryKey[2])
          )
        )
          query.state.isInvalidated = true;
        const tripEntries = Object.values(entries).filter(
          (entry) => entry.vars.tripId === query.queryKey[1]
        );
        if (!tripEntries.length) continue;
        if (
          ['shell', 'expenses', 'settlement', 'stats', 'activity', 'expenseTags'].includes(
            String(query.queryKey[2])
          )
        )
          query.state.isInvalidated = true;
        if (query.queryKey[2] !== 'shell') continue;
        const projections = tripEntries.filter(
          (entry) =>
            entry.status !== 'done' && entry.context?.previousShell && entry.context.appliedShell
        );
        // A legacy request is never sent, so like a rejected draft it contributes no totals.
        const pending = projections.filter(
          (entry) => entry.status === 'pending' && !isLegacyExpenseRequest(entry.vars)
        );
        let base = query.state.data as ProjectedExpenseShell;
        // Another tab may have last persisted an older server summary. A durable
        // submission captured after that snapshot supplies the newer baseline.
        const earliest = [...projections].sort((a, b) => a.createdAt - b.createdAt)[0];
        const recoveredBase =
          !base.expenseProjection &&
          earliest &&
          saved!.timestamp < earliest.createdAt &&
          (base.ledger?.baseCurrency ?? 'TWD') ===
            (earliest.context!.previousShell!.ledger?.baseCurrency ?? 'TWD');
        if (recoveredBase) base = earliest.context!.previousShell!;
        if (base.expenseProjection) {
          const { base: serverBase, contributions } = base.expenseProjection;
          const retained = { ...contributions };
          for (const entry of tripEntries) {
            const id = entry.vars.input.client_request_id!;
            if (
              entry.status === 'failed' ||
              (entry.status === 'done' && !entry.expense) ||
              (entry.status === 'pending' && isLegacyExpenseRequest(entry.vars))
            )
              delete retained[id];
          }
          for (const entry of pending) {
            retained[entry.vars.input.client_request_id!] = expenseShellDelta(
              entry.context!.previousShell!,
              entry.context!.appliedShell!
            );
          }
          // Keep confirmed contributions until a server read replaces the base.
          // Unlike value matching, this also handles a failure after a prior restore
          // combined independent tabs or removed another rejected contribution.
          query.state.data = projectExpenseShell(serverBase, retained);
          continue;
        }
        const unwound = new Set<ExpenseCreateContext>();
        while (true) {
          const projection = projections.find(
            (entry) =>
              !unwound.has(entry.context!) &&
              replaceEqualDeep(entry.context!.appliedShell, base) === entry.context!.appliedShell
          )?.context;
          if (!projection) break;
          unwound.add(projection);
          base = projection.previousShell!;
        }
        if (
          recoveredBase ||
          unwound.size ||
          pending.some(
            (entry) =>
              replaceEqualDeep(entry.context!.previousShell, base) === entry.context!.previousShell
          )
        ) {
          query.state.data = projectExpenseShell(
            base,
            Object.fromEntries(
              pending.map((entry) => [
                entry.vars.input.client_request_id!,
                expenseShellDelta(entry.context!.previousShell!, entry.context!.appliedShell!),
              ])
            )
          );
        }
      }
      for (const entry of Object.values(entries)) {
        if (
          entry.status === 'done' &&
          entry.expense &&
          fresh &&
          saved!.timestamp < (entry.updatedAt ?? 0)
        ) {
          const query = client.clientState.queries.find(
            (q) =>
              JSON.stringify(q.queryKey) === JSON.stringify(tripKeys.expenses(entry.vars.tripId))
          );
          if (query)
            query.state.data = [
              entry.expense,
              ...(query.state.data as Expense[]).filter((e) => e.id !== entry.expense!.id),
            ];
        }
        if (entry.status !== 'pending' || isLegacyExpenseRequest(entry.vars)) continue;
        const { vars } = entry;
        const optimisticId =
          entry.context?.optimisticId ?? `optimistic_${vars.input.client_request_id}`;
        const context = entry.context ?? { optimisticId, wasOffline: true };
        client.clientState.mutations.push({
          mutationKey: ['expenses', 'create'],
          state: {
            context,
            variables: vars,
            data: undefined,
            error: null,
            failureCount: 0,
            failureReason: null,
            isPaused: true,
            status: 'pending',
            submittedAt: entry.createdAt,
          },
        });
        const queryKey = tripKeys.expenses(vars.tripId);
        let query = client.clientState.queries.find(
          (q) => JSON.stringify(q.queryKey) === JSON.stringify(queryKey)
        );
        if (!query) {
          query = {
            queryKey,
            queryHash: JSON.stringify(queryKey),
            state: {
              data: [],
              dataUpdateCount: 1,
              dataUpdatedAt: 0,
              error: null,
              errorUpdateCount: 0,
              errorUpdatedAt: 0,
              fetchFailureCount: 0,
              fetchFailureReason: null,
              fetchMeta: null,
              isInvalidated: true,
              status: 'success',
              fetchStatus: 'idle',
            },
          };
          client.clientState.queries.push(query);
        }
        query.state.data = [
          placeholders.get(optimisticId) ??
            buildOptimisticExpense(vars.input, {
              tripId: vars.tripId,
              id: optimisticId,
              members: [],
              createdAt: new Date(entry.createdAt).toISOString(),
            }),
          ...(query.state.data as Expense[]),
        ];
      }
      return client;
    },
  };
}

/** Remove the pre-user-partition cache. It must never be restored by newer builds. */
export async function removeLegacyQueryCache(): Promise<void> {
  await del(LEGACY_IDB_KEY);
}
