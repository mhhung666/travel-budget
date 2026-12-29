import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { bindQueryAccount } from '@/components/providers/PrivateScope';
import { checkLocalDeletion, clearDeletedAccount } from '@/lib/accountDeletionLocal';
import { bindConfirmedWebWrites, captureConfirmedWebScope } from '@/lib/confirmedWebWrites';
import { expenseDraftKey } from '@/lib/expenseDraftStorage';
import { bindExpenseOutbox, getExpenseOutboxKey } from '@/lib/expenseOutbox';
import { getQueryPersistKey } from '@/lib/queryPersister';
import { onSessionChange } from '@/lib/sessionChange';
import { webTickets } from '@/lib/ticketStorage';
import { getConfirmedWebWriteKey, getWebWriteCoordinationKey } from '@/lib/webWriteCoordination';

const storage = vi.hoisted(() => {
  const journal = new Map<string, unknown>();
  const tickets = new Map<string, unknown>();
  return {
    journal,
    tickets,
    read: vi.fn(async (keys: string[]) => keys.map((key) => journal.get(key))),
    remove: vi.fn(async (keys: string[], store = journal) => {
      for (const key of keys) store.delete(key);
    }),
  };
});
vi.mock('idb-keyval', () => ({
  createStore: () => storage.tickets,
  keys: async (store: Map<string, unknown>) => [...store.keys()],
  getMany: storage.read,
  delMany: storage.remove,
}));
vi.mock('@/actions', () => ({}));

const account = 'a'.repeat(24);
const other = 'b'.repeat(24);
const scope = 'user:' + account;
const outbox = getExpenseOutboxKey(scope);
const confirmed = getConfirmedWebWriteKey(scope);
const reservations = getWebWriteCoordinationKey(scope);
const cache = getQueryPersistKey(scope);
const variables = { input: { client_request_id: 'expense' } };
const done = { expense: { vars: variables, status: 'done' } };
const rejected = {
  update: { request: { body: { client_request_id: 'update' } }, status: 'rejected' },
};
const draft = (owner: string) => expenseDraftKey(`${location.origin}:${owner}:trip:JPY:v2`);

