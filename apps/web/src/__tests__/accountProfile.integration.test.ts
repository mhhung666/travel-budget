// @vitest-environment node
import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { accountProfileSchema, userSchema, accountProfileInput } from '@travel-budget/contracts';
import { User } from '@/models';
import { updateProfile, getCurrentUser, saveCurrencyPreference } from '@/actions/auth.actions';
import { GET as readUnit, PATCH as saveUnit } from '@/app/api/v2/me/currency-preference/route';
import { GET as personalBudget } from '@/app/api/v2/trips/[id]/personal-budget/route';
import { GET as readMap } from '@/app/api/v2/me/map/route';
import { GET as spending } from '@/app/api/v2/me/spending/route';
import { GET as spendingPage } from '@/app/api/v2/me/spending/expenses/route';
import { spendingSummarySchema, spendingPageSchema } from '@travel-budget/contracts';
import { GET as estimates } from '@/app/api/v2/me/trip-share-estimates/route';
import { readAccountDetails, updateAccountProfile } from '@/lib/accountProfile';
import { loginMobile, refreshMobile } from '@/lib/mobile/session';
import { GET, PATCH } from '@/app/api/v2/me/profile/route';
import {
  GET as notificationGet,
  PATCH as notificationPatch,
} from '@/app/api/v2/me/notification-preferences/route';
import { getNotificationPrefs, updateNotificationPrefs } from '@/actions/auth.actions';
import { GET as me } from '@/app/api/v2/me/route';
const h = vi.hoisted(() => ({ actor: '' }));
vi.mock('@/lib/env', () => ({
  getEnv: () => ({ JWT_SECRET: 'isolated-profile-secret-at-least-32-characters' }),
}));
vi.mock('@/lib/mongodb', () => ({ dbConnect: async () => mongoose }));
vi.mock('@/lib/auth', () => ({
  getSession: async () => ({ userId: h.actor }),
  createSession: vi.fn(),
  deleteSession: vi.fn(),
}));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), info: vi.fn() } }));
const uri = process.env.MONGODB_MEMBER_TEST_URI;
const allowed = process.env.MONGODB_MEMBER_TEST_ALLOW_WRITES === '1';
if ((uri || allowed) && !(uri && allowed))
  throw new Error('Requires isolated URI and write opt-in');
