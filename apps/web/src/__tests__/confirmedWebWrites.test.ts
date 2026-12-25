import { beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import {
  bindConfirmedWebWrites,
  stopConfirmedWebWrites,
  confirmWebWrite,
  readConfirmedWebWrites,
  resumeConfirmedWebWrite,
  CONFIRMED_TERMINAL_RETENTION_MS,
  MAX_CONFIRMED_TERMINAL_ENTRIES,
  type ConfirmedWebEntry,
  type ConfirmedWebWrite,
} from '@/lib/confirmedWebWrites';
const h = vi.hoisted(() => ({
  storage: new Map<string, unknown>(),
  save: vi.fn(),
  lookup: vi.fn(),
  write: vi.fn(),
}));
vi.mock('idb-keyval', () => ({
  get: async (key: string) => structuredClone(h.storage.get(key)),
  update: async (key: string, fn: (old: unknown) => unknown) => {
    await h.save();
    h.storage.set(key, structuredClone(fn(h.storage.get(key))));
  },
}));
vi.mock('@/actions', () => ({
  getLedgerMutation: h.lookup,
  lookupWebActivityDeletion: h.lookup,
  writeWebActivityDeletion: h.write,
  writeWebPayment: h.write,
  createLedgerTrip: h.write,
  joinLedgerTrip: h.write,
  writeWebTripSettings: h.write,
  updateLedgerExpense: h.write,
  deleteLedgerExpense: h.write,
}));
const tripId = '0123456789abcdef01234567';
const client = (scope = 'local:actor') => {
  const c = new QueryClient();
  bindConfirmedWebWrites(c, scope);
  return c;
};
const request = (): Extract<
  ConfirmedWebWrite,
  { operation: 'payment.create' | 'payment.delete' }
> => ({
  operation: 'payment.create',
  tripId,
  body: {
    client_request_id: crypto.randomUUID(),
    base_currency: 'USD',
    expected_revision: 'a'.repeat(64),
    from_id: '0123456789abcdef01234568',
    to_id: '0123456789abcdef01234569',
    amount: 2.01,
    note: '',
  },
});
beforeEach(() => {
  h.storage.clear();
  vi.clearAllMocks();
  h.save.mockResolvedValue(undefined);
  h.lookup.mockResolvedValue({ success: true, data: { status: 'not_found' } });
  h.write.mockResolvedValue({ success: true, data: { tripId, paymentId: 'payment' } });
});
describe('confirmed Web ledger journal', () => {
  it('lets the expense editor refresh once but refreshes independently during recovery', async () => {
    const c = client();
    const refresh = vi.spyOn(c, 'invalidateQueries');
    const deletion = (): ConfirmedWebWrite => ({
      operation: 'expense.delete',
      tripId,
      expenseId: '0123456789abcdef01234568',
      body: {
        client_request_id: crypto.randomUUID(),
        base_currency: 'USD',
        expected_revision: 'a'.repeat(64),
      },
    });
    await confirmWebWrite(c, deletion());
    expect(refresh).not.toHaveBeenCalled();
    const pending = deletion();
    h.write.mockRejectedValueOnce(new TypeError('lost response'));
    await expect(confirmWebWrite(c, pending)).rejects.toThrow('lost response');
    h.lookup.mockResolvedValueOnce({
      success: true,
      data: {
        status: 'committed',
        operation: pending.operation,
        result: { tripId, expenseId: '0123456789abcdef01234568' },
        ledger: { baseCurrency: 'USD', moneyScale: 2 },
      },
    });
    await resumeConfirmedWebWrite(
      c,
      (await readConfirmedWebWrites(c))[pending.body.client_request_id]
    );
    expect(refresh).toHaveBeenCalledOnce();
  });
  it('cannot send when durable saving fails', async () => {
    h.save.mockRejectedValueOnce(new Error('quota'));
    await expect(confirmWebWrite(client(), request())).rejects.toThrow('quota');
    expect(h.lookup).not.toHaveBeenCalled();
    expect(h.write).not.toHaveBeenCalled();
  });
  it('recovers a lost response after reload by querying the original UUID, without sending again', async () => {
    const c = client(),
      r = request();
    h.write.mockRejectedValueOnce(new TypeError('response lost'));
    await expect(confirmWebWrite(c, r)).rejects.toThrow('response lost');
    const entry = Object.values(await readConfirmedWebWrites(client()))[0];
    expect(entry.request).toEqual(r);
    h.lookup.mockResolvedValueOnce({
      success: true,
      data: {
        status: 'committed',
        operation: 'payment.create',
        result: { tripId, paymentId: 'payment' },
        ledger: { baseCurrency: 'USD', moneyScale: 2 },
      },
    });
    await resumeConfirmedWebWrite(client(), entry);
    expect(h.lookup).toHaveBeenLastCalledWith(r.body.client_request_id);
    expect(h.write).toHaveBeenCalledOnce();
    expect(Object.values(await readConfirmedWebWrites(client()))[0].status).toBe('done');
  });
  it('freezes an ambiguous request and blocks a second UUID for the same trip', async () => {
    const c = client();
    h.write.mockRejectedValueOnce(new TypeError('offline'));
    await expect(confirmWebWrite(c, request())).rejects.toThrow('offline');
    await expect(confirmWebWrite(c, request())).rejects.toThrow('ledger.pendingWrite');
    expect(h.write).toHaveBeenCalledOnce();
  });
  it('does not expose a journal to another account or environment', async () => {
    h.write.mockRejectedValueOnce(new TypeError('offline'));
    await expect(confirmWebWrite(client(), request())).rejects.toThrow();
    expect(await readConfirmedWebWrites(client('local:other'))).toEqual({});
    expect(await readConfirmedWebWrites(client('different-environment:actor'))).toEqual({});
  });
  it('sends a brand-new UUID in one round-trip without a pre-flight receipt lookup', async () => {
    const c = client();
    await confirmWebWrite(c, request());
    expect(h.lookup).not.toHaveBeenCalled();
    expect(h.write).toHaveBeenCalledOnce();
  });
  it('stops between receipt lookup and sending during recovery when the account logs out', async () => {
    const c = client(),
      r = request();
    h.write.mockRejectedValueOnce(new TypeError('lost response'));
    await expect(confirmWebWrite(c, r)).rejects.toThrow('lost response');
    const entry = (await readConfirmedWebWrites(c))[r.body.client_request_id];
    h.write.mockClear();
    h.lookup.mockImplementationOnce(async () => {
      stopConfirmedWebWrites(c);
      return { success: true, data: { status: 'not_found' } };
    });
    await expect(resumeConfirmedWebWrite(c, entry)).rejects.toThrow('UNAUTHORIZED');
    expect(h.write).not.toHaveBeenCalled();
  });
  it('keeps a recovered conflict terminal and permits a newly confirmed intent', async () => {
    const c = client(),
      r = request();
    h.write.mockRejectedValueOnce(new TypeError('lost response'));
    await expect(confirmWebWrite(c, r)).rejects.toThrow('lost response');
    const entry = (await readConfirmedWebWrites(c))[r.body.client_request_id];
    h.lookup.mockResolvedValueOnce({
      success: true,
      data: { status: 'rejected', operation: 'payment.create', code: 'SETTLEMENT_CHANGED' },
    });
    await expect(resumeConfirmedWebWrite(c, entry)).rejects.toThrow('SETTLEMENT_CHANGED');
    h.write.mockClear();
    await confirmWebWrite(c, request());
    expect(h.write).toHaveBeenCalledOnce();
  });
  it('validates precision before durable confirmation', async () => {
    const r = request();
    r.body.amount = 0.001;
    await expect(confirmWebWrite(client(), r)).rejects.toThrow();
    expect(h.save).not.toHaveBeenCalled();
  });
});

it.each(['lookup', 'write'] as const)(
  'persists account-wide 429 waiting from %s and preserves it across reload',
  async (origin) => {
    const r = request(),
      c = client();
    if (origin === 'write') {
      h.write.mockResolvedValueOnce({
        success: false,
        error: 'BUSY',
        code: 'BUSY',
        retryAfter: 120,
      });
      await expect(confirmWebWrite(c, r)).rejects.toThrow('BUSY');
    } else {
      h.write.mockRejectedValueOnce(new TypeError('lost response'));
      await expect(confirmWebWrite(c, r)).rejects.toThrow('lost response');
      h.write.mockClear();
      const entry = (await readConfirmedWebWrites(c))[r.body.client_request_id];
      h.lookup.mockResolvedValueOnce({
        success: false,
        error: 'BUSY',
        code: 'BUSY',
        retryAfter: 120,
      });
      await expect(resumeConfirmedWebWrite(c, entry)).rejects.toThrow('BUSY');
    }
    const other = request();
    other.tripId = '0123456789abcdef01234570';
    await expect(confirmWebWrite(client(), other)).rejects.toThrow('ledger.wait');
    expect(h.write).toHaveBeenCalledTimes(origin === 'write' ? 1 : 0);
  }
);
it('retains the original wait in memory when saving the cooldown fails', async () => {
  const c = client(),
    r = request();
  h.write.mockRejectedValueOnce(new TypeError('lost response'));
  await expect(confirmWebWrite(c, r)).rejects.toThrow('lost response');
  h.write.mockClear();
  const entry = (await readConfirmedWebWrites(c))[r.body.client_request_id];
  h.lookup.mockImplementationOnce(async () => {
    h.save.mockRejectedValueOnce(new Error('quota'));
    return { success: false, error: 'BUSY', code: 'BUSY', retryAfter: 120 };
  });
  await expect(resumeConfirmedWebWrite(c, entry)).rejects.toThrow('quota');
  await expect(confirmWebWrite(c, request())).rejects.toThrow('ledger.wait');
  expect(h.write).not.toHaveBeenCalled();
});
it('refuses a receipt for a different operation or ledger without retiring the original UUID', async () => {
  const c = client(),
    r = request();
  h.write.mockRejectedValueOnce(new TypeError('lost response'));
  await expect(confirmWebWrite(c, r)).rejects.toThrow('lost response');
  h.write.mockClear();
  const pendingEntry = () => readConfirmedWebWrites(c).then((j) => j[r.body.client_request_id]);
  h.lookup.mockResolvedValueOnce({
    success: true,
    data: {
      status: 'committed',
      operation: 'expense.delete',
      ledger: { baseCurrency: 'USD', moneyScale: 2 },
      result: { tripId },
    },
  });
  await expect(resumeConfirmedWebWrite(c, await pendingEntry())).rejects.toThrow(
    'LEDGER_DATA_INVALID'
  );
  h.lookup.mockResolvedValueOnce({
    success: true,
    data: {
      status: 'committed',
      operation: r.operation,
      ledger: { baseCurrency: 'TWD', moneyScale: 2 },
      result: { tripId },
    },
  });
  await expect(resumeConfirmedWebWrite(c, await pendingEntry())).rejects.toThrow(
    'LEDGER_DATA_INVALID'
  );
  expect(h.write).not.toHaveBeenCalled();
  expect((await pendingEntry()).status).toBe('pending');
});
it('shares an atomic trip reservation with an existing create-expense sender across reload', async () => {
  const { claimWebTripWrite, releaseWebTripWrite } = await import('@/lib/webWriteCoordination');
  const c = client(),
    uuid = crypto.randomUUID();
  await claimWebTripWrite(c, tripId, uuid);
  const r = request();
  await expect(confirmWebWrite(c, r)).rejects.toThrow('ledger.pendingWrite');
  expect(h.lookup).not.toHaveBeenCalled();
  expect(h.write).not.toHaveBeenCalled();
  await releaseWebTripWrite(c, uuid);
  const reloaded = client();
  await resumeConfirmedWebWrite(reloaded, Object.values(await readConfirmedWebWrites(reloaded))[0]);
  expect(h.write).toHaveBeenCalledOnce();
});
it('quarantines malformed storage and preserves it without sending', async () => {
  const c = client(),
    key = 'travel-budget-confirmed-v2:local%3Aactor';
  h.storage.set(key, { broken: { version: 1, status: 'pending' } });
  await expect(confirmWebWrite(c, request())).rejects.toThrow('ledger.storageInvalid');
  expect(h.storage.get(key)).toEqual({ broken: { version: 1, status: 'pending' } });
  expect(h.lookup).not.toHaveBeenCalled();
});
it('does not confirm a new operation while offline or replace a saved intent', async () => {
  const { onlineManager } = await import('@tanstack/react-query');
  const online = vi.spyOn(onlineManager, 'isOnline').mockReturnValue(false);
  try {
    await expect(confirmWebWrite(client(), request())).rejects.toThrow('ledger.onlineOnly');
    expect(h.save).not.toHaveBeenCalled();
    expect(h.write).not.toHaveBeenCalled();
  } finally {
    online.mockRestore();
  }
});
it.each(['failed', 'done'] as const)(
  'heals a C reservation left after durable %s when the tab closed before releasing it',
  async (status) => {
    const c = client(),
      oldId = crypto.randomUUID();
    const { claimWebTripWrite } = await import('@/lib/webWriteCoordination');
    await claimWebTripWrite(c, tripId, oldId);
    h.storage.set('travel-budget-expense-outbox:local%3Aactor', {
      [oldId]: { status, vars: { input: { client_request_id: oldId } } },
    });
    await confirmWebWrite(client(), request());
    expect(h.write).toHaveBeenCalledOnce();
  }
);
it('heals an E reservation left after a durable terminal without expiring a pending operation', async () => {
  const c = client(),
    r = request();
  h.write.mockRejectedValueOnce(new TypeError('offline'));
  await expect(confirmWebWrite(c, r)).rejects.toThrow();
  const entries = await readConfirmedWebWrites(c);
  entries[r.body.client_request_id].status = 'done';
  h.storage.set('travel-budget-confirmed-v2:local%3Aactor', entries);
  await confirmWebWrite(client(), request());
  expect(h.write).toHaveBeenCalledTimes(2);
});

it.each([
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
])(
  'retires an explicit %s write refusal across reload and releases the trip reservation',
  async (code) => {
    const c = client(),
      r = request();
    h.write.mockResolvedValueOnce({ success: false, error: 'localized refusal', code });
    await expect(confirmWebWrite(c, r)).rejects.toThrow('localized refusal');
    const reloaded = client();
    const entry = (await readConfirmedWebWrites(reloaded))[r.body.client_request_id];
    expect(entry.status).toBe('rejected');
    await expect(resumeConfirmedWebWrite(reloaded, entry)).rejects.toThrow('localized refusal');
    await confirmWebWrite(reloaded, request());
    expect(h.write).toHaveBeenCalledTimes(2);
  }
);
it('permits correcting an invalid invitation with a fresh confirmed UUID', async () => {
  const c = client();
  const join = (invite_code: string): ConfirmedWebWrite => ({
    operation: 'trip.join',
    body: { client_request_id: crypto.randomUUID(), invite_code },
  });
  h.write.mockResolvedValueOnce({
    success: false,
    error: 'INVITATION_INVALID',
    code: 'INVITATION_INVALID',
  });
  await expect(confirmWebWrite(c, join('badcode1'))).rejects.toThrow('INVITATION_INVALID');
  await confirmWebWrite(client(), join('goodcode'));
  expect(h.write).toHaveBeenCalledTimes(2);
});
it('never retires an ambiguous write merely because its receipt lookup is denied', async () => {
  const c = client(),
    r = request();
  h.write.mockRejectedValueOnce(new TypeError('lost response'));
  await expect(confirmWebWrite(c, r)).rejects.toThrow();
  h.lookup.mockResolvedValueOnce({ success: false, error: 'FORBIDDEN', code: 'FORBIDDEN' });
  await expect(
    resumeConfirmedWebWrite(c, (await readConfirmedWebWrites(c))[r.body.client_request_id])
  ).rejects.toThrow('FORBIDDEN');
  expect((await readConfirmedWebWrites(c))[r.body.client_request_id].status).toBe('pending');
  expect(h.write).toHaveBeenCalledOnce();
});
it('keeps an explicit refusal pending if saving its terminal fails, then recovers with the same UUID', async () => {
  const c = client(),
    r = request();
  h.write.mockImplementationOnce(async () => {
    h.save.mockRejectedValueOnce(new Error('quota'));
    return { success: false, error: 'VALIDATION_ERROR', code: 'VALIDATION_ERROR' };
  });
  await expect(confirmWebWrite(c, r)).rejects.toThrow('quota');
  const entry = (await readConfirmedWebWrites(c))[r.body.client_request_id];
  expect(entry.status).toBe('pending');
  h.write.mockResolvedValueOnce({
    success: false,
    error: 'VALIDATION_ERROR',
    code: 'VALIDATION_ERROR',
  });
  await expect(resumeConfirmedWebWrite(client(), entry)).rejects.toThrow('VALIDATION_ERROR');
  expect(h.lookup).toHaveBeenLastCalledWith(r.body.client_request_id);
  expect((await readConfirmedWebWrites(client()))[r.body.client_request_id].status).toBe(
    'rejected'
  );
});

describe('BD1 confirmed activity batch journal', () => {
  const batch = (): Extract<ConfirmedWebWrite, { operation: 'activities.delete' }> => ({
    operation: 'activities.delete',
    tripId,
    body: {
      client_request_id: crypto.randomUUID(),
      dayId: 'b'.repeat(24),
      targets: [{ activityId: 'c'.repeat(24), expectedRevision: 1 }],
      expectedContextRevision: 'd'.repeat(64),
    },
  });
  const terminal = (r: ReturnType<typeof batch>) => ({
    status: 'committed',
    operation: 'activities.delete',
    client_request_id: r.body.client_request_id,
    tripId,
    result: {
      dayId: r.body.dayId,
      activityIds: r.body.targets.map((t) => t.activityId),
      count: r.body.targets.length,
    },
  });
  it('saves a frozen batch before any request, refuses a failed save and deduplicates double confirmation', async () => {
    const c = client(),
      r = batch();
    h.save.mockRejectedValueOnce(new Error('quota'));
    await expect(confirmWebWrite(c, r)).rejects.toThrow('quota');
    expect(h.write).not.toHaveBeenCalled();
    expect(h.lookup).not.toHaveBeenCalled();
    h.write.mockImplementation(async (_trip, body) => {
      expect(Object.values(await readConfirmedWebWrites(c))[0].request).toEqual(r);
      return { success: true, data: terminal({ ...r, body }) };
    });
    await confirmWebWrite(c, r);
    await confirmWebWrite(c, r);
    expect(h.write).toHaveBeenCalledOnce();
  });
  it('recovers committed lost-response batches after restart without another write', async () => {
    const r = batch(),
      c = client();
    h.write.mockRejectedValueOnce(new TypeError('response lost'));
    await expect(confirmWebWrite(c, r)).rejects.toThrow('response lost');
    const restarted = client(),
      entry = Object.values(await readConfirmedWebWrites(restarted))[0];
    h.lookup.mockResolvedValueOnce({ success: true, data: terminal(r) });
    expect(await resumeConfirmedWebWrite(restarted, entry)).toEqual(terminal(r));
    expect(h.write).toHaveBeenCalledOnce();
    expect(h.lookup).toHaveBeenLastCalledWith(tripId, r.body.client_request_id);
  });
  it('keeps not_found pending and resends only after explicit original-UUID retry', async () => {
    const r = batch(),
      c = client();
    h.write.mockRejectedValueOnce(new Error('offline'));
    await expect(confirmWebWrite(c, r)).rejects.toThrow('offline');
    const entry = Object.values(await readConfirmedWebWrites(c))[0];
    await expect(resumeConfirmedWebWrite(c, entry)).rejects.toThrow('ledger.retryOriginal');
    expect(h.write).toHaveBeenCalledOnce();
    await expect(confirmWebWrite(c, batch())).rejects.toThrow('ledger.pendingWrite');
    h.write.mockResolvedValueOnce({ success: true, data: terminal(r) });
    await resumeConfirmedWebWrite(c, entry, { retryNotFound: true });
    expect(h.write).toHaveBeenLastCalledWith(tripId, r.body);
  });
  it('retains an unknown operation after lookup denial and isolates login generations', async () => {
    const r = batch(),
      c = client();
    h.write.mockRejectedValueOnce(new Error('lost'));
    await expect(confirmWebWrite(c, r)).rejects.toThrow();
    const entry = Object.values(await readConfirmedWebWrites(c))[0];
    h.lookup.mockResolvedValueOnce({ success: false, error: 'FORBIDDEN', code: 'FORBIDDEN' });
    await expect(resumeConfirmedWebWrite(c, entry)).rejects.toThrow('FORBIDDEN');
    expect(Object.values(await readConfirmedWebWrites(c))[0].status).toBe('pending');
    expect(await readConfirmedWebWrites(client('other:account'))).toEqual({});
    h.lookup.mockImplementationOnce(async () => {
      stopConfirmedWebWrites(c);
      return { success: true, data: { status: 'not_found' } };
    });
    await expect(resumeConfirmedWebWrite(c, entry, { retryNotFound: true })).rejects.toThrow(
      'UNAUTHORIZED'
    );
    expect(h.write).toHaveBeenCalledOnce();
  });
  it('keeps the original account cooldown across restart and blocks queries as well as sends', async () => {
    const r = batch(),
      c = client();
    h.write.mockResolvedValueOnce({ success: false, error: 'BUSY', code: 'BUSY', retryAfter: 120 });
    await expect(confirmWebWrite(c, r)).rejects.toThrow('BUSY');
    const restarted = client(),
      entry = Object.values(await readConfirmedWebWrites(restarted))[0];
    await expect(resumeConfirmedWebWrite(restarted, entry)).rejects.toThrow('ledger.wait');
    expect(h.lookup).not.toHaveBeenCalled();
    expect(h.write).toHaveBeenCalledOnce();
  });
  it('only releases the reservation after rejected/committed results are durable', async () => {
    const c = client(),
      r = batch();
    h.write.mockImplementationOnce(async () => {
      h.save.mockRejectedValueOnce(new Error('finish save failed'));
      return { success: true, data: terminal(r) };
    });
    await expect(confirmWebWrite(c, r)).rejects.toThrow('finish save failed');
    const entry = Object.values(await readConfirmedWebWrites(c))[0];
    expect(entry.status).toBe('pending');
    await expect(confirmWebWrite(c, batch())).rejects.toThrow('ledger.pendingWrite');
    h.lookup.mockResolvedValueOnce({
      success: true,
      data: {
        status: 'rejected',
        operation: 'activities.delete',
        client_request_id: r.body.client_request_id,
        tripId,
        code: 'CONFLICT',
      },
    });
    await expect(resumeConfirmedWebWrite(c, entry)).rejects.toThrow('CONFLICT');
    expect(Object.values(await readConfirmedWebWrites(c))[0].status).toBe('rejected');
    const next = batch();
    h.write.mockResolvedValueOnce({ success: true, data: terminal(next) });
    await confirmWebWrite(c, next);
  });
});

describe('P1-B journal terminal pruning and lazy Zod validation', () => {
  it('skips full Zod body reparsing on terminal entries during read while still validating pending entries', async () => {
    const key = 'travel-budget-confirmed-v2:local%3Aactor';
    const doneId = crypto.randomUUID();
    const pendingId = crypto.randomUUID();
    // Historical done entry with legacy/tightened body fields that would fail strict Zod schema parse:
    h.storage.set(key, {
      [doneId]: {
        version: 2,
        status: 'done',
        savedAt: Date.now(),
        result: { updated: true },
        request: {
          operation: 'budget.set',
          tripId,
          body: { client_request_id: doneId, amount_legacy_precision: 0.001 },
        },
      },
    });
    const loaded = await readConfirmedWebWrites(client());
    expect(loaded[doneId]?.status).toBe('done');

    // A pending entry with an invalid body still fails validation on load:
    h.storage.set(key, {
      ...(h.storage.get(key) as object),
      [pendingId]: {
        version: 2,
        status: 'pending',
        savedAt: Date.now(),
        request: {
          operation: 'budget.set',
          tripId,
          body: { client_request_id: pendingId, total: 0.001 },
        },
      },
    });
    await expect(readConfirmedWebWrites(client())).rejects.toThrow();
  });

  it('prunes unreserved terminal entries beyond retention age and max count while keeping pending and reserved entries', async () => {
    const c = client();
    const key = 'travel-budget-confirmed-v2:local%3Aactor';
    const now = Date.now();
    const expiredId = crypto.randomUUID();
    const reservedExpiredId = crypto.randomUUID();
    const pendingOtherTripId = crypto.randomUUID();
    const { claimWebTripWrite } = await import('@/lib/webWriteCoordination');
    await claimWebTripWrite(c, '0123456789abcdef01234599', reservedExpiredId);

    const seed: Record<string, ConfirmedWebEntry> = {
      [expiredId]: {
        version: 2,
        status: 'done',
        savedAt: now - CONFIRMED_TERMINAL_RETENTION_MS - 1_000,
        request: { ...request(), body: { ...request().body, client_request_id: expiredId } },
      },
      [reservedExpiredId]: {
        version: 2,
        status: 'done',
        savedAt: now - CONFIRMED_TERMINAL_RETENTION_MS - 50_000,
        request: {
          ...request(),
          tripId: '0123456789abcdef01234599',
          body: { ...request().body, client_request_id: reservedExpiredId },
        },
      },
      [pendingOtherTripId]: {
        version: 2,
        status: 'pending',
        savedAt: now - CONFIRMED_TERMINAL_RETENTION_MS - 99_000,
        request: {
          ...request(),
          tripId: '0123456789abcdef01234588',
          body: { ...request().body, client_request_id: pendingOtherTripId },
        },
      },
    };
    for (let i = 0; i < MAX_CONFIRMED_TERMINAL_ENTRIES + 5; i++) {
      const id = crypto.randomUUID();
      seed[id] = {
        version: 2,
        status: i % 2 === 0 ? 'done' : 'rejected',
        savedAt: now - (i + 1) * 1_000,
        request: { ...request(), body: { ...request().body, client_request_id: id } },
      };
    }
    h.storage.set(key, seed);

    // 1) A trip.create write does not run claimWebTripWrite, so reservedExpiredId stays protected:
    await confirmWebWrite(c, {
      operation: 'trip.create',
      body: {
        client_request_id: crypto.randomUUID(),
        base_currency: 'USD',
        name: 'Prune check',
        description: '',
        start_date: null,
        end_date: null,
      },
    });
    const afterCreate = await readConfirmedWebWrites(c);
    expect(afterCreate[expiredId]).toBeUndefined();
    expect(afterCreate[reservedExpiredId]?.status).toBe('done');
    expect(afterCreate[pendingOtherTripId]?.status).toBe('pending');

    // 2) A subsequent trip write heals reservedExpiredId in write-coordination, then prunes it too:
    const fresh = request();
    await confirmWebWrite(c, fresh);
    const after = await readConfirmedWebWrites(c);
    expect(after[reservedExpiredId]).toBeUndefined();
    expect(after[pendingOtherTripId]?.status).toBe('pending');
    expect(after[fresh.body.client_request_id]?.status).toBe('done');
    const terminals = Object.values(after).filter((e) => e.status !== 'pending');
    expect(terminals.length).toBeLessThanOrEqual(MAX_CONFIRMED_TERMINAL_ENTRIES);
  });
});
