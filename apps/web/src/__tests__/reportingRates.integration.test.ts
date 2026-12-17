// @vitest-environment node
import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { up, down } from '../../migrations/20261217152000-reporting-rates.js';
import { readReportRates } from '@/lib/reportingRates';

vi.mock('@/lib/mongodb', () => ({ dbConnect: vi.fn() }));
const uri = process.env.MONGODB_MEMBER_TEST_URI;
const optIn = process.env.MONGODB_MEMBER_TEST_ALLOW_WRITES === '1';
if ((uri || optIn) && !(uri && optIn))
  throw new Error('Owned database URI and write opt-in are both required');

const expense = { currency: 'JPY', date: '2024-02-29' };
const usd = { base: 'TWD', quote: 'USD', rate: 1 / 32, date: expense.date };
const jpy = { base: 'TWD', quote: 'JPY', rate: 5, date: expense.date };

it('does not fetch for matching units or future foreign expenses', async () => {
  const fetcher = vi.fn();
  vi.stubGlobal('fetch', fetcher);
  try {
    const future = { currency: 'USD', date: '2999-12-31' };
    const rates = await readReportRates([expense, future], 'JPY');
    expect(rates.quote(expense)).toEqual({ rate: 1, quoteDate: null });
    expect(rates.quote(future)).toBeNull();
    expect(fetcher).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});

describe.skipIf(!uri || !optIn)('daily report rates on a dedicated database', () => {
  let owned = false;
  const db = () => mongoose.connection.db!;
  beforeAll(async () => {
    await mongoose.connect(uri!, {
      dbName: `tb_rates_${randomUUID().replaceAll('-', '')}`,
      autoIndex: false,
      autoCreate: false,
    });
    expect(await db().listCollections().toArray()).toHaveLength(0);
    owned = true;
    await up(db());
    await up(db());
  });
  afterEach(() => vi.unstubAllGlobals());
  afterAll(async () => {
    try {
      if (owned) await db().dropDatabase();
    } finally {
      await mongoose.disconnect();
    }
  });

  it('keeps immutable valid quotes, only crosses a common observed day and freezes each detail cutoff', async () => {
    const initialDate = new Date('2024-02-22');
    const rows = [
      usd,
      { ...jpy, date: '2024-02-28' },
      { ...jpy, date: '2024-02-22' },
      { ...usd, date: '2024-02-22' },
      { ...jpy, date: '2024-02-21' },
      { ...jpy, date: '2024-02-30' },
      { ...jpy, date: '2024-03-01' },
      { ...jpy, rate: 0 },
      { ...jpy, base: 'USD' },
      { ...jpy, quote: 'BTC' },
      { ...jpy, rate: -1 },
    ];
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json(rows));
    vi.stubGlobal('fetch', fetcher);
    const rates = await readReportRates(Array(200).fill(expense), 'USD');
    expect(fetcher).toHaveBeenCalledTimes(1);
    const url = new URL(fetcher.mock.calls[0][0]);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      base: 'TWD',
      from: '2024-02-22',
      to: expense.date,
      quotes: 'JPY,USD',
    });
    expect(rates.quote(expense)).toEqual({
      rate: 0.2 / 32,
      quoteDate: initialDate.toISOString().slice(0, 10),
    });
    expect(await db().collection('fxDailyRates').countDocuments()).toBe(4);
    fetcher.mockResolvedValueOnce(Response.json([jpy, { ...usd, rate: 1 / 42 }]));
    const refreshed = await readReportRates([expense], 'USD');
    expect(refreshed.quote(expense)).toEqual({ rate: 0.2 / 32, quoteDate: expense.date });
    const cached = await readReportRates([expense], 'USD');
    expect(cached.quote(expense)).toEqual(refreshed.quote(expense));
    const past = await readReportRates([expense], 'USD', Date.parse('2024-03-01'));
    expect(past.quote(expense)).toBeNull();
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(await db().collection('fxDailyRates').countDocuments()).toBe(5);
  });

  it('never prices an unavailable currency as 0 or 1 and does not extend beyond seven calendar days', async () => {
    const next = { ...expense, date: '2024-03-08' };
    const fetcher = vi
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(Response.json({}, { status: 503 }));
    vi.stubGlobal('fetch', fetcher);
    expect((await readReportRates([next], 'TWD')).quote(next)).toBeNull();
    expect((await readReportRates([next], 'TWD')).quote(next)).toBeNull();
  });

  it('uses the device day at a fixed instant in both directions and never refetches a detail cutoff', async () => {
    const need = { currency: 'EUR', date: '2024-05-01' };
    const cutoff = Date.parse('2024-04-30T16:00:00Z');
    await db()
      .collection('fxDailyRates')
      .insertOne({
        source: 'frankfurter-v2-blend',
        currency: 'EUR',
        quoteDate: '2024-04-30',
        twdPerUnit: 34,
        storedAt: new Date(cutoff - 1000),
      });
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    expect((await readReportRates([need], 'TWD', cutoff - 1, 480)).quote(need)).toBeNull();
    expect((await readReportRates([need], 'TWD', cutoff, 480)).quote(need)).toEqual({
      rate: 34,
      quoteDate: '2024-04-30',
    });
    expect(
      (await readReportRates([need], 'TWD', Date.parse('2024-05-01T04:00:00Z'), -420)).quote(need)
    ).toBeNull();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('retries a temporary failure just once within the request budget, never a 429', async () => {
    const need = { currency: 'CAD', date: '2024-07-01' };
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(
        Response.json([{ base: 'TWD', quote: 'CAD', rate: 0.04, date: need.date }])
      )
      .mockResolvedValueOnce(new Response(null, { status: 429 }));
    vi.stubGlobal('fetch', fetcher);
    expect((await readReportRates([need], 'TWD')).quote(need)).toEqual({
      rate: 25,
      quoteDate: need.date,
    });
    expect(fetcher).toHaveBeenCalledTimes(2);
    const noQuote = { ...need, currency: 'AUD' };
    expect((await readReportRates([noQuote], 'TWD')).quote(noQuote)).toBeNull();
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it('concurrent requests share one stored quote and rollback leaves historical values intact', async () => {
    const need = { ...expense, date: '2024-10-07' };
    let value = 3;
    const fetcher = vi.fn(async () => Response.json([{ ...jpy, date: need.date, rate: value++ }]));
    vi.stubGlobal('fetch', fetcher);
    const results = await Promise.all(
      Array.from({ length: 6 }, () => readReportRates([need], 'TWD'))
    );
    expect(results[0].quote(need)?.rate).toBeGreaterThan(0);
    for (const table of results) expect(table.quote(need)).toEqual(results[0].quote(need));
    await down(db());
    await down(db());
    expect(await db().collection('fxDailyRates').countDocuments({ quoteDate: need.date })).toBe(1);
    await up(db());
  });

  it('prices older missing dates before improving recent holiday quotes in a long history', async () => {
    const history = Array.from({ length: 13 }, (_, i) => ({
      currency: 'EUR',
      date: `${2000 + i}-03-05`,
    }));
    const fetcher = vi.fn(async (input: string) => {
      const date = new URL(input).searchParams.get('to')!.replace('-03-05', '-03-04');
      return Response.json([{ base: 'TWD', quote: 'EUR', rate: 1 / 40, date }]);
    });
    vi.stubGlobal('fetch', fetcher);
    const first = await readReportRates(history, 'TWD');
    expect(fetcher).toHaveBeenCalledTimes(12);
    expect(history.filter((need) => !first.quote(need))).toEqual([history[0]]);
    fetcher.mockClear();
    const next = await readReportRates(history, 'TWD');
    expect(fetcher.mock.calls.length).toBeLessThanOrEqual(12);
    expect(history.every((need) => next.quote(need)?.rate === 40)).toBe(true);
    expect(next.quote(history[0])?.quoteDate).toBe('2000-03-04');
  });
});
