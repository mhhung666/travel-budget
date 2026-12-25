import {
  bindWebWriteCoordination,
  claimWebTripWrite,
  getWebReservedRequestIds,
  releaseWebTripWrite,
} from './webWriteCoordination';
import { readExpenseOutbox } from './expenseOutbox';
import { tripKeys } from '@/hooks/queries/keys';
import type { TripShell } from '@/types';
import { z } from 'zod';
import {
  tripCreateV2Input,
  tripJoinInput,
  paymentCreateV2Input,
  paymentDeleteV2Input,
  isCentShare,
  activityDeletionInput,
  activityDeletionStateSchema,
  type ActivityDeletionInput,
} from '@travel-budget/contracts';
import { updateExpenseSchema, setBudgetSchema, setCurrencySettingsSchema } from './validation';
import { get, update } from 'idb-keyval';
import { onlineManager, type QueryClient } from '@tanstack/react-query';
import {
  getLedgerMutation,
  writeWebActivityDeletion,
  lookupWebActivityDeletion,
  createLedgerTrip,
  joinLedgerTrip,
  updateLedgerExpense,
  deleteLedgerExpense,
  writeWebPayment,
  writeWebTripSettings,
} from '@/actions';
import type { CreateTripInput, UpdateExpenseInput } from './validation';
import type { ActionResult } from '@/actions';

export type ConfirmedWebWrite =
  | { operation: 'activities.delete'; tripId: string; body: ActivityDeletionInput }
  | {
      operation: 'budget.set' | 'currency.set';
      tripId: string;
      body: {
        client_request_id: string;
        base_currency: string;
        expected_revision: string;
        [key: string]: unknown;
      };
    }
  | {
      operation: 'trip.create';
      body: {
        client_request_id: string;
        base_currency: string;
        name: string;
        description: string;
        start_date: string | null;
        end_date: string | null;
      };
      destination?: CreateTripInput['destination_location'];
    }
  | { operation: 'trip.join'; body: { client_request_id: string; invite_code: string } }
  | {
      operation: 'expense.update';
      tripId: string;
      expenseId: string;
      body: UpdateExpenseInput & {
        client_request_id: string;
        base_currency: string;
        expected_revision: string;
      };
    }
  | {
      operation: 'expense.delete';
      tripId: string;
      expenseId: string;
      body: { client_request_id: string; base_currency: string; expected_revision: string };
    }
  | {
      operation: 'payment.create' | 'payment.delete';
      tripId: string;
      paymentId?: string;
      body: {
        client_request_id: string;
        base_currency: string;
        expected_revision: string;
        from_id?: string;
        to_id?: string;
        amount?: number;
        note?: string;
      };
    };
export interface ConfirmedWebEntry {
  version: 2;
  request: ConfirmedWebWrite;
  status: 'pending' | 'done' | 'rejected';
  result?: unknown;
  error?: string;
  savedAt: number;
}
export const confirmedWebKey = ['confirmedWebWrites'] as const;
// Ephemeral UI state under the non-persisted journal prefix. A reload must
// always expose any still-pending entry for recovery.
export const sendingWebKey = [...confirmedWebKey, 'sending'] as const;
export const MAX_CONFIRMED_TERMINAL_ENTRIES = 50;
export const CONFIRMED_TERMINAL_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const KNOWN_OPERATIONS = new Set<ConfirmedWebWrite['operation']>([
  'activities.delete',
  'budget.set',
  'currency.set',
  'trip.create',
  'trip.join',
  'expense.update',
  'expense.delete',
  'payment.create',
  'payment.delete',
]);
type Journal = Record<string, ConfirmedWebEntry>;
const bindings = new WeakMap<QueryClient, { key: string; active: boolean; waitUntil?: number }>();
export function bindConfirmedWebWrites(client: QueryClient, scope: string) {
  const previous = bindings.get(client);
  if (previous) previous.active = false;
  bindWebWriteCoordination(client, scope);
  const key = `travel-budget-confirmed-v2:${encodeURIComponent(scope)}`;
  bindings.set(client, {
    key,
    active: true,
    ...(previous?.key === key ? { waitUntil: previous.waitUntil } : {}),
  });
  if (previous) {
    client.setQueryData(sendingWebKey, []);
    void client.resetQueries({ queryKey: confirmedWebKey, exact: true });
  }
}
/** Opaque login-generation guard; callers cannot carry a late result into a new binding. */
export function captureConfirmedWebScope(client: QueryClient): () => boolean {
  const owner = bindings.get(client);
  return () => !!owner?.active && bindings.get(client) === owner;
}
export function stopConfirmedWebWrites(client: QueryClient) {
  const b = bindings.get(client);
  if (b) b.active = false;
}
function binding(client: QueryClient) {
  const b = bindings.get(client);
  if (!b?.active) throw new Error('UNAUTHORIZED');
  return b;
}
export async function readConfirmedWebWrites(client: QueryClient): Promise<Journal> {
  const b = binding(client);
  const value = (await get(b.key)) ?? {};
  if (!b.active) throw new Error('UNAUTHORIZED');
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('ledger.storageInvalid');
  for (const [id, entry] of Object.entries(value as Journal)) {
    if (
      !entry ||
      entry.version !== 2 ||
      !['pending', 'done', 'rejected'].includes(entry.status) ||
      !Number.isFinite(entry.savedAt) ||
      !KNOWN_OPERATIONS.has(entry.request?.operation) ||
      entry.request?.body?.client_request_id !== id
    )
      throw new Error('ledger.storageInvalid');
    // Terminal entries never transmit again; only pending intents require full Zod schema validation.
    if (entry.status === 'pending') validateRequest(entry.request);
  }
  return value;
}

