'use client';

import type { QueryClient } from '@tanstack/react-query';
import type { PersistedClient } from '@tanstack/react-query-persist-client';
import { delMany, getMany } from 'idb-keyval';
import { expectedQueryAccount } from '@/components/providers/PrivateScope';
import { clearTripAccessModes } from '@/hooks/queries/fetcher';
import { type ConfirmedWebEntry, stopConfirmedWebWrites } from './confirmedWebWrites';
import { expenseDraftKey } from './expenseDraftStorage';
import { clearExpenseOutbox, type ExpenseOutboxEntry, getExpenseOutboxKey } from './expenseOutbox';
import { getQueryPersistKey } from './queryPersister';
import { clearSessionResponseCaches } from './sessionCaches';
import { retireSessionDocuments } from './sessionChange';
import { forgetAccountTickets } from './ticketStorage';
import { getConfirmedWebWriteKey, getWebWriteCoordinationKey } from './webWriteCoordination';

function accountStorage(account: string) {
  if (!/^[a-f0-9]{24}$/i.test(account)) throw new Error('Invalid account');
  const scope = 'user:' + account;
  const confirmed = getConfirmedWebWriteKey(scope);
  return {
    scope,
    confirmed,
    keys: [
      getExpenseOutboxKey(scope),
      confirmed,
      getWebWriteCoordinationKey(scope),
      getQueryPersistKey(scope),
    ],
  };
}

function journal<T>(value: unknown): Record<string, T> {
  if (value === undefined) return {};
  if (Object.prototype.toString.call(value) !== '[object Object]')
    throw new Error('Invalid journal');
  return value as Record<string, T>;
}

/** Inspect all durable writes in the same read, including work from other tabs.
 * Never restore or replay a mutation as a side effect of a deletion check. */
export async function checkLocalDeletion(
  account: string
): Promise<'ready' | 'pending' | 'unavailable'> {
  try {
    const { keys } = accountStorage(account);
    // Other documents retire via a storage event. A blocked origin cannot
    // enumerate this account's form drafts or send that notification.
    if (typeof localStorage === 'undefined' || !Number.isInteger(localStorage.length))
      return 'unavailable';
    const [expenses, writes, locks, cache] = await getMany<unknown>(keys);
    const completedExpenses = new Set<string>();
    for (const [id, entry] of Object.entries(journal<ExpenseOutboxEntry>(expenses))) {
      if (entry.status === 'pending' || entry.status === 'failed') return 'pending';
      if (entry.status !== 'done' || entry.vars?.input?.client_request_id !== id)
        return 'unavailable';
      completedExpenses.add(id);
    }
    const completed = new Set(completedExpenses);
    for (const [id, entry] of Object.entries(journal<ConfirmedWebEntry>(writes))) {
      if (entry.status === 'pending') return 'pending';
      if (
        !['done', 'rejected'].includes(entry.status) ||
        entry.request?.body?.client_request_id !== id
      )
        return 'unavailable';
      completed.add(id);
    }
    // A terminal write can outlive a crash between saving it and releasing the reservation.
    for (const id of Object.values(journal<string>(locks))) {
      if (!completed.has(id)) return 'unavailable';
    }
    if (cache !== undefined) {
      if (typeof cache !== 'string') return 'unavailable';
      const snapshot: PersistedClient = JSON.parse(cache);
      const { mutations } = snapshot.clientState;
      if (!Array.isArray(mutations)) return 'unavailable';
      // Even an expired cache may hold a pre-outbox request awaiting import.
      for (const { state, mutationKey } of mutations) {
        if (mutationKey?.[0] === 'expenses' && mutationKey[1] === 'create') {
          const vars = state.variables as ExpenseOutboxEntry['vars'] | undefined;
          const id = vars?.input?.client_request_id;
          if (!id || !completedExpenses.has(id)) return 'pending';
        } else if (state.isPaused || state.status === 'pending') return 'pending';
      }
    }
    return 'ready';
  } catch {
    return 'unavailable';
  }
}

function removeFormData(account: string) {
  // Older unscoped drafts and the shared quick-add preference have no proven owner.
  const draftPrefix = expenseDraftKey(`${location.origin}:${account}:`);
  for (let i = localStorage.length - 1; i >= 0; i--) {
    const key = localStorage.key(i);
    if (
      key &&
      (key.startsWith(draftPrefix) ||
        key.startsWith(`expense-defaults:v1:${account}:`) ||
        key === `trip-currency:v1:${account}` ||
        key === `entry-shortcuts:v1:${account}`)
    )
      localStorage.removeItem(key);
  }
}

/** Only after confirmed account deletion. The caller must leave the private
 * page even if the browser refuses to erase one of its storage areas. */
export async function clearDeletedAccount(account: string, client: QueryClient): Promise<void> {
  const { scope, keys, confirmed } = accountStorage(account);
  if (expectedQueryAccount(client) !== account) throw new Error('Account changed');
  retireSessionDocuments();
  stopConfirmedWebWrites(client);
  client.clear();
  clearTripAccessModes();
  const results = await Promise.allSettled([
    clearExpenseOutbox(client),
    clearSessionResponseCaches(),
    Promise.resolve().then(() => delMany([...keys, confirmed + ':wait'])),
    forgetAccountTickets(scope),
    Promise.resolve().then(() => removeFormData(account)),
  ]);
  if (results.some((result) => result.status === 'rejected'))
    throw new Error('Could not clear all local account data');
}