describe.skipIf(!uri || !allowed)('M1 self profile on an owned database', () => {
  let owned = false;
  let token: Awaited<ReturnType<typeof loginMobile>>;
  beforeAll(async () => {
    await mongoose.connect(uri!, {
      autoCreate: false,
      autoIndex: false,
      dbName: `tb_profile_${randomUUID().replaceAll('-', '')}`,
    });
    expect(await mongoose.connection.db!.listCollections().toArray()).toHaveLength(0);
    await mongoose.connection.db!.createCollection('verification_owner');
    owned = true;
  });
  afterAll(async () => {
    try {
      if (owned) await mongoose.connection.db!.dropDatabase();
    } finally {
      await mongoose.disconnect();
    }
  });
  beforeEach(async () => {
    for (const name of ['users', 'mobilesessions', 'mobileloginattempts'])
      await mongoose.connection.db!.collection(name).deleteMany({});
    const user = await User.create({
      username: 'alice',
      displayName: 'Alice',
      email: 'alice@example.invalid',
      password: await bcrypt.hash('password', 10),
      avatarUrl: 'https://example.invalid/avatar',
      notifyByEmail: false,
    });
    h.actor = user._id.toString();
    token = await loginMobile('alice', 'password');
  });
  const request = (body?: unknown, accessToken = token.accessToken) =>
    new Request('https://example.invalid/api/v2/me/profile', {
      method: body === undefined ? 'GET' : 'PATCH',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  it('limits destination and itinerary pins to current bearer membership, scoped by trip', async () => {
    const db = mongoose.connection.db!;
    const actor = new mongoose.Types.ObjectId(h.actor);
    const url = 'https://example.invalid/api/v2/me/map';
    const get = (query: string) =>
      readMap(new Request(url + query, { headers: request().headers }));
    expect((await readMap(new Request(url + '?date=2026-04-12'))).status).toBe(401);
    for (const query of [
      '',
      '?date=2026-02-30',
      '?date=2026-01-01&date=2026-01-01',
      '?date=2026-01-01&actor=other',
    ]) {
      expect((await get(query)).status).toBe(400);
    }
    const location = {
      lat: 35.2,
      lon: 139.3,
      name: 'Tokyo',
      names: { zh: '東京', other: 'private-label' },
      display_name: 'private-street',
      picker: { id: 'private-picker' },
      place: { id: 'private-place', name: 'private-name' },
      placeBackfill: 'private-marker',
      country_code: 'jp',
    };
    const ids = [0, 1, 2].map(() => new mongoose.Types.ObjectId());
    for (const [i, id] of ids.entries()) {
      const trip = {
        _id: id,
        name: 'Trip ' + i,
        startDate: new Date(i === 0 ? '2026-04-12' : '2026-04-15'),
        members: [{ user: i === 2 ? new mongoose.Types.ObjectId() : actor }],
        hashCode: 'private-hash',
        description: 'private-notes',
        destinationLocation: i === 0 ? location : null,
      };
      await db.collection('trips').insertOne(trip);
      await db
        .collection('itinerarydays')
        .insertMany(
          Array.from({ length: i + 2 }, () => ({ trip: id, location, title: 'private-day' }))
        );
    }
    const res = await get('?date=2026-04-12');
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toContain('no-store');
    const { data } = await res.json();
    expect(JSON.stringify(data)).not.toMatch(/private-|Trip 2|members|amount/);
    expect(data.trips).toHaveLength(2);
    expect(data.trips).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: String(ids[0]),
          planned: false,
          stops: [
            expect.objectContaining({ countryCode: 'JP', days: 0 }),
            expect.objectContaining({ names: { zh: '東京' }, days: 2 }),
          ],
        }),
        expect.objectContaining({
          id: String(ids[1]),
          planned: true,
          stops: [expect.objectContaining({ days: 3 })],
        }),
      ])
    );
    await db.collection('trips').updateOne({ _id: ids[0] }, { $set: { members: [] } });
    expect((await (await get('?date=2026-04-15')).json()).data.trips).toMatchObject([
      { id: String(ids[1]), planned: false },
    ]);
  });
  it('requires a bearer session and a bounded trip list for private card estimates', async () => {
    const url = 'https://example.invalid/api/v2/me/trip-share-estimates';
    const query = '?tripId=' + 'a'.repeat(24);
    const headers = request().headers;
    expect((await estimates(new Request(url + query))).status).toBe(401);
    for (const invalid of [
      '',
      '?tripId=bad',
      query + '&actor=another',
      query + '&offsetMinutes=-721',
      query + '&offsetMinutes=841',
      query + '&offsetMinutes=1.5',
      query + '&offsetMinutes=',
      query + '&offsetMinutes=480&offsetMinutes=60',
      query + '&displayCurrency=USD',
    ]) {
      expect((await estimates(new Request(url + invalid, { headers }))).status).toBe(400);
    }
    await saveCurrencyPreference({ preferredCurrency: 'JPY' });
    const response = await estimates(new Request(url + query + '&offsetMinutes=480', { headers }));
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('vary')).toBe('Authorization');
    expect(await response.json()).toEqual({ data: { displayCurrency: 'JPY', items: [] } });
  });
  it('withholds the entire private response if membership ends while awaiting a price', async () => {
    const db = mongoose.connection.db!;
    const trip = new mongoose.Types.ObjectId();
    const user = new mongoose.Types.ObjectId(h.actor);
    await db
      .collection('trips')
      .insertOne({ _id: trip, name: 'Previous trip', members: [{ user }] });
    await db.collection('expenses').insertOne({
      trip,
      date: new Date('2024-02-02'),
      amount: 10,
      description: 'Private purchase',
      category: 'food',
      splits: [{ user, shareAmount: 10 }],
    });
    await saveCurrencyPreference({ preferredCurrency: 'USD' });
    const fetcher = vi.fn(async () => {
      await db.collection('trips').updateOne({ _id: trip }, { $set: { members: [] } });
      return Response.json([{ base: 'TWD', quote: 'USD', rate: 1 / 32, date: '2024-02-02' }]);
    });
    vi.stubGlobal('fetch', fetcher);
    try {
      const read = () =>
        spending(
          new Request('https://example.invalid/api/v2/me/spending?offsetMinutes=480', {
            headers: request().headers,
          })
        );
      const response = await read();
      expect(fetcher).toHaveBeenCalledOnce();
      expect(response.status).toBe(409);
      const body = await response.json();
      expect(body).toMatchObject({ error: { code: 'RESOURCE_CHANGED' } });
      expect(body).not.toHaveProperty('data');
      expect((await (await read()).json()).data).toMatchObject({
        tripCount: 0,
        totalExpenses: 0,
        items: [],
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it('returns only the bearer’s shares, compares matching dates and rechecks membership for every personal page', async () => {
    const db = mongoose.connection.db!;
    const id = () => new mongoose.Types.ObjectId();
    const user = new mongoose.Types.ObjectId(h.actor);
    const peer = id(),
      trip = id(),
      hidden = id(),
      foreignExpense = id();
    await db.collection('trips').insertMany([
      { _id: trip, name: 'Visible', members: [{ user }, { user: peer }] },
      { _id: hidden, name: 'Not shared', members: [{ user: peer }] },
    ]);
    const row = {
      trip,
      date: new Date('2024-02-02'),
      payer: peer,
      amount: 10,
      description: 'Coffee',
      category: 'food',
      splits: [
        { user, shareAmount: 3 },
        { user: peer, shareAmount: 7 },
      ],
      tags: ['omit'],
    };
    await db.collection('expenses').insertMany([
      ...Array.from({ length: 21 }, () => ({ ...row })),
      { ...row, category: 'shopping', date: new Date('2024-02-03') },
      { ...row, date: new Date('2023-02-28') },
      { ...row, date: new Date('2023-03-01') },
      { ...row, trip: hidden, description: 'Not shared' },
      {
        ...row,
        _id: foreignExpense,
        description: 'Peer only',
        splits: [{ user: peer, shareAmount: 10 }],
      },
    ]);
    const url = 'https://example.invalid/api/v2/me/spending';
    const headers = request().headers;
    const range = 'startDate=2024-02-01&endDate=2024-02-29&offsetMinutes=480';
    const budget = async (id = trip, query = 'offsetMinutes=480') =>
      personalBudget(
        new Request('https://example.invalid/api/v2/trips/' + id + '/personal-budget?' + query, {
          headers,
        }),
        { params: Promise.resolve({ id: id.toString() }) }
      );
    expect((await budget(hidden)).status).toBe(404);
    expect((await budget(trip, 'actor=other')).status).toBe(400);
    expect((await budget(trip, 'offsetMinutes=0&offsetMinutes=240')).status).toBe(400);
    expect((await (await budget()).json()).data).toMatchObject({
      tripId: trip.toString(),
      ledger: { baseCurrency: 'TWD' },
      total: null,
      spent: 72,
      display: null,
    });
    const summary = async (query: string) => spending(new Request(url + '?' + query, { headers }));
    const page = async (query: string) =>
      spendingPage(new Request(url + '/expenses?' + query, { headers }));
    for (const route of [spending, spendingPage])
      expect((await route(new Request(url))).status).toBe(401);
    for (const bad of [
      'actor=other',
      'interval=year',
      'offsetMinutes=999',
      range + '&startDate=2024-02-01',
      'startDate=2024-01-01',
      'startDate=2024-03-01&endDate=2024-01-01',
      'displayCurrency=JPY',
    ])
      expect((await summary(bad)).status).toBe(400);
    const response = await summary(range);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('vary')).toBe('Authorization');
    const data = spendingSummarySchema.parse((await response.json()).data);
    expect(data).toMatchObject({
      displayCurrency: 'TWD',
      status: 'complete',
      totalExpenses: 22,
      totalAmount: 66,
      averagePerDay: 33,
      spendingDays: 2,
      tripCount: 1,
      averagePerTrip: 66,
      comparison: { startDate: '2023-02-01', endDate: '2023-02-28', totalAmount: 3 },
      items: [
        { description: 'Coffee', category: 'food', total: 63, count: 21 },
        { description: 'Coffee', category: 'shopping', total: 3, count: 1 },
      ],
    });
    const params = range + '&displayCurrency=TWD&ratesAsOf=' + data.ratesAsOf;
    const filtered = params + '&itemId=' + data.items[0].itemId;
    const first = spendingPageSchema.parse((await (await page(filtered)).json()).data);
    expect(first.items).toHaveLength(20);
    expect(first.items[0]).toMatchObject({
      amount: 3,
      displayAmount: 3,
      category: 'food',
      ledger: { baseCurrency: 'TWD' },
    });
    expect(JSON.stringify([data, first])).not.toMatch(/omit|Peer only|Not shared|splits|payer/);
    expect((await (await page(params + '&itemId=' + foreignExpense)).json()).data.items).toEqual(
      []
    );
    const continuation = '&cursor=' + encodeURIComponent(first.nextCursor!);
    expect((await (await page(filtered + continuation)).json()).data.items).toHaveLength(1);
    expect((await page(params + continuation)).status).toBe(400);
    expect((await page(filtered + '&offsetMinutes=60')).status).toBe(400);
    expect((await page(filtered + '&periodStart=2024-02-30')).status).toBe(400);
    expect((await page(filtered.replace('TWD', 'USD'))).status).toBe(409);
    await db.collection('trips').updateOne({ _id: trip }, { $set: { members: [{ user: peer }] } });
    expect((await page(filtered + continuation)).status).toBe(400);
    expect((await (await page(filtered)).json()).data.items).toEqual([]);
    expect((await (await summary(range)).json()).data).toMatchObject({
      tripCount: 0,
      totalExpenses: 0,
      totalAmount: 0,
      comparison: null,
    });
  });
  it('shares Web validation and service, changes only the name, refreshes new identity and leaves auth DTO unchanged', async () => {
    const before = await User.findById(h.actor).lean();
    expect((await updateProfile({ display_name: '  Web Alice  ' })).success).toBe(true);
    const first = await GET(request());
    expect(accountProfileSchema.parse((await first.json()).data).displayName).toBe('Web Alice');
    expect(first.headers.get('cache-control')).toBe('no-store');
    expect(first.headers.get('vary')).toBe('Authorization');
    const response = await PATCH(request({ displayName: '  Mobile Alice  ' }));
    expect(response.status).toBe(200);
    expect((await response.json()).data).toEqual({
      id: h.actor,
      username: 'alice',
      displayName: 'Mobile Alice',
      email: 'alice@example.invalid',
    });
    const web = await getCurrentUser();
    expect(web.success && web.data?.display_name).toBe('Mobile Alice');
    const after = await User.findById(h.actor).lean();
    expect({ ...after, displayName: before!.displayName }).toEqual(before);
    expect((await refreshMobile(token.refreshToken)).user.displayName).toBe('Mobile Alice');
    const identity = (await (await me(request())).json()).data;
    expect(userSchema.parse(identity)).toEqual({
      id: h.actor,
      username: 'alice',
      displayName: 'Mobile Alice',
    });
    expect(Object.keys(identity).sort()).toEqual(['displayName', 'id', 'username']);
  });
  it('shares only the signed-in account’s display currency and preserves strict identity responses', async () => {
    const original = await User.findById(h.actor).lean();
    const peer = await User.create({
      username: 'other',
      displayName: 'Peer',
      email: 'other@example.invalid',
      password: 'unused',
    });
    const before = await readUnit(request());
    expect(before.headers.get('cache-control')).toBe('no-store');
    expect(before.headers.get('vary')).toBe('Authorization');
    expect((await before.json()).data).toEqual({ preferredCurrency: 'TWD' });
    expect((await readUnit(request(undefined, 'invalid'))).status).toBe(401);
    for (const body of [
      {},
      { preferredCurrency: 'usd' },
      { preferredCurrency: 'ZZZ' },
      { preferredCurrency: 'USD', userId: peer.id },
    ]) {
      expect((await saveUnit(request(body))).status).toBe(400);
    }
    expect(await saveCurrencyPreference({ preferredCurrency: 'ZZZ' })).toMatchObject({
      success: false,
      code: 'VALIDATION_ERROR',
    });
    expect(await User.findById(h.actor).lean()).toEqual(original);
    expect(await saveCurrencyPreference({ preferredCurrency: 'JPY' })).toEqual({
      success: true,
      data: { preferredCurrency: 'JPY' },
    });
    expect((await (await readUnit(request())).json()).data).toEqual({ preferredCurrency: 'JPY' });
    expect((await (await saveUnit(request({ preferredCurrency: 'USD' }))).json()).data).toEqual({
      preferredCurrency: 'USD',
    });
    expect(await getCurrentUser()).toMatchObject({
      success: true,
      data: { preferred_currency: 'USD' },
    });
    expect((await User.findById(peer._id).lean())?.preferredCurrency).toBeUndefined();
    expect(await User.findById(h.actor).lean()).toEqual({ ...original, preferredCurrency: 'USD' });
    expect(accountProfileSchema.safeParse((await (await GET(request())).json()).data).success).toBe(
      true
    );
    expect((await (await me(request())).json()).data).not.toHaveProperty('preferredCurrency');
  });
  it('shares notification preferences across Web and Native with partial updates and actor isolation', async () => {
    const before = await User.findById(h.actor).lean();
    const peer = await User.create({
      username: 'bob',
      displayName: 'Bob',
      email: 'bob@example.invalid',
      password: 'unused',
      locale: 'jp',
    });
    expect(await getNotificationPrefs()).toEqual({
      success: true,
      data: { notifyByEmail: false, locale: 'zh' },
    });
    expect((await notificationPatch(request({ locale: 'en' }))).status).toBe(200);
    expect(await updateNotificationPrefs({ notify_by_email: true })).toEqual({
      success: true,
      data: { message: 'OK', notifyByEmail: true, locale: 'en' },
    });
    expect((await (await notificationGet(request())).json()).data).toEqual({
      notifyByEmail: true,
      locale: 'en',
    });
    const after = await User.findById(h.actor).lean();
    expect({ ...after, notifyByEmail: before!.notifyByEmail, locale: before!.locale }).toEqual(
      before
    );
    expect((await User.findById(peer._id).lean())?.locale).toBe('jp');
    expect(Object.keys((await (await me(request())).json()).data).sort()).toEqual([
      'displayName',
      'id',
      'username',
    ]);
  });
  it('rejects forged targets, email/password edits and invalid names without changing the record', async () => {
    for (const body of [
      { displayName: ' ' },
      { displayName: 'x'.repeat(101) },
      { displayName: 'New', userId: 'b'.repeat(24) },
      { displayName: 'New', email: 'other@example.invalid' },
      { displayName: 'New', password: 'password' },
    ]) {
      expect(accountProfileInput.safeParse(body).success).toBe(false);
      expect((await PATCH(request(body))).status).toBe(400);
    }
    expect((await updateProfile({ display_name: '   ' })).success).toBe(false);
    expect((await readAccountDetails(h.actor)).displayName).toBe('Alice');
  });
  it('requires valid bearer authentication, excludes virtual/deleted users and does not accept cookie-only access', async () => {
    expect(
      (
        await GET(
          new Request('https://example.invalid/api/v2/me/profile', {
            headers: { Cookie: 'session=anything' },
          })
        )
      ).status
    ).toBe(401);
    expect((await PATCH(request({ displayName: 'New' }, 'invalid'))).status).toBe(401);
    const virtual = await User.create({
      username: 'virtual',
      displayName: 'Virtual',
      email: 'virtual@example.invalid',
      password: 'unused',
      isVirtual: true,
    });
    await expect(
      updateAccountProfile(virtual._id.toString(), { displayName: 'New' })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await User.deleteOne({ _id: h.actor });
    expect((await GET(request())).status).toBe(401);
  });
  it('updates only the authenticated actor and returns actual stored values on repeated explicit saves', async () => {
    const peer = await User.create({
      username: 'bob',
      displayName: 'Bob',
      email: 'bob@example.invalid',
      password: 'unused',
    });
    for (let i = 0; i < 2; i++)
      expect((await PATCH(request({ displayName: 'New' }))).status).toBe(200);
    expect((await User.findById(peer._id).lean())?.displayName).toBe('Bob');
    expect(await User.countDocuments()).toBe(2);
    expect((await readAccountDetails(h.actor)).displayName).toBe('New');
  });
});