function pruneTerminalEntries(
  journal: Journal,
  keepId: string,
  reservedIds: Set<string>,
  now = Date.now()
): Journal {
  const kept: [string, ConfirmedWebEntry][] = [];
  const prunable: [string, ConfirmedWebEntry][] = [];
  for (const [id, item] of Object.entries(journal)) {
    if (item.status === 'pending' || id === keepId || reservedIds.has(id)) {
      kept.push([id, item]);
    } else if (now - item.savedAt <= CONFIRMED_TERMINAL_RETENTION_MS) {
      prunable.push([id, item]);
    }
  }
  const keptTerminalCount = kept.filter(([, item]) => item.status !== 'pending').length;
  const remainingSlots = Math.max(0, MAX_CONFIRMED_TERMINAL_ENTRIES - keptTerminalCount);
  prunable.sort(([, a], [, b]) => b.savedAt - a.savedAt);
  return Object.fromEntries([...kept, ...prunable.slice(0, remainingSlots)]);
}

async function writeEntry(client: QueryClient, entry: ConfirmedWebEntry, initial = false) {
  const b = binding(client);
  const reservedIds = await getWebReservedRequestIds(client);
  let result: Journal = {};
  let existed = false;
  await update<Journal>(b.key, (old = {}) => {
    if (!b.active) throw new Error('UNAUTHORIZED');
    const id = entry.request.body.client_request_id;
    if (
      initial &&
      Object.values(old).some(
        (e) =>
          e.status === 'pending' &&
          e.request.body.client_request_id !== id &&
          ('tripId' in e.request && 'tripId' in entry.request
            ? canonicalTrip(client, e.request.tripId) ===
              canonicalTrip(client, entry.request.tripId)
            : e.request.operation === entry.request.operation)
      )
    )
      throw new Error('ledger.pendingWrite');
    const existing = old[id];
    existed = Boolean(existing);
    if (existing && JSON.stringify(existing.request) !== JSON.stringify(entry.request))
      throw new Error('CONFLICT');
    const next = {
      ...old,
      [id]: existing?.status === 'done' || existing?.status === 'rejected' ? existing : entry,
    };
    result = pruneTerminalEntries(next, id, reservedIds);
    return result;
  });
  if (!b.active) throw new Error('UNAUTHORIZED');
  client.setQueryData(confirmedWebKey, result);
  return { entry: result[entry.request.body.client_request_id], existed };
}
const definitiveWriteRefusals = new Set([
  'INVITATION_INVALID',
  'FEATURE_NOT_AVAILABLE',
  'RESOURCE_CHANGED',
  'RESOURCE_GONE',
  'SETTLEMENT_CHANGED',
  'LEDGER_CURRENCY_MISMATCH',
  'NOT_FOUND',
  'VALIDATION_ERROR',
  'FORBIDDEN',
  'CONFLICT',
  'IDEMPOTENCY_CONFLICT',
]);
class WebWriteError extends Error {
  constructor(
    message: string,
    readonly retryAfter?: number,
    readonly code?: string
  ) {
    super(message);
  }
}
async function unwrap<T>(client: QueryClient, p: Promise<ActionResult<T>>) {
  const r = await p;
  if (!r.success) {
    if (r.retryAfter && Number.isFinite(r.retryAfter) && r.retryAfter > 0) {
      await saveWebCooldown(client, r.retryAfter);
    }
    throw new WebWriteError(r.error, r.retryAfter, r.code);
  }
  return r.data;
}
function refreshAfterCommit(client: QueryClient, request: ConfirmedWebWrite, openingTrip = false) {
  if (request.operation === 'trip.create') {
    // A Server Action issued by the outgoing list can navigate back to it
    // after the new itinerary opens. Refetch on return, after friends are added.
    // Standalone journal recovery stays on the current page and refreshes now.
    const refetchType = openingTrip ? 'none' : 'active';
    void client.invalidateQueries({ queryKey: tripKeys.list, refetchType });
    void client.invalidateQueries({ queryKey: tripKeys.visitedPlaces, refetchType });
    return;
  }
  void client.invalidateQueries();
}