let client: QueryClient;
beforeEach(() => {
  client = new QueryClient();
  bindQueryAccount(client, scope);
  bindExpenseOutbox(client, scope);
  bindConfirmedWebWrites(client, scope);
  localStorage.clear();
});
afterEach(() => {
  client.clear();
  storage.journal.clear();
  storage.tickets.clear();
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

it.each([
  [outbox, 'pending'],
  [outbox, 'failed'],
  [confirmed, 'pending'],
])('keeps %s %s work intact until resolved', async (key, status) => {
  storage.journal.set(key, { id: { status } });
  expect(await checkLocalDeletion(account)).toBe('pending');
  expect(storage.remove).not.toHaveBeenCalled();
  expect(storage.journal.get(key)).toEqual({ id: { status } });
});

it('checks old mutations without replay, allowing a stale copy of a completed expense', async () => {
  const mutation = {
    mutationKey: ['expenses', 'create'],
    state: { variables, isPaused: true, status: 'pending' },
  };
  storage.journal.set(cache, JSON.stringify({ clientState: { mutations: [mutation] } }));
  expect(await checkLocalDeletion(account)).toBe('pending');
  expect(storage.journal.has(outbox)).toBe(false);
  storage.journal.set(outbox, done);
  storage.journal.set(confirmed, rejected);
  storage.journal.set(reservations, { trip: 'expense', another: 'update' });
  expect(await checkLocalDeletion(account)).toBe('ready');
  storage.journal.set(reservations, { trip: 'unknown' });
  expect(await checkLocalDeletion(account)).toBe('unavailable');
});

it('fails closed on an unavailable or damaged journal and never scans anonymous storage', async () => {
  expect(await checkLocalDeletion('')).toBe('unavailable');
  expect(storage.read).not.toHaveBeenCalled();
  storage.read.mockRejectedValueOnce(new Error('blocked'));
  expect(await checkLocalDeletion(account)).toBe('unavailable');
  storage.journal.set(confirmed, { id: { status: 'unknown' } });
  expect(await checkLocalDeletion(account)).toBe('unavailable');
  storage.journal.clear();
  storage.journal.set(cache, 'not json');
  expect(await checkLocalDeletion(account)).toBe('unavailable');
  storage.journal.clear();
  vi.stubGlobal('localStorage', undefined);
  expect(await checkLocalDeletion(account)).toBe('unavailable');
});

it('retires the document and erases only the deleted owner’s writes, preferences, drafts and tickets', async () => {
  const otherScope = 'user:' + other;
  const changed = vi.fn();
  const stop = onSessionChange(changed);
  const owner = captureConfirmedWebScope(client);
  vi.stubGlobal('crypto', { subtle: {} });
  const currentWallet = webTickets(scope, 'trip', 'code');
  const otherWallet = webTickets(otherScope, 'trip', 'code');
  const remove = vi.fn(async () => true);
  vi.stubGlobal('caches', { delete: remove });
  client.setQueryData(['trips'], ['private']);
  storage.journal.set(outbox, done);
  storage.journal.set(confirmed, rejected);
  storage.journal.set(reservations, { trip: 'update' });
  storage.journal.set(confirmed + ':wait', 1);
  storage.journal.set(cache, JSON.stringify({ clientState: { mutations: [] } }));
  storage.journal.set(getExpenseOutboxKey(otherScope), { other: { status: 'pending' } });
  for (const id of [scope, otherScope]) {
    storage.tickets.set(id, 'key');
    storage.tickets.set(id + '|trip|code|file', 'sealed');
  }
  const preferences = (id: string) => [
    draft(id),
    'trip-currency:v1:' + id,
    'entry-shortcuts:v1:' + id,
    `expense-defaults:v1:${id}:trip:TWD`,
  ];
  const keep = [...preferences(other), expenseDraftKey('trip'), 'quick-add:last-trip'];
  for (const key of [...preferences(account), ...keep]) localStorage.setItem(key, 'personal');
  try {
    expect(await checkLocalDeletion(account)).toBe('ready');
    expect(localStorage.getItem(draft(account))).toBe('personal');
    await clearDeletedAccount(account, client);
    expect(changed).toHaveBeenCalledOnce();
    expect(owner()).toBe(false);
    expect(client.getQueryData(['trips'])).toBeUndefined();
    expect(remove).toHaveBeenCalledWith('pages');
    expect([...storage.journal.keys()]).toEqual([getExpenseOutboxKey(otherScope)]);
    expect(Object.keys(localStorage).sort()).toEqual(keep.sort());
    expect([...storage.tickets.keys()]).toEqual([otherScope, otherScope + '|trip|code|file']);
    await expect(currentWallet.keys()).rejects.toThrow('UNAVAILABLE');
    await expect(otherWallet.keys()).resolves.toEqual(['file']);
  } finally {
    stop();
  }
});

it('does not retire the replacement account or erase either store on a client mismatch', async () => {
  bindQueryAccount(client, 'user:' + other);
  client.setQueryData(['trips'], ['replacement']);
  await expect(clearDeletedAccount(account, client)).rejects.toThrow('Account changed');
  expect(client.getQueryData(['trips'])).toEqual(['replacement']);
  expect(storage.remove).not.toHaveBeenCalled();
});

it('still hides private data and attempts independent cleanup when one store fails', async () => {
  client.setQueryData(['trips'], ['private']);
  storage.remove.mockImplementationOnce(() => {
    throw new Error('blocked');
  });
  localStorage.setItem(draft(account), 'unsaved');
  storage.tickets.set(scope, 'key');
  await expect(clearDeletedAccount(account, client)).rejects.toThrow('Could not clear');
  expect(client.getQueryData(['trips'])).toBeUndefined();
  expect(localStorage.getItem(draft(account))).toBeNull();
  expect(storage.tickets.size).toBe(0);
});
