// @vitest-environment node
import { randomUUID } from 'node:crypto';
import mongoose, { mongo } from 'mongoose';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createLedgerTrip,
  getLedgerTrip as getTrip,
  getLedgerTripShell as getTripShell,
  getLedgerPersonalBudget as personalBudget,
} from '@/actions/trip.actions';
import {
  getLedgerExpenses as getExpenses,
  createLedgerExpense,
  updateLedgerExpense,
  deleteLedgerExpense,
} from '@/actions/expense.actions';
import { getLedgerMutation, writeWebTripSettings, writeWebPayment } from '@/actions/ledger.actions';
import { getLedgerSettlement as getSettlement } from '@/actions/settlement.actions';
import {
  getLedgerStats as getStats,
  getLedgerTripShareEstimates as tripEstimates,
  getLedgerStatsExpensePage as getStatsExpensePage,
} from '@/actions/stats.actions';
import { getLedgerYearInReview as getYearInReview } from '@/actions/wrapped.actions';
import { GET as publicReview } from '@/app/api/public/wrapped/[code]/[year]/route';
import { GET as publicTrip } from '@/app/api/public/v2/trips/[id]/route';
import { GET as publicShell } from '@/app/api/public/v2/trips/[id]/shell/route';
import { GET as publicSettlement } from '@/app/api/public/v2/trips/[id]/settlement/route';
import { GET as publicStats } from '@/app/api/public/v2/trips/[id]/stats/route';
import { NextRequest } from 'next/server';
import { computeLedgerSplits, type SplitMode } from '@/lib/expenseSplit';
import { getTripDefaultCurrency, resolveTripRates } from '@/lib/tripCurrency';
const h = vi.hoisted(() => ({ session: vi.fn() }));
vi.mock('@/lib/auth', () => ({ getSession: h.session }));
vi.mock('@/lib/mongodb', () => ({ dbConnect: vi.fn() }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/server', async (original) => ({
  ...(await original<typeof import('next/server')>()),
  after: vi.fn(),
}));
vi.mock('@/lib/expenseDeliveryRuntime', () => ({
  prepareExpenseBackgroundWrite: vi.fn(async () => false),
  runExpenseBackgroundDelivery: vi.fn(),
}));
vi.mock('@/lib/notify', () => ({
  notify: vi.fn(),
  deliverJoinNotification: vi.fn(),
  deliverPaymentNotification: vi.fn(),
}));
vi.mock('@/lib/storage', () => ({
  headObject: vi.fn(),
  deleteObjects: vi.fn(),
  presignGet: vi.fn(),
}));
const uri = process.env.MONGODB_MEMBER_TEST_URI;
const optIn = process.env.MONGODB_MEMBER_TEST_ALLOW_WRITES === '1';
if ((uri || optIn) && !(uri && optIn))
  throw new Error('Owned database URI and write opt-in are both required');