export async function resumeConfirmedWebWrite(
  client: QueryClient,
  entry: ConfirmedWebEntry,
  options: { retryNotFound?: boolean; skipInitialLookup?: boolean; openingTrip?: boolean } = {}
): Promise<unknown> {
  const b = binding(client);
  const request = entry.request;
  if (entry.status === 'done') {
    await releaseWebTripWrite(client, request.body.client_request_id).catch(() => undefined);
    return entry.result;
  }
  if (entry.status === 'rejected') {
    await releaseWebTripWrite(client, request.body.client_request_id).catch(() => undefined);
    throw new Error(entry.error);
  }
  validateRequest(request);
  if (!onlineManager.isOnline()) throw new Error('ledger.onlineOnly');
  await assertCooldown(client);
  if ('tripId' in request)
    await claimWebTripWrite(client, request.tripId, request.body.client_request_id);
  if (!b.active) throw new Error('UNAUTHORIZED');
  if (request.operation === 'activities.delete') {
    const finish = async (state: unknown) => {
      const terminal = activityDeletionStateSchema.parse(state);
      if (!b.active) throw new Error('UNAUTHORIZED');
      if (terminal.status === 'not_found') return false;
      if (
        terminal.client_request_id !== request.body.client_request_id ||
        terminal.tripId !== canonicalTrip(client, request.tripId)
      )
        throw new Error('LEDGER_DATA_INVALID');
      if (
        terminal.status === 'committed' &&
        (terminal.result.dayId !== request.body.dayId ||
          [...terminal.result.activityIds].sort().join(',') !==
            request.body.targets
              .map((t) => t.activityId)
              .sort()
              .join(','))
      )
        throw new Error('LEDGER_DATA_INVALID');
      await writeEntry(client, {
        ...entry,
        status: terminal.status === 'committed' ? 'done' : 'rejected',
        result: terminal,
        error: terminal.status === 'rejected' ? terminal.code : undefined,
      });
      await releaseWebTripWrite(client, request.body.client_request_id).catch(() => undefined);
      void client.invalidateQueries();
      if (terminal.status === 'rejected') throw new Error(terminal.code);
      return terminal;
    };
    if (!options.skipInitialLookup) {
      // Recovery is lookup-only. A not_found receipt never silently resends a delete.
      const receipt = await unwrap(
        client,
        lookupWebActivityDeletion(request.tripId, request.body.client_request_id)
      );
      if (!b.active) throw new Error('UNAUTHORIZED');
      const found = await finish(receipt);
      if (found) return found;
      if (!options.retryNotFound) throw new Error('ledger.retryOriginal');
      // Querying may have set a shared deadline; repeat the guard immediately before sending.
      await assertCooldown(client);
      if (!b.active) throw new Error('UNAUTHORIZED');
    }
    let result;
    try {
      result = await unwrap(client, writeWebActivityDeletion(request.tripId, request.body));
    } catch (error) {
      if (
        b.active &&
        error instanceof WebWriteError &&
        definitiveWriteRefusals.has(error.code ?? '')
      ) {
        await writeEntry(client, { ...entry, status: 'rejected', error: error.code });
        await releaseWebTripWrite(client, request.body.client_request_id).catch(() => undefined);
        void client.invalidateQueries();
      }
      throw error;
    }
    const terminal = await finish(result);
    if (!terminal) throw new Error('LEDGER_DATA_INVALID');
    return terminal;
  }
  if (!options.skipInitialLookup) {
    const receipt = await unwrap(client, getLedgerMutation(request.body.client_request_id));
    if (!b.active) throw new Error('UNAUTHORIZED');
    if (receipt.status !== 'not_found' && receipt.operation !== request.operation)
      throw new Error('LEDGER_DATA_INVALID');
    if (
      receipt.status === 'committed' &&
      'base_currency' in request.body &&
      receipt.ledger?.baseCurrency !== request.body.base_currency
    )
      throw new Error('LEDGER_DATA_INVALID');
    if (
      receipt.status === 'committed' &&
      'expenseId' in request &&
      receipt.result &&
      'expenseId' in receipt.result &&
      receipt.result.expenseId !== request.expenseId
    )
      throw new Error('LEDGER_DATA_INVALID');
    if (receipt.status === 'rejected') {
      await writeEntry(client, { ...entry, status: 'rejected', error: receipt.code });
      await releaseWebTripWrite(client, request.body.client_request_id).catch(() => undefined);
      void client.invalidateQueries();
      throw new Error(receipt.code);
    }
    if (receipt.status === 'committed') {
      const result =
        request.operation === 'trip.create' || request.operation === 'trip.join'
          ? { id: receipt.result.tripId }
          : receipt.result;
      await writeEntry(client, { ...entry, status: 'done', result });
      await releaseWebTripWrite(client, request.body.client_request_id).catch(() => undefined);
      refreshAfterCommit(client, request, options.openingTrip);
      return result;
    }
  }
  let result: unknown;
  try {
    switch (request.operation) {
      case 'trip.create':
        result = await unwrap(client, createLedgerTrip(request.body, request.destination));
        break;
      case 'trip.join':
        result = await unwrap(client, joinLedgerTrip(request.body));
        break;
      case 'budget.set':
      case 'currency.set':
        result = await unwrap(
          client,
          writeWebTripSettings(
            request.tripId,
            request.operation === 'budget.set' ? 'budget' : 'currency',
            request.body
          )
        );
        break;
      case 'expense.update':
        result = await unwrap(
          client,
          updateLedgerExpense(request.tripId, request.expenseId, request.body)
        );
        break;
      case 'expense.delete':
        result = await unwrap(
          client,
          deleteLedgerExpense(request.tripId, request.expenseId, request.body)
        );
        break;
      default:
        result = await unwrap(
          client,
          writeWebPayment(request.tripId, request.operation, request.body, request.paymentId)
        );
    }
  } catch (error) {
    // Only an explicit write refusal can retire this intent. Transport failures and
    // lookup denials remain unknown: a committed receipt may be temporarily inaccessible.
    const refused = error instanceof WebWriteError && definitiveWriteRefusals.has(error.code ?? '');
    if (b.active) {
      await writeEntry(client, {
        ...entry,
        status: refused ? 'rejected' : 'pending',
        error: error instanceof Error ? error.message : String(error),
      });
      if (refused) {
        await releaseWebTripWrite(client, request.body.client_request_id).catch(() => undefined);
        void client.invalidateQueries();
      }
    }
    throw error;
  }
  if (!b.active) throw new Error('UNAUTHORIZED');
  await writeEntry(client, { ...entry, status: 'done', result });
  await releaseWebTripWrite(client, request.body.client_request_id).catch(() => undefined);
  // The expense editor awaits its own targeted refresh before showing success.
  // Recovery has no mounted editor, so still refresh on receipt lookup or replay.
  const editorWillRefresh =
    options.skipInitialLookup &&
    (request.operation === 'expense.update' || request.operation === 'expense.delete');
  if (!editorWillRefresh) refreshAfterCommit(client, request, options.openingTrip);
  return result;
}
function validateRequest(request: ConfirmedWebWrite) {
  if (
    !request ||
    ![
      'activities.delete',
      'budget.set',
      'currency.set',
      'trip.create',
      'trip.join',
      'expense.update',
      'expense.delete',
      'payment.create',
      'payment.delete',
    ].includes(request.operation)
  )
    throw new Error('VALIDATION_ERROR');
  if (
    'tripId' in request &&
    (typeof request.tripId !== 'string' ||
      !/^(?:[a-f0-9]{24}|[a-z0-9]{6,10})$/.test(request.tripId))
  )
    throw new Error('VALIDATION_ERROR');
  const confirmation = z.object({
    client_request_id: z.string().uuid(),
    base_currency: z.string().regex(/^[A-Z]{3}$/),
    expected_revision: z.string().regex(/^[a-f0-9]{64}$/),
  });
  if (request.operation === 'activities.delete') activityDeletionInput.parse(request.body);
  else if (request.operation === 'trip.create') tripCreateV2Input.parse(request.body);
  else if (request.operation === 'trip.join') tripJoinInput.parse(request.body);
  else {
    confirmation.parse(request.body);
    if (request.operation === 'payment.create') paymentCreateV2Input.parse(request.body);
    else if (request.operation === 'payment.delete') paymentDeleteV2Input.parse(request.body);
    else if (request.operation === 'expense.update') updateExpenseSchema.parse(request.body);
    else if (request.operation === 'budget.set') {
      const body = setBudgetSchema.parse(request.body);
      if (
        (body.total != null && !isCentShare(body.total)) ||
        body.categories?.some((c) => !isCentShare(c.amount))
      )
        throw new Error('VALIDATION_ERROR');
    } else if (request.operation === 'currency.set') setCurrencySettingsSchema.parse(request.body);
  }
}
function canonicalTrip(client: QueryClient, id: string) {
  return client.getQueryData<TripShell>(tripKeys.shell(id))?.id ?? id;
}
export async function confirmWebWrite(
  client: QueryClient,
  request: ConfirmedWebWrite,
  onPersisted?: (entry: ConfirmedWebEntry) => void
) {
  const owner = captureConfirmedWebScope(client);
  if (!onlineManager.isOnline()) throw new Error('ledger.onlineOnly');
  validateRequest(request);
  await readConfirmedWebWrites(client);
  await assertCooldown(client);
  if (!owner()) throw new Error('UNAUTHORIZED');
  if ('tripId' in request) {
    const c = await readExpenseOutbox(client);
    if (
      Object.values(c).some(
        (e) =>
          e.status === 'pending' &&
          canonicalTrip(client, e.vars.tripId) === canonicalTrip(client, request.tripId)
      )
    )
      throw new Error('ledger.pendingWrite');
  }
  if (!owner()) throw new Error('UNAUTHORIZED');
  const id = request.body.client_request_id;
  client.setQueryData<string[]>(sendingWebKey, (ids = []) => [...ids, id]);
  try {
    const { entry: durable, existed } = await writeEntry(
      client,
      { version: 2, request: structuredClone(request), status: 'pending', savedAt: Date.now() },
      true
    );
    onPersisted?.(durable);
    return await resumeConfirmedWebWrite(client, durable, {
      retryNotFound: true,
      skipInitialLookup: !existed,
      openingTrip: request.operation === 'trip.create',
    });
  } finally {
    if (owner())
      client.setQueryData<string[]>(sendingWebKey, (ids) => ids?.filter((item) => item !== id));
  }
}
export async function assertNoConfirmedWebWrite(client: QueryClient, tripId: string) {
  if (!bindings.has(client)) return; // Standalone clients have no durable application journal.
  await assertCooldown(client);
  const entries = await readConfirmedWebWrites(client);
  if (
    Object.values(entries).some(
      (e) =>
        e.status === 'pending' &&
        'tripId' in e.request &&
        canonicalTrip(client, e.request.tripId) === canonicalTrip(client, tripId)
    )
  )
    throw new Error('ledger.pendingWrite');
}

async function assertCooldown(client: QueryClient) {
  const b = binding(client);
  const persisted = (await get<number>(`${b.key}:wait`)) ?? 0;
  if (!b.active) throw new Error('UNAUTHORIZED');
  if (typeof persisted !== 'number' || !Number.isFinite(persisted) || persisted < 0)
    throw new Error('ledger.storageInvalid');
  b.waitUntil = Math.max(b.waitUntil ?? 0, persisted);
  if (Date.now() < b.waitUntil) throw new Error('ledger.wait');
}

export async function saveWebCooldown(client: QueryClient, seconds: number) {
  const b = binding(client);
  const until = Date.now() + seconds * 1000;
  b.waitUntil = Math.max(b.waitUntil ?? 0, until);
  await update<number>(`${b.key}:wait`, (old) => Math.max(old ?? 0, until));
}

export async function assertWebCooldown(client: QueryClient) {
  if (bindings.has(client)) await assertCooldown(client);
}
