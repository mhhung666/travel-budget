import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ActionResult } from '@/actions';
import {
  clearTripAccessModes,
  fetchWithPublicFallback,
  TripNotFoundError,
} from '@/hooks/queries/fetcher';

afterEach(() => {
  clearTripAccessModes();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('fetchWithPublicFallback', () => {
  it.each([true, false])(
    'distinguishes a missing trip only after the public check (signed in: %s)',
    async (authenticated) => {
      const action = vi
        .fn()
        .mockResolvedValue({ success: false, code: 'NOT_FOUND', error: 'NOT_FOUND' });
      const request = vi
        .fn()
        .mockResolvedValueOnce(new Response(null, { status: 404 }))
        .mockResolvedValueOnce(new Response(null, { status: 503 }))
        .mockRejectedValueOnce(new TypeError('offline'));
      vi.stubGlobal('fetch', request);
      const read = () =>
        fetchWithPublicFallback('abcd1234', action, { path: 'landing' }, null, authenticated);
      await expect(read()).rejects.toBeInstanceOf(TripNotFoundError);
      await expect(read()).rejects.toThrow('503');
      await expect(read()).rejects.toThrow('offline');
      expect(action).toHaveBeenCalledTimes(authenticated ? 1 : 0);
      expect(request).toHaveBeenCalledTimes(3);
    }
  );

  it('uses unique no-store URLs for explicit fresh public reads and never masks failures', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ ledger: { baseCurrency: 'USD', moneyScale: 2 } }),
    });
    vi.stubGlobal('fetch', fetchMock);
    const read = () =>
      fetchWithPublicFallback(
        'abc12345',
        vi.fn(),
        { path: 'landing?date=2026-09-18', fresh: true },
        null,
        false
      );
    expect(await read()).toEqual({ ledger: { baseCurrency: 'USD', moneyScale: 2 } });
    expect(await read()).toEqual({ ledger: { baseCurrency: 'USD', moneyScale: 2 } });
    const [first, second] = fetchMock.mock.calls;
    expect(first[0]).toMatch(
      /^\/api\/public\/v2\/trips\/abc12345\/landing\?date=2026-09-18&_fresh=/
    );
    expect(first[0]).not.toBe(second[0]);
    expect(first[1]).toEqual({ cache: 'no-store' });
    fetchMock.mockRejectedValueOnce(new Error('offline'));
    await expect(read()).rejects.toThrow('offline');
  });
  it('rechecks a cached public decision after joining and after its freshness window', async () => {
    vi.useFakeTimers();
    const action = vi
      .fn()
      .mockResolvedValueOnce({ success: false, code: 'NOT_FOUND' })
      .mockResolvedValue({ success: true, data: 'member' });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => 'public' }));
    const read = () => fetchWithPublicFallback('abc12345', action, { path: 'itinerary' }, '');
    expect(await read()).toBe('public');
    expect(await read()).toBe('public');
    expect(action).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(30_001);
    expect(await read()).toBe('member');
    clearTripAccessModes();
    expect(await read()).toBe('member');
    expect(action).toHaveBeenCalledTimes(3);
  });

  it('releases concurrent waiters on thrown errors and allows access re-resolution', async () => {
    const action = vi
      .fn()
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValue({ success: true, data: 'member' });
    const first = fetchWithPublicFallback('abc12345', action, { path: 'itinerary' }, '');
    const second = fetchWithPublicFallback('abc12345', action, { path: 'itinerary' }, '');
    const results = await Promise.allSettled([first, second]);
    expect(results[0].status).toBe('rejected');
    expect(results[1]).toEqual({ status: 'fulfilled', value: 'member' });
  });

  it('does not restore an invalidated public decision from a late action response', async () => {
    let resolve!: (value: ActionResult<string>) => void;
    const first = fetchWithPublicFallback(
      'abc12345',
      () =>
        new Promise<ActionResult<string>>((r) => {
          resolve = r;
        }),
      { path: 'itinerary' },
      ''
    );
    clearTripAccessModes();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => 'public' }));
    resolve({ success: false, error: 'NOT_FOUND', code: 'NOT_FOUND' });
    await first;
    const member = vi.fn().mockResolvedValue({ success: true, data: 'member' });
    expect(await fetchWithPublicFallback('abc12345', member, { path: 'itinerary' }, '')).toBe(
      'member'
    );
    expect(member).toHaveBeenCalledOnce();
  });
  it('loads the public hash-code endpoint for a logged-in non-member', async () => {
    const serverAction = vi.fn().mockResolvedValue({
      success: false,
      error: 'NOT_FOUND',
      code: 'NOT_FOUND',
    });
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        trip: {
          id: 'trip-id',
          hash_code: 'a7x9k2',
          ledger: { baseCurrency: 'TWD', moneyScale: 2 },
        },
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      fetchWithPublicFallback('a7x9k2', serverAction, { path: '', responseKey: 'trip' }, null)
    ).resolves.toEqual({
      id: 'trip-id',
      hash_code: 'a7x9k2',
      ledger: { baseCurrency: 'TWD', moneyScale: 2 },
    });
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringMatching(/^\/api\/public\/v2\/trips\/a7x9k2\/\?_fresh=/),
      { cache: 'no-store' }
    );
  });

  it('does not hide a real server failure behind the public endpoint', async () => {
    const serverAction = vi.fn().mockResolvedValue({
      success: false,
      error: 'INTERNAL_ERROR',
      code: 'INTERNAL_ERROR',
    });
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      fetchWithPublicFallback('a7x9k2', serverAction, { path: '', responseKey: 'trip' }, null)
    ).rejects.toThrow('INTERNAL_ERROR');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends a known logged-out visitor directly to the public endpoint', async () => {
    const serverAction = vi.fn();
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        trip: { id: 'public-trip', ledger: { baseCurrency: 'TWD', moneyScale: 2 } },
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      fetchWithPublicFallback(
        'a7x9k2',
        serverAction,
        { path: '', responseKey: 'trip' },
        null,
        false
      )
    ).resolves.toEqual({ id: 'public-trip', ledger: { baseCurrency: 'TWD', moneyScale: 2 } });
    expect(serverAction).not.toHaveBeenCalled();
  });

  it('shares a non-member access decision across concurrent resource queries', async () => {
    let release!: () => void;
    const firstAction = vi.fn().mockImplementation(
      () =>
        new Promise((resolve) => {
          release = () => resolve({ success: false, error: 'NOT_FOUND', code: 'NOT_FOUND' });
        })
    );
    const secondAction = vi.fn();
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ rows: [] }) });
    vi.stubGlobal('fetch', fetchMock);

    const first = fetchWithPublicFallback(
      'a7x9k2',
      firstAction,
      { path: 'expenses', responseKey: 'rows' },
      [],
      true
    );
    const second = fetchWithPublicFallback(
      'a7x9k2',
      secondAction,
      { path: 'itinerary', responseKey: 'rows' },
      [],
      true
    );
    release();

    await expect(Promise.all([first, second])).resolves.toEqual([[], []]);
    expect(firstAction).toHaveBeenCalledOnce();
    expect(secondAction).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