describe.skipIf(!uri || !optIn)('B2 Web with an owned replica-set database', () => {
  let db: mongo.Db,
    owned = false;
  const actor = new mongo.ObjectId(),
    peer = new mongo.ObjectId(),
    third = new mongo.ObjectId();
  const trip = new mongo.ObjectId(),
    expense = new mongo.ObjectId(),
    legacyTrip = new mongo.ObjectId();
  const ids = [actor, peer, third].map((id) => id.toString());
  const readExpenses = async () => {
    const r = await getExpenses(trip.toString());
    if (!r.success) throw new Error(r.error);
    return r.data;
  };
  const settings = async () => {
    const r = await getTrip(trip.toString());
    if (!r.success) throw new Error(r.error);
    return r.data;
  };
  beforeAll(async () => {
    vi.stubEnv('MONGODB_URI', uri!);
    vi.stubEnv('JWT_SECRET', 'isolated-b2-web-ledger-secret-at-least-32-characters');
    await mongoose.connect(uri!, {
      dbName: `tb_b2_${randomUUID().replaceAll('-', '')}`,
      autoIndex: false,
      autoCreate: false,
    });
    db = mongoose.connection.db!;
    expect((await db.admin().command({ hello: 1 })).setName).toBeTruthy();
    expect(await db.listCollections().toArray()).toHaveLength(0);
    await db.createCollection('verification_owner');
    owned = true;
  });
  afterAll(async () => {
    try {
      if (owned) await db.dropDatabase();
    } finally {
      await mongoose.disconnect();
      vi.unstubAllEnvs();
    }
  });
  beforeEach(async () => {
    for (const c of await db.listCollections().toArray())
      if (c.name !== 'verification_owner') await db.collection(c.name).deleteMany({});
    h.session.mockResolvedValue({ userId: ids[0] });
    await db.collection('users').insertMany(
      ids.map((id, i) => ({
        _id: new mongo.ObjectId(id),
        username: `user${i}`,
        displayName: `Person ${i}`,
        isVirtual: false,
      }))
    );
    const members = [actor, peer, third].map((user, i) => ({
      user,
      role: i === 0 ? 'admin' : 'member',
      joinedAt: new Date('2026-01-01'),
    }));
    await db.collection('trips').insertMany([
      {
        _id: trip,
        name: 'USD ledger',
        hashCode: 'b2usdxxx',
        baseCurrency: 'USD',
        members,
        createdAt: new Date('2026-01-01'),
      },
      {
        _id: legacyTrip,
        name: 'Legacy TWD',
        hashCode: 'b2twdxxx',
        members,
        createdAt: new Date('2026-01-01'),
      },
    ]);
    await db.collection('expenses').insertMany([
      {
        _id: expense,
        trip,
        baseCurrency: 'USD',
        payer: actor,
        createdBy: actor,
        amount: 20.1,
        originalAmount: 3000,
        currency: 'JPY',
        exchangeRate: 0.0067,
        description: 'USD dinner',
        category: 'food',
        date: new Date('2026-10-08'),
        createdAt: new Date('2026-10-08'),
        splits: [
          { user: actor, shareAmount: 8 },
          { user: peer, shareAmount: 12.1 },
        ],
        attachments: [
          {
            key: `receipts/${trip}/kept.jpg`,
            contentType: 'image/jpeg',
            size: 1,
            uploadedBy: actor,
            uploadedAt: new Date('2026-01-01'),
          },
        ],
        tags: ['keep'],
        itineraryDays: [],
      },
      {
        trip: legacyTrip,
        payer: actor,
        createdBy: actor,
        amount: 100,
        originalAmount: 100,
        currency: 'TWD',
        exchangeRate: 1,
        description: 'TWD dinner',
        category: 'food',
        date: new Date('2026-10-08'),
        createdAt: new Date('2026-10-08'),
        splits: [{ user: actor, shareAmount: 100 }],
        attachments: [],
        tags: [],
        itineraryDays: [],
      },
    ]);
  });
  it('reads USD public detail, shell and settlement without exposing private receipts or revisions', async () => {
    for (const route of [publicTrip, publicShell, publicSettlement]) {
      const res = await route(new NextRequest('http://local.test/api/public/v2/trips/b2usdxxx'), {
        params: Promise.resolve({ id: 'b2usdxxx' }),
      });
      expect(res.status).toBe(200);
      const json = await res.json();
      const data = json.trip ?? json.shell ?? json;
      expect(data.ledger).toEqual({ baseCurrency: 'USD', moneyScale: 2 });
      expect(JSON.stringify(json)).not.toContain('kept.jpg');
      expect(data).not.toHaveProperty('budget_revision');
      expect(data).not.toHaveProperty('currency_revision');
    }
  });
  // The old public URLs were removed in B5e; a trip stored before ledgers still decodes as TWD.
  it('reads a historical trip without a stored base currency as TWD', async () => {
    const res = await publicStats(
      new NextRequest('http://local.test/api/public/v2/trips/b2twdxxx/stats'),
      { params: Promise.resolve({ id: 'b2twdxxx' }) }
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.ledger).toEqual({ baseCurrency: 'TWD', moneyScale: 2 });
    expect(json.totalAmount).toBe(100);
  });
  it('preserves foreign and non-equal accounting on metadata edits, and logs a UUID once', async () => {
    const before = await db.collection('expenses').findOne({ _id: expense });
    const e = (await readExpenses())[0];
    const body = {
      client_request_id: randomUUID(),
      base_currency: 'USD',
      expected_revision: e.revision!,
      description: 'Edited only',
    };
    expect((await updateLedgerExpense(trip.toString(), e.id, body)).success).toBe(true);
    expect((await updateLedgerExpense(trip.toString(), e.id, body)).success).toBe(true);
    const after = await db.collection('expenses').findOne({ _id: expense });
    for (const field of [
      'amount',
      'originalAmount',
      'currency',
      'exchangeRate',
      'splits',
      'attachments',
      'tags',
      'itineraryDays',
    ])
      expect(after![field]).toEqual(before![field]);
    expect(after!.description).toBe('Edited only');
    expect(await db.collection('activitylogs').countDocuments({ type: 'expense_updated' })).toBe(1);
    expect(await getLedgerMutation(body.client_request_id)).toMatchObject({
      success: true,
      data: { status: 'committed', operation: 'expense.update', ledger: { baseCurrency: 'USD' } },
    });
  });
  it('can preserve historical missing payer and split references during a metadata-only edit', async () => {
    await db.collection('expenses').updateOne({ _id: expense }, { $set: { payer: peer } });
    await db.collection('users').deleteOne({ _id: peer });
    const e = (await readExpenses())[0];
    expect(e.payer_id).toBe('');
    const result = await updateLedgerExpense(trip.toString(), e.id, {
      client_request_id: randomUUID(),
      base_currency: 'USD',
      expected_revision: e.revision!,
      description: 'Historical unchanged accounting',
    });
    expect(result.success).toBe(true);
    const saved = await db.collection('expenses').findOne({ _id: expense });
    expect(saved!.payer.toString()).toBe(peer.toString());
    expect(saved!.splits.map((s: { shareAmount: number }) => s.shareAmount)).toEqual([8, 12.1]);
    expect(saved!.description).toBe('Historical unchanged accounting');
  });
  it('persists a stale edit conflict without overwriting a newer foreign amount', async () => {
    const e = (await readExpenses())[0];
    const body = {
      client_request_id: randomUUID(),
      base_currency: 'USD',
      expected_revision: e.revision!,
      description: 'Stale edit',
    };
    await db.collection('expenses').updateOne(
      { _id: expense },
      {
        $set: {
          originalAmount: 4000,
          exchangeRate: 0.01,
          amount: 40,
          splits: [{ user: actor, shareAmount: 40 }],
        },
      }
    );
    expect(await updateLedgerExpense(trip.toString(), e.id, body)).toMatchObject({
      success: false,
      error: 'RESOURCE_CHANGED',
    });
    expect(await getLedgerMutation(body.client_request_id)).toMatchObject({
      success: true,
      data: { status: 'rejected', code: 'RESOURCE_CHANGED' },
    });
    expect((await db.collection('expenses').findOne({ _id: expense }))!.originalAmount).toBe(4000);
  });
  it.each(['equal', 'amount', 'percent', 'shares'] as SplitMode[])(
    'creates cent-balanced %s splits with the v2 UUID once',
    async (mode) => {
      const values =
        mode === 'amount'
          ? ['0.67', '0.67', '0.67']
          : mode === 'percent'
            ? ['50', '25', '25']
            : ['1', '2', '3'];
      const shares = computeLedgerSplits(
        mode,
        ids.map((id, i) => ({ id, selected: true, value: values[i] })),
        2.01,
        1
      );
      const body = {
        client_request_id: randomUUID(),
        base_currency: 'USD',
        payer_id: ids[0],
        original_amount: 2.01,
        currency: 'USD',
        exchange_rate: 1,
        description: mode,
        category: 'food',
        date: '2026-10-08',
        splits: ids.map((id) => ({ user_id: id, share_amount: shares.ledger[id] })),
      };
      const first = await createLedgerExpense(trip.toString(), body),
        again = await createLedgerExpense(trip.toString(), body);
      expect(first.success).toBe(true);
      expect(again).toEqual(first);
      expect(await db.collection('expenses').countDocuments({ trip, description: mode })).toBe(1);
      const row = await db.collection('expenses').findOne({ trip, description: mode });
      expect(row!.baseCurrency).toBe('USD');
      expect(row!.amount).toBe(2.01);
      expect(
        row!.splits.reduce(
          (sum: number, s: { shareAmount: number }) => sum + Math.round(s.shareAmount * 100),
          0
        )
      ).toBe(201);
    }
  );
  it('allows an ordinary member to set only their own budget and rejects a stale revision', async () => {
    h.session.mockResolvedValue({ userId: ids[1] });
    const shell = await getTripShell(trip.toString());
    expect(shell.success).toBe(true);
    if (!shell.success) throw new Error(shell.error);
    const body = {
      client_request_id: randomUUID(),
      base_currency: 'USD',
      expected_revision: shell.data.budget_revision!,
      total: 30.01,
      categories: [{ category: 'food', amount: 20.1 }],
    };
    expect((await writeWebTripSettings(trip.toString(), 'budget', body)).success).toBe(true);
    expect((await writeWebTripSettings(trip.toString(), 'budget', body)).success).toBe(true);
    const parent = await db.collection('trips').findOne({ _id: trip });
    expect(parent!.members[0].budget).toBeUndefined();
    expect(parent!.members[1].budget).toMatchObject({ total: 30.01, baseCurrency: 'USD' });
    expect(
      await writeWebTripSettings(trip.toString(), 'budget', {
        ...body,
        client_request_id: randomUUID(),
        total: 50,
      })
    ).toMatchObject({ success: false, error: 'RESOURCE_CHANGED' });
  });
  it('shares one UUID namespace between Web settings and payments', async () => {
    const dto = await settings();
    const uuid = randomUUID();
    expect(
      (
        await writeWebTripSettings(trip.toString(), 'currency', {
          client_request_id: uuid,
          expected_revision: dto.currency_revision!,
          base_currency: 'USD',
          default_currency: 'JPY',
          currencies: [
            { code: 'USD', rate: 99 },
            { code: 'JPY', rate: 0.0067 },
          ],
        })
      ).success
    ).toBe(true);
    const parent = await db.collection('trips').findOne({ _id: trip });
    expect(parent!.currencySettings.currencies[0].rate).toBeNull();
    const s = await getSettlement(trip.toString());
    if (!s.success) throw new Error(s.error);
    expect(
      (
        await writeWebPayment(trip.toString(), 'payment.create', {
          client_request_id: uuid,
          expected_revision: s.data.settlementRevision!,
          base_currency: 'USD',
          from_id: ids[1],
          to_id: ids[0],
          amount: 1,
          note: '',
        })
      ).success
    ).toBe(false);
    expect(await db.collection('payments').countDocuments({ trip })).toBe(0);
  });
  it('records and revokes a USD repayment once, with revisions from the displayed snapshot', async () => {
    const s = await getSettlement(trip.toString());
    if (!s.success) throw new Error(s.error);
    const body = {
      client_request_id: randomUUID(),
      base_currency: 'USD',
      expected_revision: s.data.settlementRevision!,
      from_id: ids[1],
      to_id: ids[0],
      amount: 1.01,
      note: '',
    };
    expect((await writeWebPayment(trip.toString(), 'payment.create', body)).success).toBe(true);
    expect((await writeWebPayment(trip.toString(), 'payment.create', body)).success).toBe(true);
    expect(await db.collection('payments').countDocuments({ trip })).toBe(1);
    const updated = await getSettlement(trip.toString());
    if (!updated.success) throw new Error(updated.error);
    expect(updated.data.payments[0].ledger?.baseCurrency).toBe('USD');
    const paymentId = updated.data.payments[0].id;
    const deletion = {
      client_request_id: randomUUID(),
      base_currency: 'USD',
      expected_revision: updated.data.paymentRevisions![paymentId],
    };
    expect(
      (await writeWebPayment(trip.toString(), 'payment.delete', deletion, paymentId)).success
    ).toBe(true);
    expect(
      (await writeWebPayment(trip.toString(), 'payment.delete', deletion, paymentId)).success
    ).toBe(true);
    expect(await db.collection('payments').countDocuments({ trip })).toBe(0);
  });
  it('deletes an expense and its comments once, retaining the terminal receipt', async () => {
    const e = (await readExpenses())[0];
    await db.collection('comments').insertOne({ expense, trip, body: 'comment' });
    const body = {
      client_request_id: randomUUID(),
      base_currency: 'USD',
      expected_revision: e.revision!,
    };
    expect((await deleteLedgerExpense(trip.toString(), e.id, body)).success).toBe(true);
    expect((await deleteLedgerExpense(trip.toString(), e.id, body)).success).toBe(true);
    expect(await db.collection('expenses').countDocuments({ _id: expense })).toBe(0);
    expect(await db.collection('comments').countDocuments({ expense })).toBe(0);
    expect(await db.collection('activitylogs').countDocuments({ type: 'expense_deleted' })).toBe(1);
    expect(await getLedgerMutation(body.client_request_id)).toMatchObject({
      success: true,
      data: { status: 'committed', operation: 'expense.delete' },
    });
  });
  const usdRate = { base: 'TWD', quote: 'USD', rate: 1 / 32, date: '2026-10-08' };
  afterEach(() => vi.unstubAllGlobals());

  it('keeps a zero ledger share in counts without fetching a rate or blocking the report', async () => {
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    await db.collection('expenses').updateOne(
      { _id: expense },
      {
        $set: {
          splits: [
            { user: actor, shareAmount: 0 },
            { user: peer, shareAmount: 20.1 },
          ],
        },
      }
    );
    const result = await getStats({ displayCurrency: 'TWD' });
    if (!result.success) throw new Error(result.error);
    expect(result.data).toMatchObject({
      totalAmount: 100,
      totalExpenses: 2,
      report: { status: 'complete', estimated: false, includedCount: 2 },
    });
    const page = await getStatsExpensePage({
      displayCurrency: 'TWD',
      ratesAsOf: result.data.report!.ratesAsOf,
      sort: 'amountAsc',
    });
    if (!page.success) throw new Error(page.error);
    expect(page.data.items[0]).toMatchObject({
      amount: 0,
      conversion: { displayAmount: 0, quoteDate: null, rate: null },
    });
    expect(await getYearInReview(2026, 'TWD')).toMatchObject({
      data: { report: { status: 'complete', estimated: false }, review: { totalSpend: 100 } },
    });
    expect(await tripEstimates([trip.toString()])).toMatchObject({ data: { items: [] } });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each(['summary', 'cards', 'review'])(
    'discards a pending %s when access changes during the rate lookup',
    async (kind) => {
      const fetcher = vi.fn(async () => {
        await db
          .collection('trips')
          .updateOne({ _id: trip }, { $set: { members: [{ user: peer, role: 'admin' }] } });
        return Response.json([usdRate]);
      });
      vi.stubGlobal('fetch', fetcher);
      const result = await (kind === 'summary'
        ? getStats({ displayCurrency: 'TWD' })
        : kind === 'cards'
          ? tripEstimates([trip.toString()])
          : getYearInReview(2026, 'TWD'));
      expect(fetcher).toHaveBeenCalledTimes(1);
      expect(result).toMatchObject({ success: false, code: 'RESOURCE_CHANGED' });
      expect(result).not.toHaveProperty('data');
      expect(await getStats({ displayCurrency: 'TWD' })).toMatchObject({
        success: true,
        data: { totalAmount: 100, tripCount: 1 },
      });
    }
  );

  it('excludes trips being deleted from reports and original expense details', async () => {
    await db
      .collection('trips')
      .updateOne({ _id: trip }, { $set: { expenseDeliveryDeleting: true } });
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    expect(await getStats({ displayCurrency: 'TWD' })).toMatchObject({
      success: true,
      data: { totalAmount: 100, tripCount: 1 },
    });
    expect(
      await getStatsExpensePage({ displayCurrency: 'TWD', ratesAsOf: Date.now() })
    ).toMatchObject({ success: true, data: { items: [{ description: 'TWD dinner' }] } });
    expect(await tripEstimates([trip.toString()])).toMatchObject({
      success: true,
      data: { items: [] },
    });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('batches own card estimates, rechecks membership and omits a trip with any missing rate', async () => {
    const fetcher = vi.fn(async () => Response.json([usdRate]));
    vi.stubGlobal('fetch', fetcher);
    const keys = [trip.toString(), legacyTrip.toString(), new mongo.ObjectId().toString()];
    const row = {
      tripId: trip.toString(),
      ledger: { baseCurrency: 'USD', moneyScale: 2 },
      mySpent: 8,
      displayAmount: 256,
    };
    expect(await tripEstimates(keys)).toEqual({
      success: true,
      data: { displayCurrency: 'TWD', items: [row] },
    });
    expect(await tripEstimates(Array(51).fill(keys[0]))).toMatchObject({
      code: 'VALIDATION_ERROR',
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
    const otherDay = new Date('2026-10-22');
    await db.collection('expenses').insertOne({
      trip,
      baseCurrency: 'USD',
      amount: 12,
      splits: [{ user: actor, shareAmount: 12 }],
      date: otherDay,
      payer: peer,
      category: 'food',
      createdAt: otherDay,
    });
    expect(await tripEstimates(keys)).toMatchObject({ data: { items: [] } });
    h.session.mockResolvedValue({ userId: ids[1] });
    expect(await tripEstimates(keys)).toMatchObject({
      data: { items: [{ ...row, mySpent: 12.1, displayAmount: 387.2 }] },
    });
    await db
      .collection<{ _id: mongo.ObjectId; members: { user: mongo.ObjectId }[] }>('trips')
      .updateOne({ _id: trip }, { $pull: { members: { user: peer } } });
    expect(await tripEstimates(keys)).toMatchObject({ data: { items: [] } });
  });

  it('reuses rounded personal shares in annual reviews by expense year and keeps public output geographic', async () => {
    const fetcher = vi.fn(async () => Response.json([usdRate]));
    vi.stubGlobal('fetch', fetcher);
    await db.collection('trips').updateOne(
      { _id: trip },
      {
        $set: { startDate: new Date('2025-12-25'), endDate: new Date('2025-12-31') },
      }
    );
    await db.collection('users').updateOne(
      { _id: actor },
      {
        $set: { mapShareCode: 'review88', preferredCurrency: 'USD' },
      }
    );
    expect(await getYearInReview(2025, 'USD')).toMatchObject({
      success: true,
      data: { review: { tripCount: 1, expenseCount: 0, totalSpend: 0 } },
    });
    expect(fetcher).not.toHaveBeenCalled();
    const response = await publicReview(new Request('https://example.test/'), {
      params: Promise.resolve({ code: 'review88', year: '2025' }),
    });
    expect(await response.json()).toEqual({
      year: 2025,
      tripCount: 1,
      countryCount: 0,
      cityCount: 0,
      availableYears: [2025],
    });
    expect(fetcher).not.toHaveBeenCalled();
    const result = await getYearInReview(null, 'TWD');
    if (!result.success) throw new Error(result.error);
    expect(result.data).toMatchObject({
      availableYears: [2026, 2025],
      report: { status: 'complete', estimated: true, displayCurrency: 'TWD' },
      review: {
        year: 2026,
        totalSpend: 356,
        expenseCount: 2,
        busiestMonth: 9,
        topCategory: { category: 'food', total: 356 },
      },
    });
    expect(result.data.review.monthlySpend[9]).toBe(356);
    expect(result.data.monetaryGroups).toBeUndefined();
    const usd = await getYearInReview(2026, 'USD');
    if (!usd.success) throw new Error(usd.error);
    expect(usd.data.review.totalSpend).toBe(11.13);
    expect(await getStats({ displayCurrency: 'USD' })).toMatchObject({
      data: { totalAmount: usd.data.review.totalSpend },
    });
    h.session.mockResolvedValue({ userId: ids[1] });
    expect(await getYearInReview(2026, 'USD')).toMatchObject({
      data: { review: { totalSpend: 12.1, expenseCount: 1 } },
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('omits annual rankings when an exchange rate is missing and validates the requested year and unit', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json([]))
    );
    expect(await getYearInReview(2026, 'TWD')).toMatchObject({
      success: true,
      data: {
        review: {
          expenseCount: 2,
          totalSpend: 100,
          topCategory: null,
          categoryBreakdown: [],
          busiestMonth: null,
        },
        report: { status: 'partial', includedCount: 1, totalCount: 2 },
      },
    });
    expect(await getYearInReview(2026, 'JPY')).toMatchObject({
      data: { report: { status: 'unavailable', totalCount: 2 } },
    });
    expect(await getYearInReview(2026.5, 'JPY')).toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(await getYearInReview(2026, 'BAD!')).toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('prices historical personal spending separately from the recent quote on the signed ledger balance', async () => {
    const today = new Date().toISOString().slice(0, 10);
    await db.collection('trips').updateOne(
      { _id: trip },
      {
        $set: {
          'members.0.budget': { total: 9, baseCurrency: 'USD' },
          'members.1.budget': { total: 9999, baseCurrency: 'USD' },
          startDate: new Date(usdRate.date),
          endDate: new Date(today),
        },
      }
    );
    await db.collection('expenses').insertMany([
      {
        trip,
        baseCurrency: 'USD',
        amount: 4,
        date: new Date(today),
        category: 'food',
        splits: [
          { user: actor, shareAmount: 2 },
          { user: peer, shareAmount: 2 },
        ],
      },
      {
        trip,
        baseCurrency: 'USD',
        amount: 20,
        date: new Date(today),
        category: 'food',
        splits: [{ user: peer, shareAmount: 20 }],
      },
    ]);
    const fetcher = vi.fn(async () =>
      Response.json([usdRate, { ...usdRate, date: today, rate: 1 / 34 }])
    );
    vi.stubGlobal('fetch', fetcher);
    const response = await personalBudget(trip.toString(), 0);
    expect(response).toMatchObject({
      success: true,
      data: {
        day: today,
        total: 9,
        spent: 10,
        todaySpent: 2,
        startDate: usdRate.date,
        endDate: today,
        display: {
          currency: 'TWD',
          spent: 8 * 32 + 2 * 34,
          reference: { date: today, total: 9 * 34, remaining: -34 },
        },
      },
    });
    expect(JSON.stringify(response)).not.toContain('9999');
    expect(await personalBudget(trip.toString(), 900)).toMatchObject({ code: 'VALIDATION_ERROR' });
    h.session.mockResolvedValueOnce({ userId: new mongo.ObjectId().toString() });
    expect(await personalBudget(trip.toString(), 0)).toMatchObject({ code: 'NOT_FOUND' });
    expect(await personalBudget(legacyTrip.toString(), 0)).toMatchObject({
      success: true,
      data: { display: null, spent: 100, total: null },
    });
  });
  it('matches imported string IDs without mixing members across budget, estimate, report and item pages', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json([usdRate]))
    );
    await db.collection('expenses').updateOne(
      { _id: expense },
      {
        $set: { 'splits.0.user': actor.toString(), 'splits.1.user': peer.toString() },
      }
    );
    expect(await getTripShell(trip.toString())).toMatchObject({ data: { total_spent: 8 } });
    expect(await personalBudget(trip.toString(), 0)).toMatchObject({
      data: { spent: 8, display: { spent: 256 } },
    });
    const stats = await getStats({ displayCurrency: 'TWD' });
    if (!stats.success) throw new Error(stats.error);
    expect(stats.data).toMatchObject({ totalAmount: 356, totalExpenses: 2 });
    const query = {
      displayCurrency: 'TWD',
      ratesAsOf: stats.data.report!.ratesAsOf,
      filters: { itemId: expense.toString() },
    };
    for (const sort of ['dateAsc', 'amountDesc'] as const)
      expect(await getStatsExpensePage({ ...query, sort })).toMatchObject({
        data: {
          items: [{ id: expense.toString(), amount: 8, conversion: { displayAmount: 256 } }],
        },
      });
    expect(await getYearInReview(2026, 'TWD')).toMatchObject({
      data: { review: { totalSpend: 356 } },
    });
    expect(await tripEstimates([trip.toString()])).toMatchObject({
      data: { items: [{ mySpent: 8, displayAmount: 256 }] },
    });
    h.session.mockResolvedValue({ userId: third.toString() });
    expect(await getStatsExpensePage(query)).toMatchObject({ data: { items: [] } });
    expect(await personalBudget(trip.toString(), 0)).toMatchObject({ data: { spent: 0 } });
  });

  it('retains ledger amounts when historical and reference rates are unavailable', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(null, { status: 429 }))
    );
    await db
      .collection('trips')
      .updateOne(
        { _id: trip },
        { $set: { 'members.0.budget': { total: 60, baseCurrency: 'USD' } } }
      );
    expect(await personalBudget(trip.toString(), 0)).toMatchObject({
      success: true,
      data: { total: 60, spent: 8, display: { currency: 'TWD', spent: null, reference: null } },
    });
  });

  it('converts normalized personal shares once, retaining the payment currency, source shares and exact ledger views', async () => {
    const fetcher = vi.fn(async () => Response.json([usdRate]));
    vi.stubGlobal('fetch', fetcher);
    const before = await db.collection('expenses').find().toArray();
    const result = await getStats({ displayCurrency: 'TWD' });
    if (!result.success) throw new Error(result.error);
    expect(result.data).toMatchObject({
      totalAmount: 356,
      totalExpenses: 2,
      averagePerTrip: 178,
      tripCount: 2,
      categoryStats: [{ category: 'food', total: 356, count: 2 }],
      tagStats: [{ tag: 'keep', total: 256 }],
      timeline: { totalAmount: 356, totalCount: 2 },
      report: {
        status: 'complete',
        estimated: true,
        displayCurrency: 'TWD',
        includedCount: 2,
        byCurrency: [
          { currency: 'TWD', amount: 100 },
          { currency: 'USD', amount: 8 },
        ],
      },
    });
    expect(result.data.ledger).toBeUndefined();
    const query = { displayCurrency: 'TWD', ratesAsOf: result.data.report!.ratesAsOf };
    const page = await getStatsExpensePage({ ...query, sort: 'amountDesc' });
    expect(page).toMatchObject({
      success: true,
      data: {
        items: [
          {
            description: 'USD dinner',
            amount: 8,
            ledger: { baseCurrency: 'USD' },
            conversion: { displayAmount: 256, quoteDate: usdRate.date, rate: 32 },
          },
          {
            amount: 100,
            ledger: { baseCurrency: 'TWD' },
            conversion: { displayAmount: 100, quoteDate: null, rate: 1 },
          },
        ],
      },
    });
    expect(await getStatsExpensePage({ ...query, filters: { tag: 'keep' } })).toMatchObject({
      success: true,
      data: { items: [{ amount: 8, conversion: { displayAmount: 256 } }] },
    });
    expect(await getStats({ displayCurrency: 'USD' })).toMatchObject({
      success: true,
      data: { totalAmount: 11.13 },
    });
    expect(await getStats({ displayCurrency: 'TWD', baseCurrency: 'USD' })).toMatchObject({
      success: false,
      code: 'VALIDATION_ERROR',
    });
    expect(await getStats({ displayCurrency: 'XYZ' })).toMatchObject({
      success: false,
      code: 'VALIDATION_ERROR',
    });
    expect(await db.collection('expenses').find().toArray()).toEqual(before);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('shows partial or unavailable reports without discarding unmatched shares or inventing totals', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json([]))
    );
    const result = await getStats({ displayCurrency: 'TWD' });
    if (!result.success) throw new Error(result.error);
    expect(result.data).toMatchObject({
      totalAmount: 100,
      averagePerTrip: null,
      totalExpenses: 2,
      insights: [],
      report: {
        estimated: false,
        status: 'partial',
        includedCount: 1,
        totalCount: 2,
        byCurrency: [
          { currency: 'TWD', pendingCount: 0 },
          { currency: 'USD', pendingCount: 1, pendingAmount: 8 },
        ],
      },
    });
    const query = {
      displayCurrency: 'TWD',
      ratesAsOf: result.data.report!.ratesAsOf,
      filters: { tripId: trip.toString() },
    };
    const initial = await getStatsExpensePage({
      displayCurrency: 'TWD',
      ratesAsOf: query.ratesAsOf,
    });
    if (!initial.success) throw new Error(initial.error);
    expect(result.data.firstExpensePage).toEqual(initial.data);
    expect(await getStatsExpensePage(query)).toMatchObject({
      success: true,
      data: {
        items: [
          {
            amount: 8,
            ledger: { baseCurrency: 'USD' },
            conversion: {
              displayAmount: null,
              rate: null,
              quoteDate: null,
              unavailableReason: 'missing',
            },
          },
        ],
      },
    });
    expect(await getStatsExpensePage({ ...query, sort: 'amountDesc' })).toMatchObject({
      success: false,
      code: 'VALIDATION_ERROR',
    });
    expect(await getStats({ displayCurrency: 'JPY' })).toMatchObject({
      success: true,
      data: {
        totalAmount: null,
        totalExpenses: 2,
        report: { status: 'unavailable', includedCount: 0 },
      },
    });
    const membership = db.collection<{ members: { user: mongo.ObjectId }[] }>('trips');
    await membership.updateOne({ _id: legacyTrip }, { $pull: { members: { user: actor } } });
    expect(await getStats({ displayCurrency: 'TWD' })).toMatchObject({
      success: true,
      data: { totalAmount: null, tripCount: 1, totalExpenses: 1 },
    });
    await membership.updateOne({ _id: trip }, { $pull: { members: { user: actor } } });
    expect(await getStatsExpensePage(query)).toMatchObject({ success: true, data: { items: [] } });
    expect(await getStats({ displayCurrency: 'TWD' })).toMatchObject({
      success: true,
      data: { totalAmount: 0, totalExpenses: 0 },
    });
  });

  it('keeps future foreign expenses visible without requesting a price before their date', async () => {
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    await db
      .collection('expenses')
      .updateOne({ _id: expense }, { $set: { date: new Date('2999-12-31') } });
    const query = { displayCurrency: 'TWD', startDate: '2999-12-31' };
    const result = await getStats(query);
    if (!result.success) throw new Error(result.error);
    expect(result.data).toMatchObject({ totalExpenses: 1, totalAmount: null });
    expect(
      await getStatsExpensePage({ ...query, ratesAsOf: result.data.report!.ratesAsOf })
    ).toMatchObject({
      data: {
        items: [{ amount: 8, conversion: { displayAmount: null, unavailableReason: 'future' } }],
      },
    });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('prices 10,000 mixed-ledger shares and retains the largest across 20 detail batches', async () => {
    const fetcher = vi.fn(async () => Response.json([usdRate]));
    vi.stubGlobal('fetch', fetcher);
    const rows = Array.from({ length: 9998 }, (_, i) => {
      const amount = i === 9997 ? 20 : 1;
      return {
        trip,
        baseCurrency: 'USD',
        payer: peer,
        amount,
        splits: [{ user: actor, shareAmount: amount }],
        date: new Date(usdRate.date),
        category: 'food',
        description: 'Row ' + i,
      };
    });
    await db.collection('expenses').insertMany(rows);
    const summary = await getStats({ displayCurrency: 'TWD' });
    if (!summary.success) throw new Error(summary.error);
    expect(summary.data).toMatchObject({ totalExpenses: 10000, totalAmount: 356 + 10017 * 32 });
    const query = {
      displayCurrency: 'TWD',
      ratesAsOf: summary.data.report!.ratesAsOf,
      sort: 'amountDesc' as const,
    };
    const page = await getStatsExpensePage(query);
    if (!page.success) throw new Error(page.error);
    expect(page.data.items).toHaveLength(20);
    expect(page.data.items.slice(0, 3).map((item) => item.conversion?.displayAmount)).toEqual([
      640, 256, 100,
    ]);
    expect(page.data.items[0].description).toBe('Row 9997');
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it('sorts the whole mixed result before paging and binds continuation to the same account, filters, currency and quote cutoff', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json([usdRate]))
    );
    await db.collection('expenses').insertMany(
      Array.from({ length: 43 }, (_, i) => {
        const foreign = i % 2 === 0;
        const amount = foreign ? 1 : 32;
        return {
          trip: foreign ? trip : legacyTrip,
          baseCurrency: foreign ? 'USD' : 'TWD',
          payer: peer,
          splits: [{ user: actor, shareAmount: amount }],
          amount,
          category: 'food',
          description: 'Test ' + i,
          date: new Date(usdRate.date),
        };
      })
    );
    const result = await getStats({ displayCurrency: 'TWD' });
    if (!result.success) throw new Error(result.error);
    const query = { displayCurrency: 'TWD', ratesAsOf: result.data.report!.ratesAsOf };
    for (const sort of ['amountDesc', 'amountAsc', 'dateDesc', 'dateAsc'] as const) {
      const ids: string[] = [];
      const amounts: number[] = [];
      let cursor: string | undefined;
      do {
        const page = await getStatsExpensePage({ ...query, sort, cursor });
        if (!page.success) throw new Error(page.error);
        const { items, nextCursor } = page.data;
        if (sort === 'dateDesc' && !cursor) expect(result.data.firstExpensePage).toEqual(page.data);
        expect(items.length).toBe(ids.length === 40 ? 5 : 20);
        ids.push(...items.map((item) => item.id));
        amounts.push(...items.map((item) => item.conversion!.displayAmount!));
        cursor = nextCursor ?? undefined;
        if (ids.length === 20) {
          for (const changed of [
            { displayCurrency: 'JPY' },
            { ratesAsOf: 1 },
            { offsetMinutes: 480 },
            { filters: { category: 'food' } },
          ]) {
            expect(await getStatsExpensePage({ ...query, sort, cursor, ...changed })).toMatchObject(
              { success: false, code: 'VALIDATION_ERROR' }
            );
          }
          h.session.mockResolvedValueOnce({ userId: peer.toString() });
          expect(await getStatsExpensePage({ ...query, sort, cursor })).toMatchObject({
            success: false,
            code: 'VALIDATION_ERROR',
          });
        }
      } while (cursor);
      expect(new Set(ids).size).toBe(45);
      const descending = [256, 100, ...new Array(43).fill(32)];
      if (sort === 'amountDesc') expect(amounts).toEqual(descending);
      if (sort === 'amountAsc') expect(amounts).toEqual(descending.reverse());
      expect(amounts.reduce((sum, n) => sum + n, 0)).toBe(result.data.totalAmount);
    }
  });

  it('filters personal stats, amount sorting and year summaries by ledger without mixed totals', async () => {
    const usd = await getStats({ baseCurrency: 'USD' }),
      twd = await getStats({ baseCurrency: 'TWD' });
    expect(usd).toMatchObject({
      success: true,
      data: { totalAmount: 8, ledger: { baseCurrency: 'USD' }, currencies: ['TWD', 'USD'] },
    });
    expect(twd).toMatchObject({
      success: true,
      data: { totalAmount: 100, ledger: { baseCurrency: 'TWD' } },
    });
    const exact = await getStatsExpensePage({ baseCurrency: 'USD' });
    if (!usd.success || !exact.success) throw new Error('expected a USD ledger');
    expect(usd.data.firstExpensePage).toEqual(exact.data);
    const filtered = await getStats({ baseCurrency: 'USD', timelineFilters: { tag: 'keep' } });
    if (!filtered.success) throw new Error(filtered.error);
    expect(filtered.data).not.toHaveProperty('firstExpensePage');
    const page = await getStatsExpensePage({ baseCurrency: 'USD', sort: 'amountDesc' });
    expect(page.success).toBe(true);
    if (!page.success) throw new Error(page.error);
    expect(page.data.items).toHaveLength(1);
    expect(page.data.items[0]).toMatchObject({
      amount: 8,
      tripId: trip.toString(),
      ledger: { baseCurrency: 'USD' },
    });
    const year = await getYearInReview(2026);
    expect(year.success).toBe(true);
    if (!year.success) throw new Error(year.error);
    expect(year.data.monetaryGroups).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          ledger: { baseCurrency: 'USD', moneyScale: 2 },
          review: expect.objectContaining({ totalSpend: 8 }),
        }),
        expect.objectContaining({
          ledger: { baseCurrency: 'TWD', moneyScale: 2 },
          review: expect.objectContaining({ totalSpend: 100 }),
        }),
      ])
    );
  });
  it('does not read or replay receipts for a removed member', async () => {
    const s = await getSettlement(trip.toString());
    if (!s.success) throw new Error(s.error);
    const uuid = randomUUID();
    await writeWebPayment(trip.toString(), 'payment.create', {
      client_request_id: uuid,
      base_currency: 'USD',
      expected_revision: s.data.settlementRevision!,
      from_id: ids[1],
      to_id: ids[0],
      amount: 1,
      note: '',
    });
    await db.collection('trips').updateOne({ _id: trip }, {
      $pull: { members: { user: actor } },
    } as unknown as mongo.UpdateFilter<mongo.Document>);
    expect(await getLedgerMutation(uuid)).toMatchObject({ success: false, code: 'NOT_FOUND' });
  });
  it.each(['TWD', 'USD', 'JPY'])(
    'BC1c creates and recovers one %s ledger, then defaults the first expense to its base at rate 1',
    async (currency) => {
      const body = {
        client_request_id: randomUUID(),
        base_currency: currency,
        name: 'Created ledger',
        description: '',
        start_date: null,
        end_date: null,
      };
      const created = await createLedgerTrip(body, null);
      expect(created.success).toBe(true);
      if (!created.success) throw new Error(created.error);
      const id = created.data.id;
      const nativeId = new mongo.ObjectId(id);
      expect(await createLedgerTrip(body, null)).toEqual(created);
      const receipt = await getLedgerMutation(body.client_request_id);
      expect(receipt.success).toBe(true);
      if (!receipt.success) throw new Error(receipt.error);
      expect(receipt.data).toMatchObject({
        status: 'committed',
        operation: 'trip.create',
        result: { tripId: id },
        ledger: { baseCurrency: currency, moneyScale: 2 },
      });
      expect(await db.collection('trips').countDocuments({ _id: nativeId })).toBe(1);
      expect(
        await db
          .collection<{ _id: string }>('mutationrequests')
          .countDocuments({ _id: `${ids[0]}:${body.client_request_id}` })
      ).toBe(1);
      const tripRead = await getTrip(id);
      expect(tripRead.success).toBe(true);
      if (!tripRead.success) throw new Error(tripRead.error);
      expect(tripRead.data.ledger?.baseCurrency).toBe(currency);
      expect(getTripDefaultCurrency(tripRead.data.currency_settings, currency)).toBe(currency);
      expect(resolveTripRates(tripRead.data.currency_settings, {}, currency)[currency]).toBe(1);
      const expenseBody = {
        client_request_id: randomUUID(),
        base_currency: currency,
        payer_id: ids[0],
        original_amount: 0.01,
        currency,
        exchange_rate: 1,
        description: 'First cent',
        category: 'food' as const,
        date: '2026-10-12',
        splits: [{ user_id: ids[0], share_amount: 0.01 }],
      };
      const first = await createLedgerExpense(id, expenseBody);
      expect(first.success).toBe(true);
      expect(await createLedgerExpense(id, expenseBody)).toEqual(first);
      expect(await db.collection('expenses').countDocuments({ trip: nativeId })).toBe(1);
      const row = await db.collection('expenses').findOne({ trip: nativeId });
      expect(row).toMatchObject({
        baseCurrency: currency,
        currency,
        amount: 0.01,
        originalAmount: 0.01,
        exchangeRate: 1,
      });
      expect(row!.splits[0].shareAmount).toBe(0.01);
    }
  );
});
