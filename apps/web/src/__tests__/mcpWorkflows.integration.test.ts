// @vitest-environment node
import { randomUUID } from 'node:crypto';
import mongoose, { mongo } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { getTripDrafts } from '@/actions/tripDrafts.actions';
import { getLedgerExpenses } from '@/actions/expense.actions';
import { getItinerary } from '@/actions/itinerary.actions';
import { getLedgerSettlement } from '@/actions/settlement.actions';
import { withLedgerV2 } from '@/lib/ledger';
import { allTripAccess, tripScopes, type OAuthGrant } from '@/lib/mcp/access';
import { recentActivity } from '@/lib/mcp/activity';
import { activitySummaries } from '@/lib/mcp/activitySummaries';
import { activityDetail, undoActivity } from '@/lib/mcp/activityDetail';
import { checklistReview, decideChecklist } from '@/lib/mcp/checklistDrafts';
import { confirmTripPlaces } from '@/lib/places/confirm';
import { memberPlace } from '@/lib/places/project';
import { resolveLocation } from '@/lib/places/resolve';
import { decideItinerary, itineraryReview } from '@/lib/mcp/itineraryDrafts';
import { decideLedger, ledgerReview } from '@/lib/mcp/ledgerDrafts';
import { decideNote, noteReview } from '@/lib/mcp/noteDrafts';
import { oauthConfig } from '@/lib/mcp/oauth/config';
import * as grants from '@/lib/mcp/oauth/grants';
import { callTool } from '@/lib/mcp/tools';
import { searchLocations } from '@/actions/placeSearch.actions';
import { loadSelections, searchItineraryPlacesResult } from '@/lib/mcp/placeSearch';
import { mobileBudget } from '@/lib/mobile/budget';
import { mobileExpense } from '@/lib/mobile/expenses';
import { mobileItinerary, mobileTickets } from '@/lib/mobile/itinerary';
import { mobileSettlement } from '@/lib/mobile/settlement';
import * as storage from '@/lib/storage';
import { ItineraryDay } from '@/models';

const session = vi.hoisted(() => ({ userId: '' }));
vi.mock('@/lib/auth', () => ({ getSession: async () => session }));
vi.mock('@/lib/mongodb', () => ({ dbConnect: async () => mongoose }));
vi.mock('@/lib/expenseDeliveryRuntime', () => ({
  prepareExpenseBackgroundWrite: async () => false,
  runExpenseBackgroundDelivery: vi.fn(),
}));
// Keep MongoDB writes, attachment reservation, reference checks and cleanup real.
// Never contact object storage from the replica-set suite.
vi.mock('@/lib/storage', () => ({
  presignPut: async () => 'https://storage.invalid/test-put',
  presignGet: async (_bucket: string, key: string) => 'https://storage.invalid/test-preview/' + key,
  headObject: async () => ({ contentType: 'application/pdf', size: 128 }),
  getObjectHeadBytes: async () => Buffer.from('%PDF-1.7\n'),
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

const uri = process.env.MONGODB_MEMBER_TEST_URI;
const allowed = process.env.MONGODB_MEMBER_TEST_ALLOW_WRITES === '1';
if ((uri || allowed) && !(uri && allowed))
  throw new Error('Isolated URI and write opt-in required');
const start = '2027-03-01',
  end = '2027-03-02';
const revision = z.object({ revision: z.string() });
const oid = () => new mongo.ObjectId();

describe.skipIf(!uri || !allowed)('MCP workflows on an isolated replica set', () => {
  let db: mongo.Db;
  let owned = false;
  let trip: mongo.ObjectId, tripId: string;
  let alice: OAuthGrant, bob: OAuthGrant;

  beforeAll(async () => {
    vi.stubEnv('APP_URL', 'https://budget.example');
    vi.stubEnv('JWT_SECRET', 'test-only-mcp-isolated-workflows-secret');
    vi.stubEnv('MONGODB_URI', uri!);
    await mongoose.connect(uri!, {
      dbName: 'tb_mcp_workflows_' + randomUUID().replaceAll('-', ''),
      autoCreate: false,
      autoIndex: false,
      serverSelectionTimeoutMS: 5000,
    });
    db = mongoose.connection.db!;
    expect((await db.admin().command({ hello: 1 })).setName).toBeTruthy();
    expect(await db.listCollections().toArray()).toHaveLength(0);
    await db.createCollection('verification_owner');
    owned = true;
    await ItineraryDay.createCollection();
    await ItineraryDay.createIndexes();
    for (const name of [
      'expenses',
      'expensecreaterequests',
      'mutationrequests',
      'activitylogs',
      'notifications',
      'checklists',
      'notes',
      'blobcleanupjobs',
      'mcpattachmentuploads',
      'mcpitinerarydrafts',
    ])
      await db.createCollection(name);
  });

  afterAll(async () => {
    try {
      if (owned) await db.dropDatabase();
    } finally {
      vi.unstubAllEnvs();
      await mongoose.disconnect();
    }
  });

  async function member(displayName: string, isAdmin: boolean): Promise<OAuthGrant> {
    const user = oid(),
      actorId = user.toHexString(),
      grantId = randomUUID();
    await db.collection('users').insertOne({
      _id: user,
      displayName,
      username: displayName + '-login',
      isVirtual: false,
      authVersion: 0,
    });
    const trips = allTripAccess([...tripScopes], [{ id: tripId, isAdmin }]);
    const scopes = trips[0].scopes;
    await db.collection<mongo.Document & { _id: string }>('mcpoauthgrants').insertOne({
      _id: grantId,
      actorId,
      clientId: 'muse',
      clientName: 'Meta Muse',
      redirectUri: 'https://muse.ai/api/hatch/oauth/callback',
      resource: oauthConfig()!.resource,
      trips: [],
      allTripScopes: scopes,
      scope: ['trips:read', ...scopes].join(' '),
      generation: 1,
      authVersion: 0,
      expiresAt: new Date(Date.now() + 86400000),
      revokedAt: null,
    });
    return { actorId, grantId, clientId: 'muse', trips };
  }

  beforeEach(async () => {
    trip = oid();
    tripId = trip.toHexString();
    alice = await member('Alice', true);
    bob = await member('Bob', false);
    session.userId = alice.actorId;
    await db.collection('trips').insertOne({
      _id: trip,
      name: 'Kyoto',
      baseCurrency: 'TWD',
      startDate: new Date(start),
      endDate: new Date(end),
      members: [
        {
          user: new mongo.ObjectId(alice.actorId),
          role: 'admin',
          joinedAt: new Date(start),
          budget: { total: 1000, categories: [] },
        },
        { user: new mongo.ObjectId(bob.actorId), role: 'member', joinedAt: new Date(end) },
      ],
    });
  });

  async function invoke(grant: OAuthGrant, name: string, args: object = {}) {
    const response = await callTool(grant, name, { tripId, ...args }, vi.fn());
    if (!response) throw new Error('Unexpected unavailable tool: ' + name);
    return response.structuredContent;
  }
  const hotelQuery = { query: '华尔道夫酒店', city: '成都', userInitiated: true };
  const hotelPoint = {
    name: '成都华尔道夫酒店',
    display_name: '成都华尔道夫酒店, 天府大道北段, 成都市, 中国',
    type: 'hotel',
    category: 'tourism',
    osm_type: 'way',
    osm_id: 512,
    lon: '104.06',
    lat: '30.58',
    address: { city: '成都市', state: '四川省', country_code: 'cn' },
  };
  const wrongBranch = {
    ...hotelPoint,
    name: '华尔道夫酒店',
    display_name: '华尔道夫酒店, 北京市',
    osm_id: 513,
    lat: '39.91',
    lon: '116.41',
    address: { city: '北京市', country_code: 'cn' },
  };
  async function withProvider<T>(
    points: object[],
    run: (fetch: ReturnType<typeof vi.fn>) => Promise<T>
  ) {
    await db.collection('placesearches').deleteMany({});
    const provider = vi.fn(async () => Response.json(points));
    vi.stubGlobal('fetch', provider);
    try {
      return await run(provider);
    } finally {
      vi.unstubAllGlobals();
    }
  }

  it('serves a single, city-checked Web and MCP lookup without sending trip details or exposing positions', async () => {
    await withProvider([wrongBranch, hotelPoint], async (provider) => {
      const tool = 'search_itinerary_places';
      expect(await invoke(bob, tool, hotelQuery)).toMatchObject({ error: 'NOT_FOUND' });
      expect(await invoke(alice, tool, { ...hotelQuery, userInitiated: false })).toMatchObject({
        error: 'INVALID_ARGUMENTS',
      });
      expect(await invoke(alice, tool, { ...hotelQuery, lat: 12 })).toMatchObject({
        error: 'INVALID_ARGUMENTS',
      });
      expect(provider).not.toHaveBeenCalled();
      const { query, city } = hotelQuery;
      expect(await searchLocations({ query, city })).toMatchObject({
        success: true,
        data: { places: [{ name: hotelPoint.name }] },
      });
      const result = searchItineraryPlacesResult.parse(await invoke(alice, tool, hotelQuery));
      expect(result).toMatchObject({
        needsChoice: false,
        places: [{ city: '成都市', kind: 'hotel', address: hotelPoint.display_name }],
      });
      expect(JSON.stringify(result)).not.toMatch(/"lat"|"lon"|way:512|北京|picker|binding/);
      expect(provider).toHaveBeenCalledTimes(1);
      expect(decodeURIComponent(String(provider.mock.calls[0][0]))).not.toContain(tripId);
      const id = result.places[0].id;
      const ref = { ...alice, tripId };
      for (const other of [
        { actorId: bob.actorId },
        { grantId: randomUUID() },
        { clientId: 'other' },
        { tripId: oid().toString() },
      ]) {
        expect(await loadSelections(db, { ...ref, ...other }, [{ id }], false)).toEqual({
          error: 'PLACE_SELECTION_EXPIRED',
        });
      }
      expect(await loadSelections(db, ref, [{ id }, { id }], false)).toMatchObject({
        points: [{ location: { place: { id: 'osm:way:512' } } }],
      });
      await db
        .collection<{ _id: string }>('placesearches')
        .updateOne({ _id: id }, { $set: { expiresAt: new Date(0) } });
      expect(await loadSelections(db, ref, [{ id }], false)).toEqual({
        error: 'PLACE_SELECTION_EXPIRED',
      });
      expect(await db.collection('itinerarydays').countDocuments({ trip })).toBe(0);
    });
  });

  it('binds airport picks to this grant, checks ambiguous Osaka choices and rejects altered directory pins', async () => {
    await withProvider([], async (provider) => {
      const tool = 'search_itinerary_places';
      const airport = { query: '香港機場', city: '香港', userInitiated: true, locale: 'zh' };
      expect(await invoke(bob, tool, airport)).toMatchObject({ error: 'NOT_FOUND' });
      const result = searchItineraryPlacesResult.parse(await invoke(alice, tool, airport));
      expect(result).toMatchObject({
        needsChoice: false,
        places: [
          {
            name: '香港國際機場',
            kind: 'airport',
            city: '香港',
            countryCode: 'HK',
            address: expect.stringContaining('HKG'),
          },
        ],
      });
      expect(JSON.stringify(result)).not.toMatch(
        /"lat"|"lon"|osm:|iata:|picker|binding|OpenStreetMap/
      );
      const ref = { ...alice, tripId };
      const id = result.places[0].id;
      expect(
        await loadSelections(db, { ...ref, tripId: oid().toString() }, [{ id }], false)
      ).toEqual({ error: 'PLACE_SELECTION_EXPIRED' });
      expect(await loadSelections(db, ref, [{ id }], false)).toMatchObject({
        points: [{ location: { place: { id: 'iata:HKG', countryCode: 'HK' } } }],
      });
      const osaka = searchItineraryPlacesResult.parse(
        await invoke(alice, tool, {
          query: '大阪機場',
          userInitiated: true,
        })
      );
      expect(osaka.needsChoice).toBe(true);
      expect(osaka.places.map((p) => p.address)).toEqual([
        expect.stringContaining('KIX'),
        expect.stringContaining('ITM'),
      ]);
      const choice = { id: osaka.places[0].id };
      expect(await loadSelections(db, ref, [choice], true)).toEqual({
        error: 'PLACE_CHOICE_REQUIRED',
      });
      expect(
        await loadSelections(db, ref, [{ ...choice, branchConfirmed: true }], true)
      ).toMatchObject({ points: [{ location: { place: { id: 'iata:KIX' } } }] });
      await db
        .collection<{ _id: string }>('placesearches')
        .updateOne({ _id: id }, { $inc: { 'location.lon': 0.001 } });
      expect(await loadSelections(db, ref, [{ id }], false)).toEqual({
        error: 'PLACE_SELECTION_EXPIRED',
      });
      expect(provider).not.toHaveBeenCalled();
      expect(await db.collection('itinerarydays').countDocuments({ trip })).toBe(0);
    });
  });

  it('rechecks the live grant and admin role for external searches, including cached results', async () => {
    await withProvider([wrongBranch], async (provider) => {
      const tool = 'search_itinerary_places';
      expect(await invoke(alice, tool, hotelQuery)).toMatchObject({
        places: [],
        city: '成都',
        expiresAt: null,
      });
      const selector = { _id: trip };
      await db.collection('trips').updateOne(selector, { $set: { 'members.0.role': 'member' } });
      expect(await invoke(alice, tool, hotelQuery)).toMatchObject({ error: 'NOT_FOUND' });
      await db.collection('trips').updateOne(selector, { $set: { 'members.0.role': 'admin' } });
      await db
        .collection<{ _id: string }>('mcpoauthgrants')
        .updateOne(
          { _id: alice.grantId },
          { $set: { allTripScopes: ['itinerary:read', 'itinerary:draft'] } }
        );
      expect(await invoke(alice, tool, { ...hotelQuery, city: '北京' })).toMatchObject({
        error: 'NOT_FOUND',
      });
      expect(provider).toHaveBeenCalledTimes(1);
    });
  });

  // Both callers miss the initial request lookup. Let one finish before the
  // other checks its quota and reads the resource. Keep real writes and limits.
  async function duringRetry<T>(retry: () => Promise<T>, commit: () => Promise<void>) {
    const limit = grants.withinLimit;
    let committing: Promise<void> | undefined;
    const overlap = vi.spyOn(grants, 'withinLimit').mockImplementationOnce(async (...args) => {
      committing = commit();
      await committing;
      return limit(...args);
    });
    try {
      const result = await retry();
      expect(overlap).toHaveBeenCalled();
      // Tool errors are serialized, so surface any failed assertion inside the writer too.
      await committing;
      return result;
    } finally {
      overlap.mockRestore();
    }
  }
  async function withLastSlot(kind: 'itinerary' | 'upload', run: () => Promise<void>) {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now());
    try {
      const maximum = kind === 'upload' ? 30 : 20;
      const key = kind + ':' + alice.actorId + ':' + alice.clientId;
      for (let i = 1; i < maximum; i++)
        expect(await grants.withinLimit(db, key, maximum)).toBe(true);
      await run();
    } finally {
      clock.mockRestore();
    }
  }
  const history = (grant: OAuthGrant) =>
    recentActivity(db, grant.actorId, [grant.grantId], { tripId });
  async function pending(grant: OAuthGrant, kind: 'note' | 'checklist') {
    const { actorId } = grant;
    const { revision: expectedRevision } = revision.parse(
      await invoke(grant, 'list_' + kind + 's')
    );
    const proposal = kind === 'note' ? { text: 'Train' } : { title: 'Trip', items: ['Passport'] };
    const output = await invoke(grant, 'propose_' + kind, {
      requestId: randomUUID(),
      expectedRevision,
      ...proposal,
    });
    const { draftId: id } = z
      .object({ draftId: z.string(), status: z.literal('pending') })
      .parse(output);
    const review = kind === 'note' ? noteReview : checklistReview;
    const decide = kind === 'note' ? decideNote : decideChecklist;
    const row = await review(db, actorId, id);
    const apply = () => {
      const form = new FormData();
      form.set('decision', 'apply');
      form.set('proposal', JSON.stringify(proposal));
      return decide(db, { actorId, tripId, id, operationId: row!.operationId }, form);
    };
    return { apply, read: (actor: OAuthGrant) => review(db, actor.actorId, id) };
  }

  it('limits legacy per-trip consent to live roles and denies pending drafts after removal', async () => {
    const { actorId, grantId, clientId, trips } = alice;
    await db
      .collection<mongo.Document & { _id: string }>('mcpoauthgrants')
      .updateOne({ _id: grantId }, { $unset: { allTripScopes: '' }, $set: { trips } });
    const ref = { actorId, grantId, clientId, tripId };
    const itineraryGrant = () => grants.draftGrant(db, oauthConfig()!, 'itinerary', ref);
    expect(await itineraryGrant()).not.toBeNull();
    const note = await pending(alice, 'note');
    const user = new mongo.ObjectId(actorId);
    const parents = db.collection<{ members: { user: mongo.ObjectId; role: string }[] }>('trips');
    await parents.updateOne(
      { _id: trip, 'members.user': user },
      { $set: { 'members.$.role': 'member' } }
    );
    expect(await itineraryGrant()).toBeNull();
    expect(await note.read(alice)).not.toBeNull();
    await parents.updateOne({ _id: trip }, { $pull: { members: { user } } });
    expect(await note.read(alice)).toBeNull();
    await expect(note.apply()).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(await db.collection('notes').countDocuments({ trip })).toBe(0);
  });

  it('lists only the signed-in member’s actionable drafts in this trip and rechecks access', async () => {
    const hashCode = tripId.slice(-8);
    await db.collection('trips').updateOne({ _id: trip }, { $set: { hashCode } });
    const own = await pending(alice, 'note');
    const other = await pending(bob, 'checklist');
    const link = await own.read(alice);
    expect(link).not.toBeNull();
    const row = await db.collection('mcpnotedrafts').findOne({ actorId: alice.actorId, tripId });
    expect(row!.expiresAt.getTime() - row!.createdAt.getTime()).toBeLessThanOrEqual(86400000);
    expect(row!.purgeAt.getTime() - row!.createdAt.getTime()).toBe(31 * 86400000);
    const expected = {
      success: true,
      data: [
        {
          href: '/settings/assistants/notes/' + row!._id,
          label: 'note.reviewCreate',
          expiresAt: row!.expiresAt.toISOString(),
        },
      ],
    };
    expect(await getTripDrafts(tripId)).toEqual(expected);
    expect(await getTripDrafts(hashCode)).toEqual(expected);
    expect(await getTripDrafts('??')).toMatchObject({ success: false, code: 'VALIDATION_ERROR' });
    session.userId = oid().toString();
    expect(await getTripDrafts(tripId)).toMatchObject({ success: false, code: 'FORBIDDEN' });
    session.userId = bob.actorId;
    expect(await getTripDrafts(tripId)).toEqual({
      success: true,
      data: [
        {
          href: expect.stringContaining('/settings/assistants/checklists/'),
          label: 'checklist.reviewCreate',
          expiresAt: expect.any(String),
        },
      ],
    });
    expect(await other.apply()).toBe('applied');
    expect(await getTripDrafts(tripId)).toEqual({ success: true, data: [] });
    session.userId = alice.actorId;
    await grants.revokeGrant(db, alice.actorId, alice.grantId);
    expect(await getTripDrafts(tripId)).toEqual({ success: true, data: null });
  });

  it('limits the search to this trip before pagination and keeps partially reviewed itineraries until expiry', async () => {
    const now = Date.now();
    const base = {
      actorId: alice.actorId,
      grantId: alice.grantId,
      clientId: alice.clientId,
      tripId,
      createdAt: new Date(now - 8000),
      expiresAt: new Date(now + 200000),
      direct: false,
    };
    const ledger = { ...base, kind: 'expenses', status: 'pending' };
    const expenses = db.collection<mongo.Document & { _id: string }>('mcpledgerdrafts');
    const foreignTrip = oid().toString();
    await expenses.insertMany([
      ...Array.from({ length: 51 }, () => ({
        ...ledger,
        _id: randomUUID(),
        tripId: foreignTrip,
        createdAt: new Date(now),
      })),
      { ...ledger, _id: 'valid', proposal: { description: 'private receipt' } },
      { ...ledger, _id: 'discarded', status: 'discarded' },
      { ...ledger, _id: 'direct', direct: true },
      { ...ledger, _id: 'expired', expiresAt: new Date(now - 1000) },
      { ...ledger, _id: 'different-client', clientId: 'unknown' },
      { ...ledger, _id: 'wrong-grant', grantId: bob.grantId },
      { ...ledger, _id: 'other-actor', actorId: bob.actorId },
    ]);
    const earlier = new Date(now + 60000);
    await db.collection<mongo.Document & { _id: string }>('mcpitinerarydrafts').insertMany([
      {
        ...base,
        _id: 'partial',
        expiresAt: earlier,
        rows: [{ status: 'applied' }, { status: 'pending' }],
      },
      { ...base, _id: 'complete', rows: [{ status: 'applied' }, { status: 'discarded' }] },
    ]);
    const expense = {
      href: '/settings/assistants/ledger/valid',
      label: 'reviewExpense',
      expiresAt: base.expiresAt.toISOString(),
    };
    expect(await getTripDrafts(tripId)).toEqual({
      success: true,
      data: [
        {
          href: '/settings/assistants/itinerary/partial',
          label: 'reviewItinerary',
          expiresAt: earlier.toISOString(),
        },
        expense,
      ],
    });
    await db.collection('trips').updateOne({ _id: trip }, { $set: { 'members.0.role': 'member' } });
    expect(await getTripDrafts(tripId)).toEqual({ success: true, data: [expense] });
    await db
      .collection('trips')
      .updateOne({ _id: trip }, { $set: { expenseDeliveryDeleting: true } });
    expect(await getTripDrafts(tripId)).toMatchObject({ success: false, code: 'FORBIDDEN' });
  });

  it('respects a shorter authorization deadline even after renewal and omits inaccessible links', async () => {
    const rows = db.collection<mongo.Document & { _id: string }>('mcpoauthgrants');
    const key = { _id: alice.grantId };
    const expiresAt = new Date(Date.now() + 120000);
    await rows.updateOne(key, { $set: { expiresAt } });
    await pending(alice, 'note');
    await rows.updateOne(key, { $set: { expiresAt: new Date(Date.now() + 86400000) } });
    expect(await getTripDrafts(tripId)).toMatchObject({
      success: true,
      data: [{ label: 'note.reviewCreate', expiresAt: expiresAt.toISOString() }],
    });
    await rows.updateOne(key, {
      $set: { allTripScopes: ['members:read', 'expenses:read', 'expenses:draft', 'expenses:edit'] },
    });
    await db.collection('mcpledgerdrafts').insertOne({
      actorId: alice.actorId,
      grantId: alice.grantId,
      clientId: alice.clientId,
      tripId,
      kind: 'expenses',
      status: 'pending',
      requiredScopes: ['expenses:edit', 'expenses:attach'],
      createdAt: new Date(),
      expiresAt,
    });
    expect(await getTripDrafts(tripId)).toEqual({ success: true, data: [] });
    await rows.updateOne(key, { $set: { allTripScopes: ['notes:read'] } });
    expect(await getTripDrafts(tripId)).toEqual({ success: true, data: null });
    await rows.updateOne(key, {
      $set: {
        allTripScopes: ['notes:read', 'notes:draft'],
        redirectUri: 'https://example.invalid',
      },
    });
    expect(await getTripDrafts(tripId)).toEqual({ success: true, data: null });
  });

  it.each(['note', 'checklist'] as const)(
    'returns the same result to both concurrent %s confirmations',
    async (kind) => {
      const { apply, read } = await pending(bob, kind);
      expect(await read(alice)).toBeNull();
      expect(await Promise.all([apply(), apply()])).toEqual(['applied', 'applied']);
      expect(await db.collection(kind + 's').countDocuments({ trip })).toBe(1);
      expect(await history(bob)).toMatchObject([
        { source: kind, status: 'applied', direct: false },
      ]);
    }
  );

  it('blocks pending reviews on downgrade and revocation without affecting another member', async () => {
    const note = await pending(bob, 'note');
    const list = await pending(bob, 'checklist');
    const permissions = new FormData();
    permissions.set('allTrips', 'on');
    permissions.set('permissions', JSON.stringify(['checklists:read', 'checklists:draft']));
    expect(
      await grants.editPermissions(
        db,
        oauthConfig()!,
        { userId: bob.actorId },
        bob.grantId,
        0,
        permissions
      )
    ).toBe(true);
    expect(await note.read(bob)).toBeNull();
    await expect(note.apply()).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(await list.read(bob)).not.toBeNull();
    await grants.revokeGrant(db, bob.actorId, bob.grantId);
    await expect(list.apply()).rejects.toMatchObject({ code: 'FORBIDDEN' });
    for (const col of ['notes', 'checklists'])
      expect(await db.collection(col).countDocuments({ trip })).toBe(0);
    expect(await history(bob)).toEqual([]);
    expect(await (await pending(alice, 'note')).apply()).toBe('applied');
  });

  async function competing(run: (grant: OAuthGrant) => Promise<unknown>) {
    const results = await Promise.all([run(alice), run(bob)]);
    expect(results).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ status: 'applied' }),
        expect.objectContaining({ error: 'RESOURCE_CHANGED' }),
      ])
    );
    return z.object({ status: z.literal('applied') }).safeParse(results[0]).success
      ? [alice, bob]
      : [bob, alice];
  }

  it('keeps private attachments and planning fields during competing note edits', async () => {
    const attachment = {
      key: 'notes/' + tripId + '/private.jpg',
      size: 500,
      contentType: 'image/jpeg',
    };
    const { insertedId } = await db.collection('notes').insertOne({
      trip,
      text: 'Before',
      createdBy: new mongo.ObjectId(bob.actorId),
      authorName: 'Bob',
      pinned: true,
      plannedAt: new Date(start),
      plannedDayNumber: 1,
      attachments: [attachment],
    });
    const original = await invoke(alice, 'list_notes');
    expect(JSON.stringify(original)).not.toMatch(/attachments|private.jpg/);
    const {
      notes: [{ revision: expectedRevision }],
    } = z.object({ notes: z.array(revision) }).parse(original);
    const [winner] = await competing((grant) =>
      invoke(grant, 'update_note', {
        noteId: insertedId.toString(),
        text: grant === alice ? 'Alice edit' : 'Bob edit',
        expectedRevision,
        requestId: randomUUID(),
      })
    );
    const text = winner === alice ? 'Alice edit' : 'Bob edit';
    expect(await db.collection('notes').findOne({ _id: insertedId })).toMatchObject({
      text,
      attachments: [attachment],
      plannedDayNumber: 1,
      plannedAt: new Date(start),
    });
    for (const grant of [alice, bob]) {
      const read = await invoke(grant, 'list_notes');
      expect(read).toMatchObject({ notes: [{ text }] });
      expect(JSON.stringify(read)).not.toMatch(/attachments|private.jpg/);
    }
  });

  it.each(['packing', 'todo', 'shopping'])(
    'serializes competing %s checks and preserves the completion owner',
    async (kind) => {
      const item = oid();
      const { insertedId } = await db.collection('checklists').insertOne({
        trip,
        kind,
        title: 'List',
        createdBy: new mongo.ObjectId(alice.actorId),
        items: [{ _id: item, text: 'Bag', doneBy: [], assignee: null }],
      });
      const read = async (grant: OAuthGrant) => {
        const { checklists } = z
          .object({
            checklists: z.array(
              revision.extend({
                items: z.array(
                  z.object({
                    done: z.boolean(),
                    doneCount: z.number(),
                    assigneeId: z.string().nullable(),
                  })
                ),
              })
            ),
          })
          .parse(await invoke(grant, 'list_checklists'));
        return checklists[0];
      };
      const update = (grant: OAuthGrant, expectedRevision: string, patch: object) =>
        invoke(grant, 'update_checklist', {
          checklistId: insertedId.toString(),
          requestId: randomUUID(),
          expectedRevision,
          updateItems: [{ itemId: item.toString(), ...patch }],
        });
      const initial = (await read(alice)).revision;
      const check = { done: true, ...(kind === 'todo' ? { assigneeId: bob.actorId } : {}) };
      const [winner, other] = await competing((grant) => update(grant, initial, check));
      expect((await read(winner)).items[0]).toMatchObject({ done: true, doneCount: 1 });
      const current = await read(other);
      expect(current.items[0]).toEqual({
        done: kind !== 'packing',
        doneCount: 1,
        assigneeId: kind === 'todo' ? bob.actorId : null,
      });
      expect(await update(other, current.revision, { text: 'Suitcase', done: true })).toMatchObject(
        { status: 'applied' }
      );
      const list = await db.collection('checklists').findOne({ _id: insertedId });
      expect(list!.items[0].doneBy.map(String)).toEqual(
        kind === 'packing' ? [winner.actorId, other.actorId] : [winner.actorId]
      );
    }
  );

  const dates = { expectedStartDate: start, expectedEndDate: end };
  function itineraryBatch() {
    return {
      ...dates,
      days: [
        {
          date: start,
          requestId: randomUUID(),
          expectedDay: null,
          dayTitle: 'Departure',
          activities: [
            {
              title: 'Flight',
              type: 'flight',
              locationName: 'TPE → BKK',
              time: '22:00',
              endTime: '01:00',
              endDayOffset: 1,
            },
          ],
        },
        {
          date: end,
          requestId: randomUUID(),
          expectedDay: null,
          dayTitle: 'Arrival',
          activities: [
            {
              title: 'Train',
              type: 'ground_transport',
              locationName: 'BKK → 曼谷',
              time: '01:30',
              endTime: '02:30',
              endDayOffset: 0,
            },
          ],
        },
      ],
    };
  }
  async function webDays() {
    const web = await getItinerary(tripId);
    if (!web.success) throw new Error(web.error);
    return web.data;
  }

  const ticketList = z.object({
    days: z.array(
      z.object({
        id: z.string(),
        revision: z.number(),
        activities: z.array(
          z.object({
            id: z.string(),
            revision: z.number(),
            attachments: z.array(
              z
                .object({
                  id: z.string().regex(/^t_[\w-]{43}$/),
                  fileName: z.string(),
                  contentType: z.string(),
                  size: z.number(),
                  uploadedAt: z.string().nullable(),
                })
                .strict()
            ),
          })
        ),
      })
    ),
  });
  const readTickets = async (actor = alice) =>
    ticketList.parse(await invoke(actor, 'get_itinerary', { includeAttachments: true })).days[0];
  function requestTicket(requestId: string, size = 128) {
    return invoke(alice, 'prepare_attachment_upload', {
      requestId,
      target: 'itinerary',
      contentType: 'application/pdf',
      size,
    });
  }

  it('withholds a renewed upload URL if consent is revoked during signing', async () => {
    const requestId = randomUUID();
    expect(await requestTicket(requestId)).toHaveProperty('upload');
    const sign = vi.spyOn(storage, 'presignPut').mockImplementationOnce(async () => {
      await grants.revokeGrant(db, alice.actorId, alice.grantId);
      return 'https://storage.invalid/revoked-put';
    });
    try {
      const result = await requestTicket(requestId);
      expect(sign).toHaveBeenCalledOnce();
      expect(result).toMatchObject({ error: 'NOT_FOUND' });
      expect(result).not.toHaveProperty('upload');
    } finally {
      sign.mockRestore();
    }
  });

  it.each(['active', 'revoked'] as const)(
    'rechecks ticket access after losing the commit acknowledgement (%s)',
    async (consent) => {
      const commit = mongo.ClientSession.prototype.commitTransaction;
      const fault = vi
        .spyOn(mongo.ClientSession.prototype, 'commitTransaction')
        .mockImplementationOnce(async function (this: mongo.ClientSession, ...args) {
          await commit.apply(this, args);
          if (consent === 'revoked') await grants.revokeGrant(db, alice.actorId, alice.grantId);
          throw new Error('Lost ticket acknowledgement');
        });
      const requestId = randomUUID();
      const send = () => requestTicket(requestId);
      try {
        const result = await send();
        expect(fault).toHaveBeenCalledOnce();
        if (consent === 'revoked') {
          expect(result).toMatchObject({ error: 'NOT_FOUND' });
          expect(result).not.toHaveProperty('upload');
        } else {
          const { uploadId } = z.object({ uploadId: z.string() }).parse(result);
          expect(await send()).toMatchObject({ uploadId });
        }
        expect(await db.collection('mcpattachmentuploads').countDocuments({ tripId })).toBe(1);
      } finally {
        fault.mockRestore();
      }
    }
  );

  it('serializes an upload ticket with revocation even when the last grant read succeeded', async () => {
    const original = mongo.Collection.prototype.findOne;
    let armed = false,
      revoked = false;
    const race = vi.spyOn(mongo.Collection.prototype, 'findOne').mockImplementation(async function (
      this: mongo.Collection,
      ...args
    ) {
      const result = await original.apply(this, args);
      if (armed && !revoked && this.collectionName === 'mcpoauthgrants' && result) {
        revoked = true;
        await grants.revokeGrant(db, alice.actorId, alice.grantId);
      }
      return result;
    });
    try {
      const result = await duringRetry(
        () => requestTicket(randomUUID()),
        async () => {
          armed = true;
        }
      );
      expect(revoked).toBe(true);
      expect(result).toMatchObject({ error: 'NOT_FOUND' });
      expect(await db.collection('mcpattachmentuploads').countDocuments({ tripId })).toBe(0);
    } finally {
      race.mockRestore();
    }
  });
  it.each([
    ['attachment', 'first'],
    ['attachment', 'duplicate'],
    ['draft', 'first'],
    ['draft', 'duplicate'],
  ] as const)(
    'hides the %s when consent is revoked before the %s insert',
    async (kind, attempt) => {
      const requestId = randomUUID();
      const [day] = itineraryBatch().days;
      const send = () =>
        kind === 'attachment'
          ? requestTicket(requestId)
          : invoke(alice, 'propose_itinerary_batch', { ...dates, days: [day] });
      const result = await duringRetry(send, async () => {
        if (attempt === 'duplicate') {
          const original = await send();
          if (kind === 'attachment') expect(original).toHaveProperty('uploadId');
          else expect(original).toMatchObject({ status: 'pending' });
        }
        await grants.revokeGrant(db, alice.actorId, alice.grantId);
      });
      if (kind === 'attachment') expect(result).toMatchObject({ error: 'NOT_FOUND' });
      else expect(result).toMatchObject({ results: [{ error: 'NOT_FOUND' }] });
      expect(JSON.stringify(result)).not.toMatch(/uploadId|reviewUrl|draftId/);
      const collection = kind === 'attachment' ? 'mcpattachmentuploads' : 'mcpitinerarydrafts';
      expect(await db.collection(collection).countDocuments({ tripId })).toBe(
        attempt === 'first' ? 0 : 1
      );
    }
  );

  it.each(['identical', 'changed file', 'revoked'] as const)(
    'checks the original attachment ticket after concurrent quota exhaustion (%s)',
    async (scenario) => {
      await withLastSlot('upload', async () => {
        const requestId = randomUUID();
        const send = (size: number) => requestTicket(requestId, size);
        let uploadId: string | undefined;
        const result = await duringRetry(
          () => send(scenario === 'changed file' ? 129 : 128),
          async () => {
            uploadId = z.object({ uploadId: z.string() }).parse(await send(128)).uploadId;
            if (scenario === 'revoked') await grants.revokeGrant(db, alice.actorId, alice.grantId);
          }
        );
        if (scenario === 'identical')
          expect(result).toMatchObject({ uploadId, upload: { method: 'PUT' } });
        else {
          expect(result).toMatchObject({
            error: scenario === 'revoked' ? 'NOT_FOUND' : 'REQUEST_ID_REUSED',
          });
          expect(result).not.toHaveProperty('upload');
        }
        expect(await db.collection('mcpattachmentuploads').countDocuments({ tripId })).toBe(1);
      });
    }
  );
  async function uploadTicket() {
    return z.object({ uploadId: z.string() }).parse(
      await invoke(alice, 'prepare_attachment_upload', {
        requestId: randomUUID(),
        target: 'itinerary',
        contentType: 'application/pdf',
        size: 128,
        fileName: 'private-booking-Q2XZ91.pdf',
      })
    ).uploadId;
  }
  function ticketAppend(extra: object) {
    return {
      ...dates,
      requestId: randomUUID(),
      days: [
        {
          kind: 'append',
          date: start,
          expectedDay: null,
          dayTitle: 'Departure',
          activities: [
            { title: 'Flight', type: 'flight', locationName: 'TPE → BKK', ...extra },
            { title: 'Train', type: 'ground_transport', locationName: 'BKK → 曼谷' },
          ],
        },
      ],
    };
  }
  function ticketChange(day: z.infer<typeof ticketList>['days'][number], extra: object, index = 0) {
    const a = day.activities[index];
    return {
      ...dates,
      requestId: randomUUID(),
      edits: [
        {
          date: start,
          expectedDay: { id: day.id, revision: day.revision },
          changes: [
            { kind: 'update', activityId: a.id, expectedActivityRevision: a.revision, ...extra },
          ],
        },
      ],
    };
  }
  async function ticketReview(input: object) {
    const proposed = await invoke(alice, 'propose_itinerary_edits', input);
    expect(proposed).toMatchObject({ status: 'pending' });
    const id = z.object({ draftId: z.string() }).parse(proposed).draftId;
    const review = await itineraryReview(db, alice.actorId, id);
    const ref = {
      actorId: alice.actorId,
      tripId,
      id,
      operationId: review!.operationId,
      date: start,
    };
    const form = new FormData();
    form.set('decision', 'apply');
    const decide = () => decideItinerary(db, ref, form);
    return {
      review,
      ref,
      form,
      decide,
      status: () => invoke(alice, 'get_draft_status', { draftId: id }),
    };
  }

  const source = { url: 'https://air.example/status', checkedAt: '2026-01-01T10:00:00+08:00' };
  const suggestion = {
    kind: 'flight',
    fields: { flightNumber: 'CX489', gate: 'B4', to: 'HKG' },
    source,
  };
  const areaEdit = (day: { id: string; revision: number }, place: object | null) => ({
    ...dates,
    requestId: randomUUID(),
    edits: [{ date: start, expectedDay: { id: day.id, revision: day.revision }, place }],
  });
  const areaPick = (name = '曼谷', lat = 13.71, lon = 100.5) =>
    resolveLocation({ name, display_name: 'private address', lat, lon, country_code: 'TH' })!;

  const searchVenue = async (query = hotelQuery.query) =>
    searchItineraryPlacesResult.parse(
      await invoke(alice, 'search_itinerary_places', { ...hotelQuery, query })
    );
  const venueAppend = (place: object | null) => ({
    ...dates,
    requestId: randomUUID(),
    days: [
      {
        kind: 'append',
        date: start,
        expectedDay: null,
        dayTitle: 'Chengdu',
        activities: [{ title: 'Dinner', type: 'food', place }],
      },
    ],
  });
  function venueEdit(
    day: Awaited<ReturnType<typeof webDays>>[number],
    patch: object,
    extra: object[] = []
  ) {
    const [stop] = day.activities;
    return {
      ...dates,
      requestId: randomUUID(),
      edits: [
        {
          date: start,
          expectedDay: { id: day.id, revision: day.revision },
          changes: [
            {
              kind: 'update',
              activityId: stop.id,
              expectedActivityRevision: stop.revision,
              ...patch,
            },
            ...extra,
          ],
        },
      ],
    };
  }

  it('keeps both airport directory picks in a draft until it is reviewed, then reads the saved leg', async () => {
    await withProvider([], async (provider) => {
      const lookup = async (query: string) =>
        searchItineraryPlacesResult.parse(
          await invoke(alice, 'search_itinerary_places', { query, userInitiated: true })
        ).places[0];
      const origin = await lookup('TPE');
      const arrival = await lookup('香港機場');
      const request = {
        ...dates,
        requestId: randomUUID(),
        days: [
          {
            kind: 'append',
            date: start,
            expectedDay: null,
            dayTitle: 'Day 1',
            activities: [
              {
                type: 'flight',
                title: 'Flight',
                fromPlace: { id: origin.id },
                place: { id: arrival.id },
              },
            ],
          },
        ],
      };
      const proposed = await invoke(alice, 'propose_itinerary', request);
      const { draftId: id } = z
        .object({ draftId: z.string(), status: z.literal('pending') })
        .parse(proposed);
      expect(await webDays()).toHaveLength(0);
      await db.collection('placesearches').deleteMany({});
      const review = await itineraryReview(db, alice.actorId, id);
      expect(review!.places[arrival.id]).toMatchObject({ name: '香港國際機場', city: '香港' });
      const form = new FormData();
      for (const [key, value] of Object.entries({
        decision: 'apply',
        'dayTitle:0': 'Day 1',
        'title:0': 'Flight',
        'time:0': '08:00',
        'endTime:0': '09:45',
        'endDate:0': start,
        'location:0': '',
      }))
        form.set(key, value);
      const ref = {
        actorId: alice.actorId,
        tripId,
        id,
        operationId: review!.operationId,
        date: start,
      };
      expect(await decideItinerary(db, ref, form)).toBe('applied');
      expect((await webDays())[0].activities).toMatchObject([
        {
          from_location: { place: { id: 'iata:TPE', type: 'airport' } },
          location: { place: { id: 'iata:HKG', type: 'airport', countryCode: 'HK' } },
        },
      ]);
      const read = await invoke(alice, 'get_itinerary');
      expect(read).toMatchObject({
        days: [
          {
            activities: [
              {
                fromPlace: { id: 'iata:TPE' },
                place: { id: 'iata:HKG' },
              },
            ],
          },
        ],
      });
      expect(JSON.stringify(read)).not.toMatch(/pick_|"lat"|"lon"|display_name/);
      expect(provider).not.toHaveBeenCalled();
    });
  });

  it('binds each leg endpoint to a pick and round-trips both through append, edit, review and undo', async () => {
    await withProvider(
      [
        hotelPoint,
        {
          ...hotelPoint,
          name: '成都東站',
          type: 'station',
          category: 'railway',
          display_name: '成都東站, 成都市',
          osm_id: 777,
          lon: '104.14',
          lat: '30.63',
        },
      ],
      async (provider) => {
        const [origin, arrival] = (await searchVenue()).places;
        const fromPlace = { id: origin.id, branchConfirmed: true };
        const place = { id: arrival.id, branchConfirmed: true };
        const leg = { type: 'ground_transport', title: 'Taxi', fromPlace, place };
        const append = (a: object) => ({
          ...dates,
          requestId: randomUUID(),
          days: [
            { kind: 'append', date: start, expectedDay: null, dayTitle: 'Day 1', activities: [a] },
          ],
        });
        for (const bad of [
          { ...leg, place: undefined },
          { ...leg, type: 'food' },
          { ...leg, fromPlace: place },
          { ...leg, locationName: 'injected' },
        ]) {
          expect(await invoke(alice, 'propose_itinerary', append(bad))).toMatchObject({
            error: 'INVALID_ARGUMENTS',
          });
        }
        expect(
          await invoke(alice, 'update_itinerary', append({ ...leg, fromPlace: { id: origin.id } }))
        ).toMatchObject({ error: 'PLACE_CHOICE_REQUIRED' });
        expect(
          await invoke(
            alice,
            'propose_itinerary',
            append({ ...leg, fromPlace: { id: 'pick_' + 'z'.repeat(24) } })
          )
        ).toMatchObject({ error: 'PLACE_SELECTION_EXPIRED' });
        const req = append(leg);
        expect(await invoke(alice, 'update_itinerary', req)).toMatchObject({ status: 'applied' });
        const [day] = await webDays();
        const stored = day.activities[0];
        expect(stored).toMatchObject({
          from_location: { name: origin.name },
          location: { name: arrival.name },
        });
        const read = await invoke(alice, 'get_itinerary', {});
        expect(read).toMatchObject({
          days: [
            { activities: [{ fromPlace: { id: 'osm:way:512' }, place: { id: 'osm:way:777' } }] },
          ],
        });
        expect(JSON.stringify(read)).not.toMatch(/pick_|"lat"|"lon"|display_name|天府大道北段/);
        const proposal = await ticketReview(venueEdit(day, { fromPlace: place, place: fromPlace }));
        expect(Object.keys(proposal.review!.places).sort()).toEqual([origin.id, arrival.id].sort());
        proposal.form.set('fromPlace:0:0', origin.id);
        await db.collection('placesearches').deleteMany({});
        expect(await proposal.decide()).toBe('applied');
        const [changed] = await webDays();
        expect(changed.activities[0]).toMatchObject({
          from_location: stored.location,
          location: stored.from_location,
        });
        const before = await history(alice);
        expect(
          await invoke(
            alice,
            'edit_itinerary',
            venueEdit(changed, { locationName: '成都東站 -> 飯店' })
          )
        ).toMatchObject({ status: 'applied' });
        const cleared = (await webDays())[0].activities[0];
        expect(cleared).not.toHaveProperty('from_location');
        expect(cleared).toMatchObject({ location: null, location_name: '成都東站 → 飯店' });
        const entry = (await history(alice)).find(
          (row) => !before.some((old) => row.key === old.key)
        )!;
        await undoActivity(db, alice.actorId, entry);
        const restored = (await webDays())[0].activities[0];
        expect(restored.from_location).toEqual(changed.activities[0].from_location);
        expect(restored.location).toEqual(changed.activities[0].location);
        expect(JSON.stringify(restored)).not.toContain('pick_');
        expect(provider).toHaveBeenCalledTimes(1);
      }
    );
  });

  it('saves the selected hotel to an activity, preserves it on text-free edits and clears or undoes only the pin', async () => {
    await withProvider([wrongBranch, hotelPoint], async (provider) => {
      const { id } = (await searchVenue()).places[0];
      const input = venueAppend({ id });
      const send = () => invoke(alice, 'update_itinerary', input);
      const applied = await send();
      expect(applied).toMatchObject({ status: 'applied' });
      await db.collection('placesearches').deleteMany({});
      expect(await send()).toEqual(applied);
      expect(await invoke(alice, 'propose_itinerary', venueAppend({ id }))).toMatchObject({
        error: 'PLACE_SELECTION_EXPIRED',
      });
      const [day] = await webDays();
      expect(day.location).toBeNull();
      const expected = {
        name: hotelPoint.name,
        display_name: hotelPoint.display_name,
        lat: 30.58,
        lon: 104.06,
        place: { id: 'osm:way:512', countryCode: 'CN' },
      };
      expect(day.activities).toMatchObject([{ location: expected, location_name: '' }]);
      const stored = (await db.collection('itinerarydays').findOne({ trip }))!.activities[0];
      expect(stored.location).toMatchObject({
        ...expected,
        picker: { osm: 'way:512', kind: 'hotel', city: '成都市' },
      });
      expect(stored).not.toHaveProperty('place');
      expect(JSON.stringify(stored)).not.toContain('pick_');
      const read = await invoke(alice, 'get_itinerary');
      expect(read).toMatchObject({
        days: [
          { place: null, activities: [{ place: { id: 'osm:way:512', name: expect.any(String) } }] },
        ],
      });
      expect(JSON.stringify(read)).not.toMatch(/"lat"|"lon"|display_name|天府大道|pick_|picker/);
      expect(
        await invoke(alice, 'edit_itinerary', venueEdit(day, { title: 'Late dinner' }))
      ).toMatchObject({ status: 'applied' });
      const [renamed] = await webDays();
      expect(renamed.activities[0].location).toEqual(day.activities[0].location);
      const before = await history(alice);
      expect(
        await invoke(alice, 'edit_itinerary', venueEdit(renamed, { place: null }))
      ).toMatchObject({ status: 'applied' });
      expect((await webDays())[0].activities[0].location).toBeNull();
      const entry = (await history(alice)).find(
        (row) => !before.some((old) => old.key === row.key)
      )!;
      expect(await activityDetail(db, alice.actorId, entry)).toMatchObject({
        canUndo: true,
        changes: [{ field: 'pinRemoved' }],
      });
      await undoActivity(db, alice.actorId, entry);
      expect((await webDays())[0].activities[0].location).toEqual(day.activities[0].location);
      expect(provider).toHaveBeenCalledTimes(1);
    });
  });

  it('allows a reviewed venue selection to outlive the search and ignores injected address and pin fields', async () => {
    await withProvider(
      [
        hotelPoint,
        { ...hotelPoint, osm_id: 522, name: '成都二店', display_name: '成都二店, 成都市' },
      ],
      async (provider) => {
        const result = await searchVenue();
        expect(result.needsChoice).toBe(true);
        const [first, second] = result.places;
        const request = venueAppend({ id: second.id });
        expect(await invoke(alice, 'update_itinerary', request)).toMatchObject({
          error: 'PLACE_CHOICE_REQUIRED',
        });
        expect(await webDays()).toHaveLength(0);
        const proposed = await invoke(alice, 'propose_itinerary', request);
        const { draftId: id } = z
          .object({ draftId: z.string(), status: z.literal('pending') })
          .parse(proposed);
        expect(JSON.stringify(proposed)).not.toMatch(/pick_|成都二店/);
        await db.collection('placesearches').deleteMany({});
        const review = await itineraryReview(db, alice.actorId, id);
        expect(review!.places).toEqual({
          [second.id]: { name: second.name, city: second.city, address: second.address },
        });
        expect(await webDays()).toHaveLength(0);
        const form = new FormData();
        for (const [key, value] of Object.entries({
          decision: 'apply',
          'dayTitle:0': 'Day 1',
          'title:0': 'Stay',
          'time:0': '',
          'endTime:0': '',
          'endDate:0': '',
          'location:0': '北京',
          'place:0': first.id,
        }))
          form.set(key, value);
        const ref = {
          actorId: alice.actorId,
          tripId,
          id,
          operationId: review!.operationId,
          date: start,
        };
        expect(await decideItinerary(db, ref, form)).toBe('applied');
        expect((await webDays())[0].activities).toMatchObject([
          {
            title: 'Stay',
            location_name: '',
            location: {
              name: second.name,
              display_name: second.address,
              place: { id: 'osm:way:522' },
            },
          },
        ]);
        expect(provider).toHaveBeenCalledTimes(1);
      }
    );
  });

  it('requires a branch decision on direct batch appends, including when retrying after a proposal', async () => {
    await withProvider([hotelPoint, { ...hotelPoint, osm_id: 514, name: '成都分店' }], async () => {
      const { id } = (await searchVenue()).places[1];
      const batch = (confirmed: boolean) => ({
        ...dates,
        days: [
          {
            requestId: randomUUID(),
            date: start,
            dayTitle: 'Stay',
            expectedDay: null,
            activities: [
              {
                title: 'Stay',
                type: 'accommodation',
                place: { id, ...(confirmed && { branchConfirmed: true }) },
              },
            ],
          },
        ],
      });
      expect(await invoke(alice, 'propose_itinerary_batch', batch(false))).toMatchObject({
        results: [{ status: 'pending' }],
      });
      expect(await invoke(alice, 'append_itinerary_batch', batch(false))).toMatchObject({
        results: [{ error: 'PLACE_CHOICE_REQUIRED' }],
      });
      expect(await webDays()).toHaveLength(0);
      expect(await invoke(alice, 'append_itinerary_batch', batch(true))).toMatchObject({
        results: [{ status: 'applied' }],
      });
      expect((await webDays())[0].activities[0].location?.place?.id).toBe('osm:way:514');
    });
  });

  it('reviews restaurant replacements and attraction additions with one snapshot per chosen place', async () => {
    const restaurant = {
      ...hotelPoint,
      osm_id: 515,
      name: '成都小館',
      display_name: '成都小館, 成都市',
      type: 'restaurant',
      category: 'amenity',
    };
    const museum = {
      ...hotelPoint,
      osm_id: 516,
      name: '成都博物館',
      display_name: '成都博物館, 成都市',
      type: 'museum',
    };
    await withProvider([hotelPoint], async () => {
      const { id } = (await searchVenue()).places[0];
      await invoke(alice, 'update_itinerary', venueAppend({ id }));
    });
    await withProvider([restaurant, museum], async (provider) => {
      const [lunch, art] = (await searchVenue('成都')).places;
      const [day] = await webDays();
      const request = venueEdit(day, { place: { id: lunch.id } }, [
        { kind: 'add', title: 'Exhibition', type: 'sightseeing', place: { id: art.id } },
      ]);
      const { review, form, decide, status } = await ticketReview(request);
      expect(review?.days[0].proposal).toMatchObject({
        kind: 'batch',
        labels: [{ previousPlace: '成都市 · ' + hotelPoint.name }],
      });
      expect(Object.keys(review!.places)).toHaveLength(2);
      expect(JSON.stringify(review?.places)).not.toMatch(/lat|lon|picker|way:/);
      expect((await webDays())[0]).toEqual(day);
      form.set('title:0:1', 'Exhibition');
      form.set('place:0:0', art.id);
      form.set('locationName:0:0', '北京');
      await db.collection('placesearches').deleteMany({});
      expect(await decide()).toBe('applied');
      expect(await decide()).toBe('applied');
      expect(await status()).toMatchObject({ status: 'applied' });
      const [updated] = await webDays();
      expect(updated.activities).toMatchObject([
        {
          title: 'Dinner',
          location_name: '',
          location: {
            name: lunch.name,
            display_name: lunch.address,
            lat: 30.58,
            lon: 104.06,
            place: { id: 'osm:way:515' },
          },
        },
        {
          title: 'Exhibition',
          location_name: '',
          location: { name: art.name, display_name: art.address, place: { id: 'osm:way:516' } },
        },
      ]);
      expect(
        JSON.stringify((await db.collection('itinerarydays').findOne({ trip }))!.activities)
      ).not.toMatch(/pick_|branchConfirmed/);
      expect(provider).toHaveBeenCalledTimes(1);
    });
  });

  it('keeps venue changes versioned, reversible, private in history and subject to live pin consent', async () => {
    await withProvider([hotelPoint], async () => {
      const { id } = (await searchVenue()).places[0];
      await invoke(
        alice,
        'update_itinerary',
        ticketAppend({ type: 'accommodation', locationName: 'Lobby' })
      );
      const [day] = await webDays();
      const input = () => venueEdit(day, { place: { id } });
      const oldGrant = {
        ...alice,
        trips: alice.trips.map((t) => ({
          ...t,
          scopes: t.scopes.filter((s) => s !== 'itinerary:places:write'),
        })),
      };
      for (const [name, args] of [
        ['update_itinerary', venueAppend({ id })],
        ['propose_itinerary', venueAppend({ id })],
        ['edit_itinerary', input()],
        ['propose_itinerary_edits', input()],
        ['edit_itinerary', venueEdit(day, { place: null })],
      ] as const)
        expect(await invoke(oldGrant, name, args)).toMatchObject({ error: 'NOT_FOUND' });
      const stale = await ticketReview(input());
      const before = await history(alice);
      expect(await invoke(alice, 'edit_itinerary', input())).toMatchObject({ status: 'applied' });
      expect(await stale.decide()).toBe('conflict');
      const [saved] = await webDays();
      expect(saved.activities[0]).toMatchObject({
        location_name: '',
        location: { name: hotelPoint.name },
      });
      const entry = (await history(alice)).find(
        (row) => row.status === 'applied' && !before.some((old) => old.key === row.key)
      )!;
      const detail = await activityDetail(db, alice.actorId, entry);
      expect(detail).toMatchObject({
        canUndo: true,
        changes: expect.arrayContaining([expect.objectContaining({ field: 'pinChanged' })]),
      });
      expect(JSON.stringify(detail)).not.toMatch(/pick_|天府大道|30\.58|104\.06|way:512/);
      await undoActivity(db, alice.actorId, entry);
      const [restored] = await webDays();
      expect(restored.activities[0]).toMatchObject({ location_name: 'Lobby', location: null });
      const revoke = await ticketReview(venueEdit(restored, { place: { id } }));
      await db
        .collection<mongo.Document & { _id: string }>('mcpoauthgrants')
        .updateOne({ _id: alice.grantId }, { $set: { allTripScopes: oldGrant.trips[0].scopes } });
      expect(await revoke.status()).toMatchObject({ error: 'NOT_FOUND' });
      expect(await itineraryReview(db, alice.actorId, revoke.ref.id)).toBeNull();
      await expect(revoke.decide()).rejects.toMatchObject({ code: 'FORBIDDEN' });
      expect((await webDays())[0]).toEqual(restored);
    });
  });

  it('rejects place IDs mixed with text, coordinates, day IDs, or expired selections without changing any day', async () => {
    const id = 'pick_' + 'z'.repeat(24);
    for (const bad of [
      { id: 'osm:way:512' },
      { id, lat: 30, lon: 104 },
      { id, branchConfirmed: false },
      null,
    ]) {
      expect(await invoke(alice, 'update_itinerary', venueAppend(bad))).toMatchObject({
        error: 'INVALID_ARGUMENTS',
      });
    }
    expect(await invoke(alice, 'update_itinerary', venueAppend({ id }))).toMatchObject({
      error: 'PLACE_SELECTION_EXPIRED',
    });
    expect(
      await invoke(
        alice,
        'propose_itinerary',
        ticketAppend({ place: { id }, locationName: 'Wrong' })
      )
    ).toMatchObject({ error: 'INVALID_ARGUMENTS' });
    expect(await webDays()).toHaveLength(0);
    await invoke(alice, 'update_itinerary', ticketAppend({}));
    const [day] = await webDays();
    for (const patch of [
      { place: { id }, locationName: '' },
      { place: null, locationName: 'x' },
      { place: { id, lat: 30 } },
      { location: hotelPoint },
      { place: { id: 'iata:BKK' } },
    ]) {
      for (const name of ['edit_itinerary', 'propose_itinerary_edits'])
        expect(await invoke(alice, name, venueEdit(day, patch))).toMatchObject({
          error: 'INVALID_ARGUMENTS',
        });
    }
    expect(await invoke(alice, 'edit_itinerary', areaEdit(day, { id }))).toMatchObject({
      error: 'INVALID_ARGUMENTS',
    });
    expect((await webDays())[0]).toEqual(day);
  });

  it('shows the arrival day of a red-eye and both ends of an unconnected change before confirming', async () => {
    const first = {
      date: start,
      expectedDay: null,
      dayTitle: 'Depart',
      place: { id: 'ne:1159150461' },
    };
    const second = { date: end, expectedDay: null, dayTitle: 'Arrive', place: { id: 'jp:20212' } };
    const request = (a: object, b: object) => ({
      ...dates,
      requestId: randomUUID(),
      edits: [a, b],
    });
    const gap = await ticketReview(request(first, second));
    const issues = gap.review!.days[0].routeIssues;
    expect(issues).toMatchObject([
      { kind: 'missing', fromDay: 1, day: 2, from: { name: '臺中市' }, to: { name: '大町市' } },
    ]);
    const flight = {
      kind: 'add',
      type: 'flight',
      title: 'Night flight',
      locationName: 'TPE → NGO',
      time: '22:30',
      endTime: '02:00',
      endDayOffset: 1,
    };
    const arrival = await ticketReview(
      request({ ...first, place: undefined, changes: [flight] }, second)
    );
    expect(arrival.review!.days[0].routeIssues).toMatchObject([
      {
        kind: 'arrival',
        day: 2,
        title: 'Night flight',
        from: { name: '名古屋中部國際機場' },
        to: { name: '大町市' },
      },
    ]);
    expect(JSON.stringify(await arrival.status())).not.toMatch(
      /Night flight|大町|名古屋|routeIssues/
    );
    expect(await webDays()).toHaveLength(0);
    const connected = await ticketReview(
      request(
        { ...first, place: undefined, changes: [flight] },
        {
          ...second,
          changes: [
            {
              kind: 'add',
              type: 'ground_transport',
              title: 'Onward',
              locationName: 'NGO → 大町市',
              time: '04:00',
            },
          ],
        }
      )
    );
    expect(connected.review!.days[0].routeIssues).toEqual([]);
  });

  it('uses the trip end date and witnessed origin when previewing a final return in a draft', async () => {
    const segment = (date: string, locationName: string) => ({
      date,
      expectedDay: null,
      dayTitle: 'Travel day',
      place: { id: 'ne:1159149959' },
      changes: [{ kind: 'add', type: 'flight', title: 'Travel', time: '13:30', locationName }],
    });
    const preview = async (arrival: string) => {
      const draft = await ticketReview({
        ...dates,
        requestId: randomUUID(),
        edits: [segment(start, 'TPE → NGO'), segment(end, 'NGO → ' + arrival)],
      });
      return draft.review!.days[0].routeIssues;
    };
    expect(await preview('TPE')).toEqual([]);
    const issues = await preview('HKG');
    expect(issues).toMatchObject([{ day: 2, kind: 'arrival', from: { name: '香港國際機場' } }]);
    expect(issues[0]).not.toHaveProperty('fingerprint');
    expect(await webDays()).toHaveLength(0);
  });

  it('rejects combined, missing or partial legs on direct writes and validates the edited review a second time', async () => {
    const proposal = (locationName?: string) => ({
      ...dates,
      requestId: randomUUID(),
      days: [
        {
          kind: 'append',
          date: start,
          expectedDay: null,
          dayTitle: 'Connections',
          activities: [{ type: 'flight', title: 'Outbound', locationName }],
        },
      ],
    });
    for (const text of [undefined, 'HKG', 'TPE → HKG → CTU', 'TPE → TPE']) {
      expect(await invoke(alice, 'update_itinerary', proposal(text))).toMatchObject({
        error: 'TRANSPORT_DETAILS_REQUIRED',
      });
    }
    const submitted = await invoke(alice, 'propose_itinerary', proposal('TPE → HKG → CTU'));
    const id = z.object({ draftId: z.string() }).parse(submitted).draftId;
    const review = (await itineraryReview(db, alice.actorId, id))!;
    expect(review.days[0].routeIssues).toMatchObject([
      { kind: 'multiple', day: 1, title: 'Outbound' },
    ]);
    const form = new FormData();
    for (const [key, value] of Object.entries({
      decision: 'apply',
      'dayTitle:0': 'Connections',
      'title:0': 'Outbound',
      'location:0': 'TPE → HKG → CTU',
      'time:0': '',
      'endTime:0': '',
      'endDate:0': '',
    }))
      form.set(key, value);
    const decide = () =>
      decideItinerary(
        db,
        { actorId: alice.actorId, id, tripId, operationId: review.operationId, date: start },
        form
      );
    expect(await decide()).toBe('routeInvalid');
    expect(await webDays()).toHaveLength(0);
    form.set('location:0', 'tpe-hkg');
    expect(await decide()).toBe('applied');
    expect((await webDays())[0].activities[0].location_name).toBe('TPE → HKG');
  });

  it('reads unmigrated airport and district IDs, flags an invalid replacement and accepts a city', async () => {
    await invoke(alice, 'update_itinerary', ticketAppend({}));
    const airport = {
      name: 'Sisa Chorakhe Yai',
      country_code: 'TH',
      lat: 13.681,
      lon: 100.747,
      display_name: '素万那普国际机场, Sisa Chorakhe Yai, private address',
      placeReview: 'unresolved',
      placeBackfill: 'old',
    };
    const district = {
      name: '香港',
      country_code: 'CN',
      lat: 22.39,
      lon: 114.19,
      display_name: '沙田區, 香港, private address',
      placeReview: 'ambiguous',
    };
    const destination = {
      name: '曼谷',
      display_name: 'Bangkok',
      country_code: 'TH',
      lat: 13.71,
      lon: 100.5,
    };
    await db
      .collection('trips')
      .updateOne({ _id: trip }, { $set: { destinationLocation: destination } });
    await db.collection('itinerarydays').updateOne(
      { trip },
      {
        $set: {
          location: airport,
          'activities.0.location': district,
        },
      }
    );
    const [day] = await webDays();
    expect(day.location?.place?.id).toBe('iata:BKK');
    const before = await invoke(alice, 'get_itinerary', { placeQuery: 'Sha Tin' });
    expect(before).toMatchObject({
      destinationPlace: { id: 'ne:1159151509', name: '曼谷' },
      placeMatches: [
        {
          id: 'hk:sha-tin',
          name: '沙田',
          type: 'district',
          countryCode: 'HK',
          city: { id: 'ne:1159151629', name: '香港' },
        },
        { id: 'ne:1159151629', name: '香港', type: 'city', countryCode: 'HK' },
      ],
      days: [
        {
          place: { id: day.location!.place!.id, name: '素萬那普國際機場' },
          activities: [{ place: { id: 'hk:sha-tin' } }, {}],
        },
      ],
    });
    expect(JSON.stringify(before)).not.toMatch(
      /"(lat|lon)":|private|display_name|placeNeedsReview|placeReview|placeBackfill|picker/
    );
    expect(
      await invoke(alice, 'get_itinerary', {
        today: start,
        localTime: '08:00',
        includePlaceCoordinates: true,
      })
    ).toMatchObject({
      days: [{ place: { id: 'iata:BKK', lat: airport.lat, lon: airport.lon } }],
    });
    expect(await invoke(alice, 'edit_itinerary', areaEdit(day, { id: 'iata:BKK' }))).toMatchObject({
      error: 'NO_CHANGES',
    });
    const request = areaEdit(day, { id: 'hk:sha-tin' });
    expect(await invoke(bob, 'edit_itinerary', request)).toMatchObject({ error: 'NOT_FOUND' });
    const { review, decide } = await ticketReview(request);
    expect(review?.days[0].proposal).toMatchObject({
      areas: [
        {
          before: expect.stringContaining('素萬那普國際機場'),
          after: expect.stringContaining('沙田'),
        },
      ],
    });
    expect((await db.collection('itinerarydays').findOne({ trip }))!.location).toEqual(airport);
    expect(review?.days[0]).toMatchObject({
      invalidArea: true,
      routeIssues: expect.arrayContaining([
        expect.objectContaining({
          kind: 'area',
          day: 1,
          from: expect.objectContaining({ name: '沙田' }),
        }),
      ]),
    });
    expect(await decide()).toBe('routeInvalid');
    expect(
      await invoke(alice, 'edit_itinerary', { ...request, requestId: randomUUID() })
    ).toMatchObject({ error: 'INVALID_DAY_PLACE' });
    expect((await db.collection('itinerarydays').findOne({ trip }))!.location).toEqual(airport);
    // Select the separately offered city, leaving the district on the activity.
    const city = z.object({ placeMatches: z.array(z.object({ id: z.string() })) }).parse(before)
      .placeMatches[1];
    expect(
      await invoke(alice, 'edit_itinerary', areaEdit((await webDays())[0], city))
    ).toMatchObject({ status: 'applied' });
    expect(await invoke(alice, 'get_itinerary', {})).toMatchObject({
      days: [
        { place: { id: city.id, name: '香港' }, activities: [{ place: { id: 'hk:sha-tin' } }, {}] },
      ],
    });
    expect(
      await invoke(alice, 'edit_itinerary', areaEdit((await webDays())[0], { id: 'ne:1159151509' }))
    ).toMatchObject({ status: 'applied' });
    expect(await invoke(alice, 'get_itinerary', { includePlaceCoordinates: true })).toMatchObject({
      days: [{ place: { id: 'ne:1159151509', lat: destination.lat, lon: destination.lon } }],
    });
  });

  it('distinguishes unresolved stops from missing days and keeps a confirmed POI off day.place', async () => {
    await invoke(alice, 'update_itinerary', ticketAppend({}));
    const point = {
      name: 'Old pier',
      display_name: 'Old pier',
      country_code: 'TH',
      lat: 13.71,
      lon: 100.5,
    };
    const candidate = memberPlace(point);
    if (!candidate.placeReview) throw Error('expected an unlisted pin');
    const { fingerprint, choices } = candidate.reviewInfo;
    const placeId = choices[0].id;
    await db
      .collection('itinerarydays')
      .updateOne({ trip }, { $set: { location: point, 'activities.0.location': point } });
    const initial = await invoke(alice, 'get_itinerary', { placeQuery: 'Old pier' });
    expect(initial).toMatchObject({
      days: [{ place: null, placeNeedsReview: true }],
      placeMatches: [],
    });
    expect(JSON.stringify(initial)).not.toContain(fingerprint);
    const [day] = await webDays();
    expect(await invoke(alice, 'edit_itinerary', areaEdit(day, { id: placeId }))).toMatchObject({
      error: 'INVALID_ARGUMENTS',
    });
    await confirmTripPlaces(db, alice.actorId, tripId, [
      { target: day.id + ':' + day.revision + ':1', fingerprint, placeId },
    ]);
    const result = await invoke(alice, 'get_itinerary', {
      placeQuery: 'Old pier',
      includePlaceCoordinates: true,
    });
    expect(result).toMatchObject({
      days: [{ place: null, placeNeedsReview: true, activities: [{ place: { id: placeId } }, {}] }],
      placeMatches: [{ id: placeId, name: 'Old pier' }],
    });
    expect(JSON.stringify(result)).not.toMatch(/"(lat|lon)":|fingerprint|reviewInfo|choices/);
    const [updated] = await webDays();
    expect(await invoke(alice, 'edit_itinerary', areaEdit(updated, { id: placeId }))).toMatchObject(
      { error: 'INVALID_DAY_PLACE' }
    );
    const review = await ticketReview(areaEdit(updated, { id: placeId }));
    expect(review.review?.days[0].routeIssues).toContainEqual(
      expect.objectContaining({
        kind: 'area',
        day: 1,
        from: expect.objectContaining({ name: 'Old pier' }),
      })
    );
    expect(await review.decide()).toBe('routeInvalid');
    expect((await webDays())[0]).toEqual(updated);
    const removal = await ticketReview(areaEdit((await webDays())[0], null));
    expect(await removal.decide()).toBe('applied');
    const empty = await invoke(alice, 'get_itinerary');
    expect(empty).toMatchObject({ days: [{ place: null }] });
    expect(JSON.stringify(empty)).not.toContain('placeNeedsReview');
  });

  it('reviews one day area, applies exactly once and carries borrowed photo locations through clear and undo', async () => {
    const destination = areaPick();
    const airport = areaPick('素万那普国际机场', 13.69, 100.75);
    await db
      .collection('trips')
      .updateOne({ _id: trip }, { $set: { destinationLocation: destination } });
    await invoke(alice, 'update_itinerary', ticketAppend({}));
    const [day] = await webDays();
    const dayId = new mongo.ObjectId(day.id);
    await db
      .collection('itinerarydays')
      .updateOne(
        { _id: dayId },
        { $set: { 'activities.0.location': airport, 'activities.0.note': 'private note' } }
      );
    const pinned = { source: 'manual', lat: 10, lon: 20 },
      gps = { source: 'exif', lat: 11, lon: 21 };
    await db
      .collection('photos')
      .insertMany(
        [null, pinned, gps].map((location, idx) => ({ trip, itineraryDay: dayId, location, idx }))
      );
    const photos = async () =>
      (await db.collection('photos').find({ trip }).sort({ idx: 1 }).toArray()).map(
        (p) => p.location
      );
    const read = () => invoke(alice, 'get_itinerary');
    const initial = await read();
    expect(initial).toMatchObject({
      destinationPlace: { id: destination.place!.id, name: '曼谷' },
      days: [
        { place: null, activities: [{ place: { id: 'iata:BKK', name: '素萬那普國際機場' } }, {}] },
      ],
    });
    expect(JSON.stringify(initial)).not.toMatch(/private|picker|display_name/);
    const request = areaEdit(day, { id: destination.place!.id });
    const { review, ref, form, decide } = await ticketReview(request);
    expect(review?.days[0].proposal).toMatchObject({
      areas: [
        {
          before: null,
          after: expect.stringContaining('曼谷'),
          target: { lat: 13.71, lon: 100.5 },
        },
      ],
    });
    expect(await itineraryReview(db, bob.actorId, ref.id)).toBeNull();
    expect((await webDays())[0].location).toBeNull();
    // Editing a form parameter cannot replace the reviewed, server-resolved pick.
    form.set('place:0', 'iata:BKK');
    expect(await decide()).toBe('applied');
    expect(await decide()).toBe('applied');
    expect(await photos()).toEqual([{ source: 'itinerary', lat: 13.71, lon: 100.5 }, pinned, gps]);
    const [saved] = await webDays();
    expect(saved.revision).toBe(day.revision + 1);
    expect(saved.location?.place).toMatchObject({ name: '曼谷', countryCode: 'TH' });
    const limited = await read();
    expect(limited).toMatchObject({
      days: [{ place: { id: destination.place!.id, name: '曼谷' } }],
    });
    expect(JSON.stringify(limited)).not.toMatch(/"(lat|lon)":/);
    const precise = { includePlaceCoordinates: true };
    const oldGrant = {
      ...alice,
      trips: alice.trips.map((t) => ({
        ...t,
        scopes: t.scopes.filter((s) => s !== 'itinerary:places:read'),
      })),
    };
    expect(await invoke(oldGrant, 'get_itinerary', precise)).toMatchObject({ error: 'NOT_FOUND' });
    const selected = await invoke(alice, 'get_itinerary', precise);
    expect(selected).toMatchObject({
      days: [
        {
          place: {
            id: destination.place!.id,
            name: '曼谷',
            level: 'city',
            countryCode: 'TH',
            admin1: { id: 'admin:TH-10' },
            lat: 13.71,
            lon: 100.5,
          },
        },
      ],
    });
    expect(JSON.stringify(selected)).not.toMatch(/private|picker|display_name/);
    expect(
      await invoke(alice, 'edit_itinerary', areaEdit(saved, { id: destination.place!.id }))
    ).toMatchObject({ error: 'NO_CHANGES' });
    const before = await history(alice);
    const clear = areaEdit(saved, null);
    const result = await invoke(alice, 'edit_itinerary', clear);
    expect(result).toMatchObject({ status: 'applied' });
    expect(await invoke(alice, 'edit_itinerary', clear)).toEqual(result);
    expect(await read()).toMatchObject({ days: [{ place: null }] });
    expect(await photos()).toEqual([null, pinned, gps]);
    const entry = (await history(alice)).find((row) => !before.some((old) => old.key === row.key))!;
    expect(await activityDetail(db, alice.actorId, entry)).toMatchObject({
      canUndo: true,
      changes: [{ field: 'dayPlace', after: null }],
    });
    await undoActivity(db, alice.actorId, entry);
    expect(await photos()).toEqual([{ source: 'itinerary', lat: 13.71, lon: 100.5 }, pinned, gps]);
    const [restored] = await webDays();
    expect(restored.location).toEqual(saved.location);
    expect(restored.revision).toBe(saved.revision + 2);
    expect(restored.activities[0].note).toBe('private note');
    expect(
      await invoke(alice, 'edit_itinerary', areaEdit(restored, { id: 'iata:BKK' }))
    ).toMatchObject({ error: 'INVALID_DAY_PLACE' });
    const airportDraft = await ticketReview(areaEdit(restored, { id: 'iata:BKK' }));
    expect(airportDraft.review?.days[0]).toMatchObject({
      invalidArea: true,
      routeIssues: expect.arrayContaining([
        expect.objectContaining({
          kind: 'area',
          day: 1,
          from: expect.objectContaining({ name: '素萬那普國際機場' }),
        }),
      ]),
    });
    expect(await airportDraft.decide()).toBe('routeInvalid');
    expect(await photos()).toEqual([{ source: 'itinerary', lat: 13.71, lon: 100.5 }, pinned, gps]);
    const proposal = await ticketReview(areaEdit((await webDays())[0], null));
    expect(proposal.review?.days[0].proposal).toMatchObject({
      areas: [{ before: expect.stringContaining('曼谷'), after: null }],
    });
    expect(await proposal.decide()).toBe('applied');
    expect(await photos()).toEqual([null, pinned, gps]);
  });

  it('lists qualified towns, bays and districts but only assigns municipalities in day reviews and authorized edits', async () => {
    await invoke(alice, 'update_itinerary', ticketAppend({}));
    for (const [placeQuery, id, name, region] of [
      ['東港', 'tw:10013030', '東港鎮', 'TW-PIF'],
      ['Dapeng Bay', 'tw:dapeng-bay', '大鵬灣', 'TW-PIF'],
      ['裡磐梯', 'jp:urabandai', '裏磐梯', 'JP-07'],
      ['北塩原村', 'jp:07402', '北鹽原村', 'JP-07'],
    ]) {
      const result = await invoke(alice, 'get_itinerary', {
        placeQuery,
        includePlaceCoordinates: true,
      });
      const { placeMatches } = z
        .object({ placeMatches: z.array(z.record(z.string(), z.unknown())) })
        .parse(result);
      const match = { id, name, admin1: { id: 'admin:' + region } };
      expect(placeMatches).toMatchObject([match]);
      expect(JSON.stringify(placeMatches)).not.toMatch(/"(lat|lon|display_name|picker)":/);
      const [before] = await webDays();
      const edit = areaEdit(before, { id: placeMatches[0].id });
      if (id === 'jp:urabandai' || id === 'tw:dapeng-bay') {
        expect(await invoke(alice, 'edit_itinerary', edit)).toMatchObject({
          error: 'INVALID_DAY_PLACE',
        });
        expect((await webDays())[0]).toEqual(before);
        continue;
      }
      if (id === 'tw:10013030') {
        const { review, decide } = await ticketReview(edit);
        expect(review?.days[0].proposal).toMatchObject({
          areas: [{ before: null, after: 'TW · 屏東縣 · 東港鎮', target: match }],
        });
        expect(await webDays()).toEqual([before]);
        expect(await decide()).toBe('applied');
      } else {
        expect(await invoke(alice, 'edit_itinerary', edit)).toMatchObject({ status: 'applied' });
      }
      const [after] = await webDays();
      expect(after.location?.place).toMatchObject(match);
      expect(after.activities).toEqual(before.activities);
      const read = await invoke(alice, 'get_itinerary');
      expect(read).toMatchObject({ days: [{ place: match }] });
      expect(JSON.stringify(read)).not.toMatch(/"(lat|lon|display_name|picker)":/);
    }
  });

  it('can set a future day from a catalogue search but rejects raw coordinates, names and foreign pins', async () => {
    const matches = await invoke(alice, 'get_itinerary', { placeQuery: 'Bangkok' });
    const { id } = z
      .object({ placeMatches: z.array(z.object({ id: z.string(), name: z.literal('曼谷') })) })
      .parse(matches).placeMatches[0];
    const make = (place: object) => ({
      ...dates,
      requestId: randomUUID(),
      edits: [{ expectedDay: null, date: start, dayTitle: 'Summer', place }],
    });
    const foreign = areaPick('素万那普国际机场', 13.69, 100.75);
    await db
      .collection('itinerarydays')
      .insertOne({ trip: oid(), dayNumber: 1, location: foreign });
    for (const place of [
      { name: '曼谷' },
      { id, lat: 1, lon: 2 },
      { id: 'iata:BKK' },
      { id: 'osm:node:1234' },
    ]) {
      expect(await invoke(alice, 'edit_itinerary', make(place))).toMatchObject({
        error: 'INVALID_ARGUMENTS',
      });
    }
    expect(await webDays()).toHaveLength(0);
    expect(await invoke(alice, 'edit_itinerary', make({ id }))).toMatchObject({
      status: 'applied',
    });
    const [day] = await webDays();
    expect(day.location?.place?.id).toBe(id);
    const update = {
      ...dates,
      requestId: randomUUID(),
      edits: [
        { date: start, expectedDay: { id: day.id, revision: day.revision }, dayTitle: 'New title' },
      ],
    };
    expect(await invoke(alice, 'edit_itinerary', update)).toMatchObject({ status: 'applied' });
    expect((await webDays())[0].location).toEqual(day.location);
    expect(await invoke(alice, 'edit_itinerary', areaEdit(day, null))).toMatchObject({
      error: 'RESOURCE_CHANGED',
    });
    expect((await webDays())[0].location).toEqual(day.location);
  });

  it('does not apply a different pick with the same city ID after review or a role downgrade', async () => {
    const destination = areaPick();
    const trips = db.collection('trips');
    await trips.updateOne({ _id: trip }, { $set: { destinationLocation: destination } });
    await invoke(alice, 'update_itinerary', ticketAppend({}));
    const [day] = await webDays();
    const input = () => areaEdit(day, { id: destination.place!.id });
    const moved = await ticketReview(input());
    const replacement = areaPick('曼谷', 13.76, 100.55);
    expect(replacement.place!.id).toBe(destination.place!.id);
    await trips.updateOne({ _id: trip }, { $set: { destinationLocation: replacement } });
    expect(await moved.decide()).toBe('conflict');
    expect((await webDays())[0].location).toBeNull();
    const revoked = await ticketReview(input());
    await trips.updateOne({ _id: trip }, { $set: { 'members.0.role': 'member' } });
    expect(await itineraryReview(db, alice.actorId, revoked.ref.id)).toBeNull();
    await expect(revoked.decide()).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect((await db.collection('itinerarydays').findOne({ trip }))?.location ?? null).toBeNull();
  });

  it('applies only reviewed ticket fields and keeps the code, files and private fields out of MCP replies', async () => {
    const uploadId = await uploadTicket();
    await invoke(
      alice,
      'update_itinerary',
      ticketAppend({ confirmationCode: 'Q2XZ91', uploadIds: [uploadId] })
    );
    const day = await readTickets();
    const input = ticketChange(day, { ticketDetails: suggestion });
    expect(await invoke(alice, 'edit_itinerary', input)).toMatchObject({
      error: 'REVIEW_REQUIRED',
    });
    const { review, form, decide, status } = await ticketReview(input);
    expect(review?.days[0].proposal).toMatchObject({
      edits: [{ changes: [{ ticketDetails: suggestion }] }],
    });
    expect(await decide()).toBe('invalid');
    form.set('takeTicket:0:0:flightNumber', 'on');
    form.set('ticketValue:0:0:flightNumber', 'not a number');
    expect(await decide()).toBe('invalid');
    form.set('ticketValue:0:0:flightNumber', 'CX489');
    form.set('takeTicket:0:0:gate', 'on');
    // A short gate like B5 can occur in an opaque base64url draft ID.
    const gate = 'B5 North';
    form.set('ticketValue:0:0:gate', gate);
    form.set('takeTicket:0:0:seat', 'on');
    form.set('ticketValue:0:0:seat', '12A');
    form.set('ticketValue:0:0:to', 'HKG');
    expect((await webDays())[0].activities[0].ticket_details).toBeUndefined();
    expect(await decide()).toBe('applied');
    expect(await decide()).toBe('applied');
    const details = {
      kind: 'flight',
      fields: { flightNumber: 'CX489', gate },
      sources: [{ ...source, date: start, fields: ['flightNumber'] }],
    };
    const saved = (await webDays())[0].activities[0];
    expect(saved.confirmation_code).toBe('Q2XZ91');
    expect(saved.ticket_details).toEqual(details);
    const after = await readTickets();
    expect(after.activities[0].attachments).toEqual(day.activities[0].attachments);
    expect(after.activities[0].revision).toBe(day.activities[0].revision + 1);
    const list = await withLedgerV2(() => mobileTickets(alice.actorId, tripId));
    expect(list).toMatchObject({ canSuggest: true, items: [{ ticketDetails: details }] });
    const next = await ticketReview(
      ticketChange(after, { ticketDetails: { ...suggestion, fields: { gate: 'NEW' } } })
    );
    expect(JSON.stringify(next.review?.days)).toContain(gate);
    expect(JSON.stringify(next.review?.days)).not.toMatch(/CX489|Q2XZ91/);
    const result = await status();
    expect(result).toMatchObject({ status: 'applied' });
    expect(await invoke(alice, 'propose_itinerary_edits', input)).toMatchObject(result);
    const replies = JSON.stringify([
      await invoke(alice, 'get_itinerary'),
      result,
      await history(alice),
    ]);
    expect(replies).not.toMatch(/ticketDetails|ticketFields|"gate":|CX489|air\.example|Q2XZ91/);
    expect(replies).not.toContain(gate);
  });

  it.each([
    ['rail', 'ground_transport', 'fromStation', 'North', 'seat', '7A'],
    ['attraction', 'sightseeing', 'entrance', 'East', 'entrySlot', '14:00–15:00'],
    ['restaurant', 'food', 'restaurantName', 'Cafe', 'seating', 'Patio'],
  ])(
    'reviews public %s facts and preserves the private order on both clients',
    async (kind, type, key, value, term, booked) => {
      await invoke(
        alice,
        'update_itinerary',
        ticketAppend({ title: 'Visit', type, confirmationCode: 'Q2XZ91' })
      );
      const day = await readTickets();
      const current = { kind, fields: { [term]: booked } };
      await db
        .collection('itinerarydays')
        .updateOne(
          { trip, 'activities._id': new mongo.ObjectId(day.activities[0].id) },
          { $set: { 'activities.$.ticketDetails': current } }
        );
      const change = (fields: object) =>
        ticketChange(day, { ticketDetails: { kind, fields, source } });
      expect(
        await invoke(alice, 'propose_itinerary_edits', change({ [term]: booked }))
      ).toMatchObject({ error: 'INVALID_ARGUMENTS' });
      const input = change({ [key]: value });
      expect(await invoke(alice, 'edit_itinerary', input)).toMatchObject({
        error: 'REVIEW_REQUIRED',
      });
      const { form, decide, status } = await ticketReview(input);
      expect((await webDays())[0].activities[0].ticket_details).toEqual(current);
      form.set('takeTicket:0:0:' + key, 'on');
      form.set('ticketValue:0:0:' + key, value);
      form.set('takeTicket:0:0:' + term, 'on');
      form.set('ticketValue:0:0:' + term, 'changed');
      expect(await decide()).toBe('applied');
      const expected = {
        kind,
        fields: { [term]: booked, [key]: value },
        sources: [{ ...source, date: start, fields: [key] }],
      };
      expect((await webDays())[0].activities[0].ticket_details).toEqual(expected);
      const url = new URL('https://test.example/tickets?ticketKinds=' + kind);
      expect(await withLedgerV2(() => mobileTickets(alice.actorId, tripId, url))).toMatchObject({
        items: [{ confirmationCode: 'Q2XZ91', ticketDetails: expected }],
      });
      const legacy = await withLedgerV2(() => mobileTickets(alice.actorId, tripId));
      expect(legacy).toMatchObject({ items: [{ confirmationCode: 'Q2XZ91' }] });
      expect(JSON.stringify(legacy)).not.toContain('ticketDetails');
      const replies = JSON.stringify([
        await invoke(alice, 'get_itinerary'),
        await status(),
        await history(alice),
      ]);
      expect(replies).not.toMatch(/ticketDetails|ticketFields|air\.example|Q2XZ91/);
    }
  );

  it('rejects booking terms, labelled PNRs and unsafe or future lookup metadata', async () => {
    await invoke(alice, 'update_itinerary', ticketAppend({}));
    const day = await readTickets();
    const propose = (patch: object) =>
      invoke(
        alice,
        'propose_itinerary_edits',
        ticketChange(day, { ticketDetails: { ...suggestion, ...patch } })
      );
    for (const patch of [
      { fields: { seat: '12A' } },
      { fields: { room: 'Twin' } },
      { fields: {} },
      { source: { ...source, url: 'https://air.example/status?pnr=ABC123' } },
      { source: { ...source, checkedAt: '2099-01-01T10:00:00Z' } },
    ])
      expect(await propose(patch)).toMatchObject({ error: 'INVALID_ARGUMENTS' });
    expect(await propose({ fields: { gate: 'PNR: Q2XZ91' } })).toMatchObject({
      error: 'CONFIRMATION_CODE_IN_TEXT',
    });
    for (const label of ['兌換碼', '兑换码', 'Redemption code', '引換コード']) {
      expect(
        await propose({ kind: 'attraction', fields: { admissionRules: label + '：ABCD123' } })
      ).toMatchObject({
        error: 'CONFIRMATION_CODE_IN_TEXT',
      });
    }
    expect(await readTickets()).toEqual(day);
  });

  it('does not apply stale ticket fields after admin removal or a concurrent itinerary edit', async () => {
    await invoke(alice, 'update_itinerary', ticketAppend({}));
    const day = await readTickets();
    const { form, decide, ref } = await ticketReview(
      ticketChange(day, { ticketDetails: suggestion })
    );
    form.set('takeTicket:0:0:gate', 'on');
    form.set('ticketValue:0:0:gate', 'B4');
    await db.collection('trips').updateOne({ _id: trip }, { $set: { 'members.0.role': 'member' } });
    expect(await itineraryReview(db, alice.actorId, ref.id)).toBeNull();
    await expect(decide()).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await db.collection('trips').updateOne({ _id: trip }, { $set: { 'members.0.role': 'admin' } });
    expect(
      await invoke(alice, 'edit_itinerary', ticketChange(day, { title: 'Rebooked' }))
    ).toMatchObject({ status: 'applied' });
    expect(await decide()).toBe('conflict');
    expect((await webDays())[0].activities[0].ticket_details).toBeUndefined();
  });

  it('binds an applied upload to its activity and protects codes, filenames and ticket handles across grants', async () => {
    const uploadId = await uploadTicket();
    const request = ticketAppend({ confirmationCode: 'Q2XZ91', uploadIds: [uploadId] });
    const submit = () => invoke(alice, 'update_itinerary', request);
    const response = await submit();
    expect(response).toMatchObject({ status: 'applied' });
    expect(await submit()).toEqual(response);
    const day = await readTickets();
    const flight = day.activities[0];
    const [file] = flight.attachments;
    expect(file).toMatchObject({
      fileName: expect.stringMatching(/^ticket-[\w-]{8}\.pdf$/),
      contentType: 'application/pdf',
      size: 128,
      uploadedAt: expect.any(String),
    });
    expect(day.activities[1].attachments).toEqual([]);
    expect(response).toMatchObject({
      ticketReceipts: [{ uploadId, activityId: flight.id, attachmentId: file.id }],
    });
    const plain = await invoke(alice, 'get_itinerary');
    expect(JSON.stringify(plain)).not.toMatch(
      /attachments|ConfirmationCode|confirmationCode|Q2XZ91/
    );
    const detailed = await invoke(alice, 'get_itinerary', {
      includeAttachments: true,
      includeConfirmationStatus: true,
    });
    expect(detailed).toMatchObject({
      days: [{ activities: [{ hasConfirmationCode: true }, { hasConfirmationCode: false }] }],
    });
    expect(JSON.stringify([response, detailed, await history(alice)])).not.toMatch(
      /Q2XZ91|private-booking|itinerary\/|storage\.invalid|uploadedBy/
    );
    expect((await webDays())[0].activities[0].confirmation_code).toBe('Q2XZ91');
    const stored = await db.collection('mcpitinerarydrafts').findOne({ tripId });
    expect(JSON.stringify(stored?.proposal)).not.toContain('Q2XZ91');
    expect((await readTickets(bob)).activities[0].attachments[0].id).not.toBe(file.id);
    expect(await invoke(bob, 'get_itinerary', { includeConfirmationStatus: true })).toMatchObject({
      error: 'NOT_FOUND',
    });
    const withoutTickets: OAuthGrant = {
      ...alice,
      trips: [
        {
          tripId,
          scopes: alice.trips[0].scopes.filter((s) => !s.startsWith('itinerary:attachments:')),
        },
      ],
    };
    expect(
      await invoke(withoutTickets, 'get_itinerary', { includeAttachments: true })
    ).toMatchObject({ error: 'NOT_FOUND' });
    expect(await invoke(withoutTickets, 'update_itinerary', request)).toEqual({
      status: 'applied',
      tripId,
      requestId: request.requestId,
    });
    expect(
      await invoke(
        alice,
        'edit_itinerary',
        ticketChange(day, { note: '訂位代碼 PNR：Q2XZ91，座位 12A' })
      )
    ).toMatchObject({ error: 'CONFIRMATION_CODE_IN_TEXT' });
    expect(
      await invoke(alice, 'edit_itinerary', ticketChange(day, { note: 'Seat 12A' }))
    ).toMatchObject({ status: 'applied' });
    expect((await webDays())[0].activities[0].confirmation_code).toBe('Q2XZ91');
    expect((await readTickets()).activities[0].attachments).toEqual([file]);
  });

  it('requires review to replace selected tickets, rolls back the entire change and replays the same receipt', async () => {
    const old = await uploadTicket();
    expect(
      await invoke(
        alice,
        'update_itinerary',
        ticketAppend({ uploadIds: [old], confirmationCode: 'BOOK01' })
      )
    ).toMatchObject({ status: 'applied' });
    const day = await readTickets();
    const [flight] = day.activities;
    const [file] = flight.attachments;
    const newId = await uploadTicket();
    const replacement = {
      removeAttachmentIds: [file.id],
      uploadIds: [newId],
      confirmationCode: 'BOOK02',
    };
    const request = ticketChange(day, replacement);
    expect(await invoke(alice, 'edit_itinerary', request)).toMatchObject({
      error: 'REVIEW_REQUIRED',
    });
    expect(
      await invoke(alice, 'propose_itinerary_edits', ticketChange(day, replacement, 1))
    ).toMatchObject({ error: 'RESOURCE_CHANGED' });
    const foreign = (await readTickets(bob)).activities[0].attachments[0].id;
    expect(
      await invoke(
        alice,
        'propose_itinerary_edits',
        ticketChange(day, { removeAttachmentIds: [foreign] })
      )
    ).toMatchObject({ error: 'RESOURCE_CHANGED' });
    for (const ids of [[], [file.id, file.id], [old], ['https://storage.invalid/x']]) {
      expect(
        await invoke(
          alice,
          'propose_itinerary_edits',
          ticketChange(day, { removeAttachmentIds: ids })
        )
      ).toMatchObject({ error: 'INVALID_ARGUMENTS' });
    }
    const { review, ref, decide, form, status } = await ticketReview(request);
    expect(review?.attachments.map((a) => a.uploadId).sort()).toEqual([file.id, newId].sort());
    expect(review?.attachments.every((a) => a.url.startsWith('https://storage.invalid/'))).toBe(
      true
    );
    expect(review?.days[0].proposal).toMatchObject({
      edits: [{ changes: [{ confirmationCode: 'BOOK02' }] }],
    });
    expect(await itineraryReview(db, bob.actorId, ref.id)).toBeNull();
    expect(await status()).not.toHaveProperty('ticketReceipts');
    form.set('confirmationCode:0:0', 'BOOK03');
    expect(await decide()).toBe('invalid');
    form.set('acceptTicketRemoval', 'on');
    form.append('acceptTicketRemoval', 'on');
    expect(await decide()).toBe('invalid');
    form.set('acceptTicketRemoval', 'on');
    const original = mongo.Collection.prototype.updateOne;
    const fault = vi.spyOn(mongo.Collection.prototype, 'updateOne').mockImplementation(function (
      this: mongo.Collection,
      ...args
    ) {
      if (this.collectionName === 'mcpitinerarydrafts')
        throw new Error('Injected ticket receipt failure');
      return original.apply(this, args);
    });
    try {
      await expect(decide()).rejects.toThrow('Injected ticket receipt failure');
    } finally {
      fault.mockRestore();
    }
    const jobs = () => db.collection('blobcleanupjobs').countDocuments({ trip });
    expect(await jobs()).toBe(0);
    expect(await readTickets()).toEqual(day);
    expect((await webDays())[0].activities[0].confirmation_code).toBe('BOOK01');
    expect(await status()).toMatchObject({ status: 'pending' });
    expect(await Promise.all([decide(), decide()])).toEqual(['applied', 'applied']);
    expect(await jobs()).toBe(1);
    const applied = await readTickets();
    expect(applied.activities[0].attachments).toHaveLength(1);
    const attachmentId = applied.activities[0].attachments[0].id;
    expect(attachmentId).not.toBe(file.id);
    expect(applied.activities[0].revision).toBe(flight.revision + 1);
    expect((await webDays())[0].activities[0].confirmation_code).toBe('BOOK03');
    const result = await status();
    expect(result).toMatchObject({
      status: 'applied',
      ticketReceipts: [{ uploadId: newId, activityId: flight.id, attachmentId }],
    });
    expect(await invoke(alice, 'propose_itinerary_edits', request)).toMatchObject(result);
    expect((await itineraryReview(db, alice.actorId, ref.id))?.attachments).toEqual([]);
    expect(JSON.stringify([result, await history(alice)])).not.toMatch(
      /BOOK0|Q2XZ91|storage\.invalid|itinerary\/[0-9a-f]{24}\//
    );
    const record = await db
      .collection('mcpitinerarydrafts')
      .findOne({ operationId: ref.operationId });
    expect(record?.auditByDate[start].changes.map((c: { field: string }) => c.field)).toEqual(
      expect.arrayContaining(['ticketsChanged', 'confirmationChanged'])
    );
    expect(record?.auditByDate[start].undo).toBeUndefined();
    expect(JSON.stringify(record?.auditByDate)).not.toMatch(
      /BOOK0|Q2XZ91|storage\.invalid|itinerary\/[0-9a-f]{24}\//
    );
    expect(
      await invoke(
        alice,
        'propose_itinerary_edits',
        ticketChange(applied, { removeAttachmentIds: [file.id] })
      )
    ).toMatchObject({ error: 'RESOURCE_CHANGED' });
  });

  it('counts tickets after removals, retains shared legacy blobs and never changes unrelated activities', async () => {
    expect(await invoke(alice, 'update_itinerary', ticketAppend({}))).toMatchObject({
      status: 'applied',
    });
    const files = Array.from({ length: 10 }, (_, i) => ({
      key: 'itinerary/' + tripId + '/legacy-' + i + '.pdf',
      contentType: 'application/pdf',
      size: 128,
      uploadedBy: new mongo.ObjectId(alice.actorId),
      uploadedAt: new Date(),
    }));
    await db
      .collection('itinerarydays')
      .updateOne(
        { trip },
        { $set: { 'activities.0.attachments': files, 'activities.1.attachments': [files[0]] } }
      );
    const day = await readTickets();
    const [flight, train] = day.activities;
    expect(flight.attachments).toHaveLength(10);
    const old = flight.attachments[0];
    expect(train.attachments[0].id).not.toBe(old.id);
    const uploadId = await uploadTicket();
    expect(
      await invoke(alice, 'propose_itinerary_edits', ticketChange(day, { uploadIds: [uploadId] }))
    ).toMatchObject({ error: 'ATTACHMENT_LIMIT' });
    expect(
      await invoke(alice, 'edit_itinerary', ticketChange(day, { uploadIds: [] }))
    ).toMatchObject({ error: 'INVALID_ARGUMENTS' });
    const { decide, form } = await ticketReview(
      ticketChange(day, { removeAttachmentIds: [old.id], uploadIds: [uploadId] })
    );
    form.set('acceptTicketRemoval', 'on');
    expect(await decide()).toBe('applied');
    const next = await readTickets();
    expect(next.activities[0].attachments).toHaveLength(10);
    expect(next.activities[0].attachments.slice(0, -1)).toEqual(flight.attachments.slice(1));
    expect(next.activities[1]).toEqual(train);
    expect(await db.collection('blobcleanupjobs').countDocuments({ trip })).toBe(0);
    const last = await ticketReview(
      ticketChange(next, { removeAttachmentIds: [train.attachments[0].id] }, 1)
    );
    last.form.set('acceptTicketRemoval', 'on');
    expect(await last.decide()).toBe('applied');
    expect((await readTickets()).activities[1].attachments).toEqual([]);
    expect(await db.collection('blobcleanupjobs').findOne({ trip })).toMatchObject({
      _id: files[0].key,
    });
  });

  it('rechecks live ticket access and activity revisions on review, status and retries', async () => {
    const uploadId = await uploadTicket();
    const first = ticketAppend({ uploadIds: [uploadId] });
    expect(await invoke(alice, 'update_itinerary', first)).toHaveProperty('ticketReceipts');
    const day = await readTickets();
    const removal = ticketChange(day, {
      removeAttachmentIds: [day.activities[0].attachments[0].id],
    });
    const { ref, form, decide, status } = await ticketReview(removal);
    form.set('acceptTicketRemoval', 'on');
    const current = alice.trips[0].scopes;
    const setScopes = (scopes: typeof current) =>
      db.collection<{ _id: string }>('mcpoauthgrants').updateOne({ _id: alice.grantId }, {
        $set: { allTripScopes: scopes, scope: ['trips:read', ...scopes].join(' ') },
      } as mongo.Document);
    await setScopes(current.filter((s) => !s.startsWith('itinerary:attachments:')));
    expect(await invoke(alice, 'get_itinerary', { includeAttachments: true })).toMatchObject({
      error: 'NOT_FOUND',
    });
    expect(await invoke(alice, 'update_itinerary', first)).not.toHaveProperty('ticketReceipts');
    expect(await status()).toMatchObject({ error: 'NOT_FOUND' });
    expect(await itineraryReview(db, alice.actorId, ref.id)).toBeNull();
    await expect(decide()).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await setScopes(current);
    await db.collection('trips').updateOne({ _id: trip }, { $set: { 'members.0.role': 'member' } });
    expect(await itineraryReview(db, alice.actorId, ref.id)).toBeNull();
    await expect(decide()).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await db.collection('trips').updateOne({ _id: trip }, { $set: { 'members.0.role': 'admin' } });
    expect(
      await invoke(alice, 'edit_itinerary', ticketChange(day, { title: 'Revised flight' }))
    ).toMatchObject({ status: 'applied' });
    expect((await itineraryReview(db, alice.actorId, ref.id))?.attachments).toEqual([]);
    expect(await decide()).toBe('conflict');
    expect((await readTickets()).activities[0].attachments).toEqual(day.activities[0].attachments);
    expect(await db.collection('blobcleanupjobs').countDocuments({ trip })).toBe(0);
  });

  it('lets only the owner correct a proposed PNR and keeps the reviewed value out of MCP retries', async () => {
    const input = ticketAppend({ confirmationCode: 'TEST01' });
    const submit = () => invoke(alice, 'propose_itinerary', input);
    const proposed = await submit();
    const id = z.object({ draftId: z.string() }).parse(proposed).draftId;
    expect(await itineraryReview(db, bob.actorId, id)).toBeNull();
    const review = await itineraryReview(db, alice.actorId, id);
    expect(review?.days[0].proposal).toMatchObject({
      kind: 'append',
      activities: [{ confirmationCode: 'TEST01' }, { title: 'Train' }],
    });
    const ref = {
      actorId: alice.actorId,
      tripId,
      id,
      operationId: review!.operationId,
      date: start,
    };
    const form = new FormData();
    form.set('decision', 'apply');
    form.set('dayTitle:0', 'Departure');
    for (const [i, name] of ['Flight', 'Train'].entries()) {
      form.set('title:' + i, name);
      for (const field of ['time', 'endTime', 'endDate']) form.set(field + ':' + i, '');
      form.set('location:' + i, input.days[0].activities[i].locationName);
    }
    const decide = () => decideItinerary(db, ref, form);
    expect(await decide()).toBe('invalid');
    form.append('confirmationCode:0', 'TEST02');
    form.append('confirmationCode:0', 'TEST03');
    expect(await decide()).toBe('invalid');
    expect(await webDays()).toHaveLength(0);
    form.set('confirmationCode:0', 'TEST02');
    form.set('confirmationCode:1', 'TEST03');
    expect(await decide()).toBe('applied');
    const { activities } = (await webDays())[0];
    expect(activities[0].confirmation_code).toBe('TEST02');
    expect(activities[1].confirmation_code).toBeFalsy();
    const replay = await submit();
    expect(replay).toMatchObject({ draftId: id, status: 'applied' });
    const changed = ticketAppend({ confirmationCode: 'TEST02' });
    expect(
      await invoke(alice, 'propose_itinerary', { ...changed, requestId: input.requestId })
    ).toMatchObject({ error: 'REQUEST_ID_REUSED' });
    const stored = await db.collection('mcpitinerarydrafts').findOne({ tripId });
    expect(JSON.stringify([stored, proposed, replay, await history(alice)])).not.toMatch(
      /TEST0[123]/
    );
  });

  it('appends to an existing ticket list exactly once and discards a proposed removal without touching files', async () => {
    const original = await uploadTicket();
    await invoke(alice, 'update_itinerary', ticketAppend({ uploadIds: [original] }));
    const day = await readTickets();
    const first = day.activities[0].attachments[0];
    const added = await uploadTicket();
    const append = ticketChange(day, { uploadIds: [added] });
    const result = await invoke(alice, 'edit_itinerary', append);
    expect(await invoke(alice, 'edit_itinerary', append)).toEqual(result);
    const next = await readTickets();
    const files = next.activities[0].attachments;
    expect(files).toHaveLength(2);
    expect(files[0]).toEqual(first);
    expect(result).toMatchObject({
      status: 'applied',
      ticketReceipts: [{ uploadId: added, attachmentId: files[1].id }],
    });
    const { form, decide, status } = await ticketReview(
      ticketChange(next, { removeAttachmentIds: [first.id] })
    );
    form.set('decision', 'discard');
    expect(await decide()).toBe('discarded');
    expect(await status()).toMatchObject({ status: 'discarded' });
    expect(await readTickets()).toEqual(next);
    expect(await db.collection('blobcleanupjobs').countDocuments({ trip })).toBe(0);
  });

  it('returns a ticket receipt only on the committed batch day, including on retry', async () => {
    const uploadId = await uploadTicket();
    const valid = {
      date: start,
      requestId: randomUUID(),
      expectedDay: null,
      dayTitle: 'Flight',
      activities: [
        {
          title: 'Flight',
          type: 'flight',
          locationName: 'TPE → BKK',
          confirmationCode: 'PNR602',
          uploadIds: [uploadId],
        },
      ],
    };
    const misplaced = {
      date: end,
      requestId: randomUUID(),
      expectedDay: null,
      dayTitle: 'Return',
      activities: [{ title: 'Flight · PNR: ABC601', type: 'flight' }],
    };
    const batch = () =>
      invoke(alice, 'append_itinerary_batch', { ...dates, days: [valid, misplaced] });
    const result = await batch();
    const {
      activities: [flight],
    } = await readTickets();
    expect(result).toMatchObject({
      status: 'partial',
      results: [
        {
          status: 'applied',
          ticketReceipts: [
            { uploadId, activityId: flight.id, attachmentId: flight.attachments[0].id },
          ],
        },
        { status: 'failed', error: 'CONFIRMATION_CODE_IN_TEXT' },
      ],
    });
    expect(await batch()).toEqual(result);
    expect(JSON.stringify(result)).not.toMatch(/PNR602|ABC601/);
    const days = await webDays();
    expect(days).toHaveLength(1);
    expect(days[0].activities[0].confirmation_code).toBe('PNR602');
  });

  it.each([
    ['identical', { status: 'applied' }],
    ['trip dates changed after commit', { status: 'applied' }],
    ['changed input', { status: 'failed', error: 'REQUEST_ID_REUSED' }],
    ['different request', { status: 'conflict', error: 'RESOURCE_CHANGED' }],
    ['revoked grant', { status: 'failed', error: 'NOT_FOUND' }],
    ['reset password', { status: 'failed', error: 'NOT_FOUND' }],
    ['lost admin role', { status: 'failed', error: 'NOT_FOUND' }],
  ] as const)(
    'checks an itinerary commit between lookup and preview (%s)',
    async (scenario, expected) => {
      const [day] = itineraryBatch().days;
      const send = (item: typeof day) =>
        invoke(alice, 'append_itinerary_batch', { ...dates, days: [item] });
      const retry = () =>
        send({
          ...day,
          ...(scenario === 'changed input' && { dayTitle: 'Changed' }),
          ...(scenario === 'different request' && { requestId: randomUUID() }),
        });
      const result = await duringRetry(retry, async () => {
        expect(await send(day)).toMatchObject({ status: 'applied' });
        if (scenario === 'trip dates changed after commit')
          await db
            .collection('trips')
            .updateOne({ _id: trip }, { $set: { endDate: new Date('2027-03-03') } });
        if (scenario === 'revoked grant')
          await grants.revokeGrant(db, alice.actorId, alice.grantId);
        if (scenario === 'reset password')
          await db
            .collection('users')
            .updateOne({ _id: new mongo.ObjectId(alice.actorId) }, { $inc: { authVersion: 1 } });
        if (scenario === 'lost admin role')
          await db
            .collection('trips')
            .updateOne({ _id: trip }, { $set: { 'members.0.role': 'member' } });
      });
      expect(result).toMatchObject({ results: [expected] });
      expect(await webDays()).toMatchObject([{ activities: [{ title: 'Flight' }] }]);
      expect(await db.collection('mcpitinerarydrafts').countDocuments({ tripId })).toBe(1);
    }
  );

  it.each([true, false])(
    'never switches an in-flight request between review and direct mode (direct first: %s)',
    async (direct) => {
      const [day] = itineraryBatch().days;
      const send = (apply: boolean) =>
        invoke(alice, apply ? 'append_itinerary_batch' : 'propose_itinerary_batch', {
          ...dates,
          days: [day],
        });
      const result = await duringRetry(
        () => send(!direct),
        async () => {
          expect(await send(direct)).toMatchObject({ status: direct ? 'applied' : 'pending' });
        }
      );
      expect(result).toMatchObject({ results: [{ status: 'failed', error: 'REQUEST_ID_REUSED' }] });
      expect(await db.collection('mcpitinerarydrafts').countDocuments({ tripId })).toBe(1);
      expect(await webDays()).toHaveLength(direct ? 1 : 0);
    }
  );

  it('recovers the last admitted itinerary request at the quota boundary without admitting a new one', async () => {
    await withLastSlot('itinerary', async () => {
      const [first, second] = itineraryBatch().days;
      const send = () => invoke(alice, 'append_itinerary_batch', { ...dates, days: [first] });
      const result = await duringRetry(send, async () => {
        expect(await send()).toMatchObject({ status: 'applied' });
      });
      expect(result).toMatchObject({
        results: [{ status: 'applied', requestId: first.requestId }],
      });
      expect(
        await invoke(alice, 'append_itinerary_batch', { ...dates, days: [second] })
      ).toMatchObject({
        results: [{ status: 'failed', error: 'RATE_LIMITED' }],
      });
      expect(await webDays()).toHaveLength(1);
      expect(await history(alice)).toHaveLength(1);
    });
  });

  it('never reports success for an unsaved request at the limit and recovers it after commit', async () => {
    await withLastSlot('itinerary', async () => {
      const [day] = itineraryBatch().days;
      const send = () => invoke(alice, 'append_itinerary_batch', { ...dates, days: [day] });
      const limit = grants.withinLimit;
      let whilePending: unknown;
      const paused = vi.spyOn(grants, 'withinLimit').mockImplementationOnce(async (...args) => {
        const admitted = await limit(...args);
        // The last slot is taken, but no unique draft or result exists yet.
        whilePending = await send();
        return admitted;
      });
      try {
        const applied = await send();
        expect(applied).toMatchObject({ status: 'applied' });
        expect(whilePending).toMatchObject({
          results: [{ status: 'failed', error: 'RATE_LIMITED' }],
        });
        expect(await send()).toEqual(applied);
      } finally {
        paused.mockRestore();
      }
      expect(await webDays()).toMatchObject([{ activities: [{ title: 'Flight' }] }]);
      expect(await history(alice)).toHaveLength(1);
    });
  });

  it('recovers a partial overnight batch, then restores one reschedule for both readers', async () => {
    const input = itineraryBatch();
    const [first, second] = input.days;
    const submit = (days: typeof input.days) =>
      invoke(alice, 'append_itinerary_batch', { ...dates, days });
    const conflicting = {
      ...second,
      requestId: randomUUID(),
      activities: [{ ...second.activities[0], time: '00:30' }],
    };
    expect(await submit([first, conflicting])).toMatchObject({
      status: 'partial',
      results: [{ status: 'applied' }, { status: 'conflict', error: 'ITINERARY_OVERLAP' }],
    });
    expect(await webDays()).toHaveLength(1);
    for (const result of await Promise.all([submit(input.days), submit(input.days)])) {
      expect(result).toEqual({
        tripId,
        status: 'applied',
        results: input.days.map(({ date, requestId }) => ({
          tripId,
          date,
          requestId,
          status: 'applied',
        })),
      });
    }
    const days = await webDays();
    expect(days).toMatchObject([
      { activities: [{ title: 'Flight', end_day_offset: 1 }] },
      { activities: [{ title: 'Train', time: '01:30' }] },
    ]);
    const native = () => withLedgerV2(() => mobileItinerary(bob.actorId, tripId));
    const before = await native();
    expect(before.days).toMatchObject([
      { id: days[0].id, date: start, activities: [{ endDayOffset: 1 }] },
      { id: days[1].id, date: end, activities: [{ id: days[1].activities[0].id, time: '01:30' }] },
    ]);
    const created = await history(alice);
    expect(created).toHaveLength(2);
    const day = days[1],
      activity = day.activities[0];
    const change = {
      ...dates,
      requestId: randomUUID(),
      days: [
        {
          kind: 'reschedule',
          date: end,
          expectedDay: { id: day.id, revision: day.revision },
          activityId: activity.id,
          expectedActivityRevision: activity.revision,
          time: '03:00',
          endTime: '04:00',
          endDayOffset: 0,
        },
      ],
    };
    const edit = () => invoke(alice, 'update_itinerary', change);
    expect(await edit()).toMatchObject({ status: 'applied' });
    expect((await native()).days[1].activities[0].time).toBe('03:00');
    const entry = (await history(alice)).find(
      (row) => !created.some((old) => old.key === row.key)
    )!;
    expect(await activityDetail(db, alice.actorId, entry)).toMatchObject({ canUndo: true });
    const undo = () => undoActivity(db, alice.actorId, entry);
    await Promise.all([undo(), undo()]);
    expect(await edit()).toMatchObject({ status: 'applied' });
    expect(await native()).toEqual(before);
    expect((await webDays())[1]).toMatchObject({
      revision: day.revision + 2,
      activities: [{ time: '01:30' }],
    });
    expect(await activityDetail(db, alice.actorId, entry)).toMatchObject({
      canUndo: false,
      restoredAt: expect.any(Date),
    });
  });

  it('picks the caller’s unarchived trip and computes only the requested local day with overnight context', async () => {
    const list = async (grant: OAuthGrant, today: string) =>
      (await callTool(grant, 'list_trips', { today }))!.structuredContent;
    await db
      .collection('trips')
      .updateOne({ _id: trip }, { $set: { 'members.1.archivedAt': new Date() } });
    expect(await list(alice, start)).toMatchObject({
      trips: [{ tripId, archived: false }],
      featured: { tripId, phase: 'ongoing', dayNumber: 1, days: 2 },
    });
    expect(await list(alice, '2027-02-28')).toMatchObject({
      featured: { phase: 'upcoming', dayNumber: null },
    });
    expect(await list(alice, '2027-03-09')).toMatchObject({ featured: { phase: 'past' } });
    expect(await list(alice, '2027-03-10')).toMatchObject({ featured: null });
    expect(await list(bob, start)).toMatchObject({
      trips: [{ tripId, archived: true }],
      featured: null,
    });
    const seed = itineraryBatch();
    const days = seed.days.map((d, i) => ({
      ...d,
      activities: d.activities.map((a) =>
        i ? { ...a, travelTime: { mode: 'bus', minutes: 50 } } : a
      ),
    }));
    expect(await invoke(alice, 'append_itinerary_batch', { ...dates, days })).toMatchObject({
      status: 'applied',
    });
    await db.collection('itinerarydays').updateMany(
      { trip },
      {
        $set: {
          content: 'private-day',
          'activities.0.confirmationCode': 'private-code',
          'activities.0.note': 'private-note',
          'activities.0.attachments': [{ key: 'private-file' }],
        },
      }
    );
    const view = (grant: OAuthGrant, localTime: string, today = end) =>
      invoke(grant, 'get_itinerary', { today, localTime });
    const query = await view(alice, '00:30');
    expect(query).toMatchObject({
      days: [{ date: end, activities: [{ title: 'Train' }] }],
      nextAfterDay: null,
      today: {
        date: end,
        localTime: '00:30',
        dayNumber: 2,
        finished: false,
        active: { title: 'Flight', dayNumber: 1, continuation: true },
        next: {
          title: 'Train',
          continuation: false,
          bufferMinutes: -20,
          overlapMinutes: 0,
          departure: { time: '00:40', previousDay: false },
        },
      },
    });
    expect(JSON.stringify(query)).not.toMatch(
      /private|ticket|confirmationCode|attachment|note|"title":"Departure"|budget|expense/i
    );
    expect(await view(alice, '02:00')).toMatchObject({
      today: { active: { title: 'Train' }, next: null },
    });
    expect(await view(alice, '03:00')).toMatchObject({
      today: { active: null, next: null, finished: true },
    });
    expect(await view(alice, '00:30', '2027-03-03')).toMatchObject({ today: null, days: [] });
    expect(await view(bob, '00:30')).toMatchObject({ today: null, days: [] });
    // Explicit access to the archived itinerary remains available; the recommendation is personal.
    expect(await invoke(bob, 'get_itinerary', { from: end, to: end })).toMatchObject({
      days: [{ date: end }],
    });
    expect(await invoke(alice, 'get_itinerary', { from: end, to: end })).not.toHaveProperty(
      'today'
    );
  });

  it('looks beyond the normal page for a continuing activity without returning unrelated earlier stops', async () => {
    const today = '2027-03-17';
    await db.collection('trips').updateOne({ _id: trip }, { $set: { endDate: new Date(today) } });
    const earlier = Array.from({ length: 16 }, (_, i) => ({
      trip,
      dayNumber: i + 1,
      title: 'Earlier day',
      revision: 0,
      activities: [
        {
          _id: oid(),
          title: 'Earlier ' + i,
          time: '10:00',
          endTime: '12:00',
          endDayOffset: 1,
          revision: 1,
          type: 'other',
        },
      ],
    }));
    earlier[0].activities[0].title = 'Long journey';
    earlier[0].activities[0].endDayOffset = 16;
    await db.collection('itinerarydays').insertMany([
      ...earlier,
      {
        trip,
        dayNumber: 17,
        revision: 1,
        title: 'Last',
        activities: [{ _id: oid(), title: 'Explore', type: 'activity', revision: 1 }],
      },
    ]);
    const page = await invoke(alice, 'get_itinerary');
    expect(page).toMatchObject({ nextAfterDay: 14 });
    const view = await invoke(alice, 'get_itinerary', { today, localTime: '08:00' });
    expect(view).toMatchObject({
      days: [{ dayNumber: 17 }],
      today: {
        active: { title: 'Long journey', dayNumber: 1 },
        untimed: { title: 'Explore' },
        next: null,
      },
    });
    expect(JSON.stringify(view)).not.toContain('Earlier');
  });

  async function sharedPurchase(amount: number, date = start) {
    const { revision: expectedRevision } = revision.parse(await invoke(alice, 'list_members'));
    const input = {
      baseCurrency: 'TWD',
      expectedRevision,
      requestId: randomUUID(),
      description: 'Local train',
      category: 'transportation',
      date,
      payerId: alice.actorId,
      memberIds: [alice.actorId, bob.actorId],
      amount,
      currency: 'TWD',
      exchangeRate: 1,
      split: { mode: 'equal' },
    };
    expect(await invoke(alice, 'create_expense', input)).toMatchObject({ status: 'applied' });
  }

  it('summarizes only applied, still-authorized changes without reading back a proposal or a note', async () => {
    await sharedPurchase(1234.56);
    const note = await pending(alice, 'note');
    expect(await note.apply()).toBe('applied');
    const { actorId, grantId } = alice;
    const records = await history(alice);
    const previews = async () =>
      activitySummaries(
        db,
        actorId,
        await grants.connections(db, actorId, 0),
        await grants.memberTrips(db, actorId),
        records
      );
    const lookup = (source: string) => records.find((record) => record.source === source)!.key;
    const results = await previews();
    expect(results.get(lookup('ledger'))).toMatchObject({
      title: 'Local train',
      currency: 'TWD',
      amount: 1234.56,
    });
    expect(results.get(lookup('note'))).toEqual({ count: 1 });
    expect(JSON.stringify([...results.values()])).not.toMatch(/Alice|Bob|Train|requestId/);
    expect(
      (
        await activitySummaries(
          db,
          bob.actorId,
          await grants.connections(db, bob.actorId, 0),
          await grants.memberTrips(db, bob.actorId),
          records
        )
      ).size
    ).toBe(0);
    const active = db.collection<{ _id: string; allTripScopes: string[]; revokedAt: Date | null }>(
      'mcpoauthgrants'
    );
    await active.updateOne(
      { _id: grantId },
      { $set: { allTripScopes: ['notes:read', 'notes:draft'] } }
    );
    expect([...(await previews()).keys()]).toEqual([lookup('note')]);
    await active.updateOne({ _id: grantId }, { $set: { revokedAt: new Date() } });
    expect((await previews()).size).toBe(0);
  });

  it('uses my shares, literal payment date and ledger currency for budget pace without group access', async () => {
    const budgetOnly: OAuthGrant = { ...alice, trips: [{ tripId, scopes: ['budget:read'] }] };
    const view = (today: string) => invoke(budgetOnly, 'get_my_budget', { today });
    expect(await invoke(budgetOnly, 'get_my_budget')).not.toHaveProperty('pace');
    await sharedPurchase(1600);
    const first = await view(start);
    expect(first).toMatchObject({
      ledger: { baseCurrency: 'TWD' },
      progress: { totalSpent: 800, remaining: 200 },
      pace: {
        day: start,
        todaySpent: 800,
        status: 'near',
        remaining: 200,
        ratio: 0.8,
        calendar: { daysLeft: 2, perDay: 100, forecast: 1600, elapsed: 1, active: true },
      },
    });
    expect(JSON.stringify(first)).not.toMatch(
      /Local train|Bob|suggestedTransfers|preferredCurrency|displayName|payments/
    );
    expect(await view(end)).toMatchObject({
      pace: { todaySpent: 0, calendar: { daysLeft: 1, perDay: 200, forecast: null } },
    });
    expect(await view('2027-03-03')).toMatchObject({
      pace: {
        todaySpent: 0,
        calendar: { active: false, daysLeft: 0, perDay: null, forecast: null },
      },
    });
    expect(await invoke(bob, 'get_my_budget', { today: start })).toMatchObject({
      budget: null,
      pace: { todaySpent: 800, status: 'unset', calendar: { perDay: null, forecast: null } },
    });
    await sharedPurchase(400.02, end);
    expect(await view(end)).toMatchObject({
      progress: { totalSpent: 1000.01 },
      pace: { todaySpent: 200.01, remaining: -0.01, status: 'over', calendar: { perDay: 0 } },
    });
    await db.collection('trips').updateOne({ _id: trip }, { $set: { endDate: null } });
    expect(await view(end)).toMatchObject({
      pace: { todaySpent: 200.01, status: 'over', calendar: null },
    });
  });

  it('returns a scoped closing statement from the settlement version and never leaks payment notes', async () => {
    const later = '2027-03-03';
    const close = (grant: OAuthGrant, today = later) => invoke(grant, 'get_settlement', { today });
    expect(await close(alice)).toMatchObject({
      recap: { status: 'empty', expenseCount: 0, recordedPaymentCount: 0 },
    });
    await sharedPurchase(1600);
    const basic = await invoke(alice, 'get_settlement');
    expect(basic).not.toHaveProperty('recap');
    expect(await close(alice, end)).toMatchObject({ recap: null });
    const before = await close(alice);
    expect(before).toMatchObject({
      revision: revision.parse(basic).revision,
      status: 'outstanding',
      recap: {
        status: 'receive',
        days: 2,
        myShare: 800,
        myPaid: 1600,
        averageDailyShare: 400,
        myOutstanding: 800,
        recordedPaymentCount: 0,
        suggestedTransferCount: 1,
        mySuggestedTransferCount: 1,
        expenseCount: 1,
        remainingBudget: 200,
      },
    });
    expect(await close(bob)).toMatchObject({
      recap: { status: 'pay', myOutstanding: 800, myPaid: 0, remainingBudget: null },
    });
    const limited: OAuthGrant = {
      ...alice,
      trips: [
        { tripId, scopes: ['members:read', 'settlement:read'] },
        { tripId: oid().toString(), scopes: ['members:read', 'budget:read', 'expenses:read'] },
      ],
    };
    const scoped = await close(limited);
    expect(scoped).toMatchObject({
      recap: { myShare: 800, myOutstanding: 800, recordedPaymentCount: 0 },
    });
    expect(scoped).not.toHaveProperty('recap.expenseCount');
    expect(scoped).not.toHaveProperty('recap.remainingBudget');
    expect(await invoke(alice, 'get_settlement', { today: '2027-02-29' })).toMatchObject({
      error: 'INVALID_ARGUMENTS',
    });
    const payment = {
      requestId: randomUUID(),
      baseCurrency: 'TWD',
      expectedRevision: revision.parse(before).revision,
      fromId: bob.actorId,
      toId: alice.actorId,
      amount: 800,
      note: 'private-transfer-note',
    };
    expect(await invoke(alice, 'record_repayment', payment)).toMatchObject({ status: 'applied' });
    const after = await close(alice);
    expect(revision.parse(after).revision).not.toBe(payment.expectedRevision);
    expect(after).toMatchObject({
      status: 'settled',
      recap: {
        status: 'settled',
        myOutstanding: 0,
        recordedPaymentCount: 1,
        suggestedTransferCount: 0,
        mySuggestedTransferCount: 0,
        remainingBudget: 200,
      },
    });
    expect(JSON.stringify(after)).not.toMatch(
      /private-transfer-note|Local train|payments|note|preferredCurrency/
    );
  });

  it('keeps travel reserves through append, reschedule, reviewed edits, clear and undo', async () => {
    const travelTime = { mode: 'metro', minutes: 120 };
    const seed = itineraryBatch();
    const days = seed.days.map((d) => ({
      ...d,
      activities: d.activities.map((a) => ({ ...a, travelTime })),
    }));
    expect(await invoke(alice, 'append_itinerary_batch', { ...dates, days })).toMatchObject({
      status: 'applied',
    });
    const read = () => invoke(bob, 'get_itinerary', { from: end, to: end });
    expect(await read()).toMatchObject({
      days: [{ activities: [{ travelTime, departure: { time: '23:30', previousDay: true } }] }],
    });
    expect((await webDays())[1].activities[0]).toMatchObject({ travel_time: travelTime });
    const native = () => withLedgerV2(() => mobileItinerary(bob.actorId, tripId));
    expect((await native()).days[1].activities[0].travelTime).toEqual(travelTime);
    const target = async () => {
      const day = (await webDays())[1],
        stop = day.activities[0];
      return {
        date: end,
        expectedDay: { id: day.id, revision: day.revision },
        activityId: stop.id,
        expectedActivityRevision: stop.revision,
      };
    };
    expect(
      await invoke(alice, 'update_itinerary', {
        ...dates,
        requestId: randomUUID(),
        days: [
          {
            ...(await target()),
            kind: 'reschedule',
            time: '03:00',
            endTime: '04:00',
            endDayOffset: 0,
          },
        ],
      })
    ).toMatchObject({ status: 'applied' });
    expect(await read()).toMatchObject({
      days: [{ activities: [{ travelTime, departure: { time: '01:00', previousDay: false } }] }],
    });
    const change = async (fields: object) => {
      const { date, expectedDay, ...activity } = await target();
      return {
        ...dates,
        requestId: randomUUID(),
        edits: [{ date, expectedDay, changes: [{ kind: 'update', ...activity, ...fields }] }],
      };
    };
    for (const minutes of [0, 1441, 2.5]) {
      expect(
        await invoke(
          alice,
          'edit_itinerary',
          await change({ travelTime: { mode: 'walk', minutes } })
        )
      ).toMatchObject({ error: 'INVALID_ARGUMENTS' });
    }
    const next = { mode: 'walk', minutes: 20 };
    const draft = await invoke(
      alice,
      'propose_itinerary_edits',
      await change({ travelTime: next })
    );
    const id = z.object({ draftId: z.string() }).parse(draft).draftId;
    const review = await itineraryReview(db, alice.actorId, id);
    expect(review?.days[0].proposal).toMatchObject({
      labels: [{ travelTime }],
      edits: [{ changes: [{ travelTime: next }] }],
    });
    const form = new FormData();
    form.set('decision', 'apply');
    form.set('travelTime:0:0', '999');
    expect(
      await decideItinerary(
        db,
        { actorId: alice.actorId, tripId, id, operationId: review!.operationId, date: end },
        form
      )
    ).toBe('applied');
    expect((await native()).days[1].activities[0].travelTime).toEqual(next);
    const before = await history(alice);
    const clear = await change({ travelTime: null });
    expect(await invoke(alice, 'edit_itinerary', clear)).toMatchObject({ status: 'applied' });
    expect((await native()).days[1].activities[0]).not.toHaveProperty('travelTime');
    expect(JSON.stringify(await read())).not.toMatch(/departure|travelTime/);
    const entry = (await history(alice)).find((e) => !before.some((prev) => prev.key === e.key))!;
    expect(await activityDetail(db, alice.actorId, entry)).toMatchObject({
      canUndo: true,
      changes: [{ field: 'activity', beforeTravelTime: next }],
    });
    await undoActivity(db, alice.actorId, entry);
    expect(await read()).toMatchObject({
      days: [{ activities: [{ travelTime: next, departure: { time: '02:40' } }] }],
    });
    expect(await invoke(alice, 'edit_itinerary', clear)).toMatchObject({ status: 'applied' });
    expect((await native()).days[1].activities[0].travelTime).toEqual(next);
  });

  it('allows legacy transport to survive edits but never accepts it as a new type', async () => {
    const datesForAppend = { date: start, expectedDay: null, dayTitle: 'Departure' };
    const create = (type: string) =>
      invoke(alice, 'update_itinerary', {
        ...dates,
        requestId: randomUUID(),
        days: [
          {
            ...datesForAppend,
            kind: 'append',
            activities: [
              {
                type,
                title: 'Stop',
                locationName: 'BKK → 曼谷',
                travelTime: { mode: 'bus', minutes: 1440 },
              },
            ],
          },
        ],
      });
    expect(await create('transport')).toMatchObject({ error: 'INVALID_ARGUMENTS' });
    expect(await create('ground_transport')).toMatchObject({ status: 'applied' });
    await db.collection('itinerarydays').updateOne(
      { trip },
      {
        $set: {
          'activities.0.type': 'transport',
          'activities.0.confirmationCode': 'private-code',
        },
      }
    );
    const day = (await webDays())[0];
    const stop = day.activities[0];
    const patch = (fields: object) =>
      invoke(alice, 'edit_itinerary', {
        ...dates,
        requestId: randomUUID(),
        edits: [
          {
            date: start,
            expectedDay: { id: day.id, revision: day.revision },
            changes: [
              {
                kind: 'update',
                activityId: stop.id,
                expectedActivityRevision: stop.revision,
                ...fields,
              },
              {
                kind: 'add',
                type: 'food',
                title: 'Lunch',
                travelTime: { mode: 'walk', minutes: 1 },
              },
            ],
          },
        ],
      });
    expect(await patch({ type: 'transport' })).toMatchObject({ error: 'INVALID_ARGUMENTS' });
    expect(await patch({ title: 'Updated' })).toMatchObject({ status: 'applied' });
    const read = await invoke(alice, 'get_itinerary');
    expect(read).toMatchObject({
      days: [
        {
          activities: [
            { type: 'transport', title: 'Updated', travelTime: { minutes: 1440 } },
            { title: 'Lunch', travelTime: { minutes: 1 } },
          ],
        },
      ],
    });
    expect(JSON.stringify(read)).not.toMatch(/private-code|confirmationCode|attachments|departure/);
    expect((await webDays())[0].activities[0].confirmation_code).toBe('private-code');
  });

  it('rolls back both the note and the grant write when the review receipt cannot commit', async () => {
    const grant = () => db.collection('mcpoauthgrants').findOne({ actorId: bob.actorId });
    expect(await grant()).not.toHaveProperty('draftFence');
    const pendingNote = await pending(bob, 'note');
    const beforeReview = await grant();
    expect(beforeReview).toHaveProperty('draftFence', 1);
    const original = mongo.Collection.prototype.updateOne;
    const fault = vi.spyOn(mongo.Collection.prototype, 'updateOne').mockImplementation(function (
      this: mongo.Collection,
      ...args
    ) {
      if (this.collectionName === 'mcpnotedrafts') throw new Error('Injected receipt failure');
      return original.apply(this, args);
    });
    try {
      await expect(pendingNote.apply()).rejects.toThrow('Injected receipt failure');
    } finally {
      fault.mockRestore();
    }
    expect(await db.collection('notes').countDocuments({ trip })).toBe(0);
    expect(await grant()).toEqual(beforeReview);
    expect(await pendingNote.read(bob)).toMatchObject({ status: 'pending' });
    expect(await history(bob)).toHaveLength(0);
    expect(await pendingNote.apply()).toBe('applied');
    expect(await grant()).toHaveProperty('draftFence', 2);
    expect(await db.collection('notes').countDocuments({ trip })).toBe(1);
  });

  it('exposes opt-in read-only shares and full-result day allocations independently of pagination', async () => {
    expect(await invoke(alice, 'append_itinerary_batch', itineraryBatch())).toMatchObject({
      status: 'applied',
    });
    const ids = (await webDays()).map((day) => new mongo.ObjectId(day.id));
    const viewer: OAuthGrant = {
      ...bob,
      trips: [{ tripId, scopes: ['members:read', 'expenses:read'] }],
    };
    const expenses = Array.from({ length: 21 }, (_, i) => ({
      _id: oid(),
      trip,
      description: 'Stay ' + i,
      category: 'accommodation',
      amount: 100.01,
      originalAmount: 100.01,
      baseCurrency: 'TWD',
      currency: 'TWD',
      exchangeRate: 1,
      payer: new mongo.ObjectId(alice.actorId),
      date: new Date(start),
      createdAt: new Date(start),
      itineraryDays: ids,
      tags: ['private'],
      attachments: [{ key: 'private' }],
      splits: [
        { user: new mongo.ObjectId(alice.actorId), shareAmount: 60.01 },
        { user: new mongo.ObjectId(bob.actorId), shareAmount: 40 },
      ],
    }));
    await db.collection('expenses').insertMany(expenses);
    const list = (args: object) => invoke(viewer, 'list_expenses', args);
    const plain = await list({});
    expect(JSON.stringify(plain)).not.toMatch(
      /splits|itineraryDayAmount|itineraryDayTotal|private/
    );
    const options = { itineraryDayId: ids[0].toString(), includeSplits: true };
    const first = await list(options);
    const expected = { count: 21, total: 2100.21, mySpent: 840, itineraryDayTotal: 1050.21 };
    expect(first).toMatchObject(expected);
    const result = z
      .object({
        items: z.array(z.object({ itineraryDayAmount: z.number(), splits: z.array(z.unknown()) })),
        nextCursor: z.string(),
      })
      .parse(first);
    expect(result.items).toHaveLength(20);
    expect(result.items[0]).toEqual({
      itineraryDayAmount: 50.01,
      splits: [
        { userId: alice.actorId, shareAmount: 60.01 },
        { userId: bob.actorId, shareAmount: 40 },
      ],
    });
    expect(JSON.stringify(first)).not.toMatch(
      /private|username|displayName|revision|exchangeRate/i
    );
    expect(await list({ ...options, cursor: result.nextCursor })).toMatchObject({
      ...expected,
      items: [{ itineraryDayAmount: 50.01 }],
      nextCursor: null,
    });
    expect(
      await list({ ...options, cursor: result.nextCursor, includeSplits: false })
    ).toMatchObject({
      error: 'RESOURCE_CHANGED',
    });
    expect(await list({ itineraryDayId: ids[1].toString() })).toMatchObject({
      ...expected,
      itineraryDayTotal: 1050,
    });
    expect(await list({ ...options, dateFrom: end })).toMatchObject({
      count: 0,
      total: 0,
      itineraryDayTotal: 0,
    });
    expect(await list({ includeSplits: 'true' })).toMatchObject({ error: 'INVALID_ARGUMENTS' });
    expect(
      await invoke(viewer, 'get_expense', { expenseId: expenses[0]._id.toString() })
    ).toMatchObject({
      error: 'NOT_FOUND',
    });
    expect(
      await invoke(
        { ...viewer, trips: [{ tripId, scopes: ['members:read'] }] },
        'list_expenses',
        options
      )
    ).toMatchObject({ error: 'NOT_FOUND' });
  });

  async function linkedExpense() {
    expect(await invoke(alice, 'append_itinerary_batch', itineraryBatch())).toMatchObject({
      status: 'applied',
    });
    const [flight, train] = (await webDays()).map((d) => ({
      dayId: d.id,
      activityId: d.activities[0].id,
    }));
    const { revision: expectedRevision } = revision.parse(await invoke(alice, 'list_members'));
    const baseCurrency = 'TWD';
    const fields = {
      description: 'Transit',
      category: 'transportation',
      date: start,
      payerId: alice.actorId,
      memberIds: [alice.actorId, bob.actorId],
      split: { mode: 'equal' },
      currency: baseCurrency,
      amount: 80,
      exchangeRate: 1,
    };
    const item = { ...fields, requestId: randomUUID(), itineraryActivity: flight };
    const input = {
      baseCurrency,
      expectedRevision,
      expenses: [
        item,
        {
          ...item,
          description: 'Pass',
          requestId: randomUUID(),
          itineraryActivity: train,
          itineraryDayIds: [],
        },
      ],
    };
    const created = await invoke(alice, 'create_expenses', input);
    expect(created).toMatchObject({ status: 'applied' });
    expect(await invoke(alice, 'create_expenses', input)).toEqual(created);
    const list = await invoke(alice, 'list_expenses', { activityId: flight.activityId });
    expect(list).toMatchObject({
      total: 80,
      count: 1,
      mySpent: 40,
      items: [{ activityId: flight.activityId, itineraryDayIds: [flight.dayId] }],
    });
    expect(await invoke(alice, 'list_expenses', { activityId: train.activityId })).toMatchObject({
      count: 1,
      items: [{ activityId: train.activityId, itineraryDayIds: [] }],
    });
    const expenseId = z.object({ items: z.array(z.object({ id: z.string() })) }).parse(list)
      .items[0].id;
    const detail = () => invoke(alice, 'get_expense', { expenseId });
    const update = async (changes: object) => ({
      expenseId,
      baseCurrency,
      expectedRevision: revision.parse(await detail()).revision,
      requestId: randomUUID(),
      changes,
    });
    return { flight, train, expenseId, fields, update, detail };
  }

  it('keeps activity links independent from day allocations on updates, retries and undo', async () => {
    const { flight, train, fields, update, detail } = await linkedExpense();
    const original = {
      expense: { activityId: flight.activityId, itineraryDayIds: [flight.dayId], amount: 80 },
    };
    expect(await detail()).toMatchObject(original);
    const edit = await update({ mode: 'basic', description: 'A new name' });
    expect(await invoke(alice, 'update_expense', edit)).toMatchObject({ status: 'applied' });
    expect(await detail()).toMatchObject(original);
    for (const changes of [
      { mode: 'basic', itineraryActivity: null },
      { ...fields, mode: 'split', amount: 100, itineraryActivity: train },
    ]) {
      const previous = await history(alice);
      const change = await update(changes);
      const result = await invoke(alice, 'update_expense', change);
      expect(result).toMatchObject({ status: 'applied' });
      expect(await invoke(alice, 'update_expense', change)).toEqual(result);
      const current = await detail();
      expect(current).toMatchObject({ expense: { itineraryDayIds: [flight.dayId] } });
      if (changes.itineraryActivity)
        expect(current).toMatchObject({ expense: { activityId: train.activityId, amount: 100 } });
      else expect(current).not.toHaveProperty('expense.activityId');
      const entry = (await history(alice)).find((e) => !previous.some((old) => old.key === e.key))!;
      expect(await activityDetail(db, alice.actorId, entry)).toMatchObject({ canUndo: true });
      await undoActivity(db, alice.actorId, entry);
      expect(await detail()).toMatchObject(original);
    }
    const entryBefore = await history(alice);
    const detach = await update({ mode: 'basic', itineraryActivity: null });
    expect(await invoke(alice, 'update_expense', detach)).toMatchObject({ status: 'applied' });
    const entry = (await history(alice)).find(
      (e) => !entryBefore.some((old) => old.key === e.key)
    )!;
    await db
      .collection('itinerarydays')
      .updateOne({ _id: new mongo.ObjectId(flight.dayId) }, { $set: { activities: [] } });
    await expect(undoActivity(db, alice.actorId, entry)).rejects.toMatchObject({
      code: 'CONFLICT',
    });
    expect(await detail()).not.toHaveProperty('expense.activityId');
  });

  it('requires itinerary permission on the expense trip for reading, linking, reviewing and replaying a link', async () => {
    const { flight, train, expenseId, update } = await linkedExpense();
    const limited: OAuthGrant = {
      ...alice,
      trips: [
        { tripId, scopes: alice.trips[0].scopes.filter((s) => !s.startsWith('itinerary:')) },
        { tripId: oid().toString(), scopes: ['itinerary:read'] },
      ],
    };
    expect(JSON.stringify(await invoke(limited, 'list_expenses'))).not.toContain('activityId');
    expect(await invoke(limited, 'get_expense', { expenseId })).not.toHaveProperty(
      'expense.activityId'
    );
    expect(await invoke(limited, 'list_expenses', { activityId: flight.activityId })).toMatchObject(
      { error: 'NOT_FOUND' }
    );
    const invalid = await update({
      mode: 'basic',
      itineraryActivity: { ...flight, dayId: train.dayId },
    });
    expect(await invoke(alice, 'update_expense', invalid)).toMatchObject({
      error: 'RESOURCE_CHANGED',
    });
    const foreign = oid();
    await db
      .collection('itinerarydays')
      .insertOne({ _id: oid(), trip: oid(), activities: [{ _id: foreign, title: 'Private' }] });
    expect(await invoke(alice, 'list_expenses', { activityId: foreign.toString() })).toMatchObject({
      error: 'NOT_FOUND',
    });
    expect(
      await invoke(
        alice,
        'propose_expense_update',
        await update({
          mode: 'basic',
          itineraryActivity: { ...train, activityId: foreign.toString() },
        })
      )
    ).toMatchObject({ error: 'RESOURCE_CHANGED' });
    const change = await update({ mode: 'basic', itineraryActivity: train });
    expect(await invoke(limited, 'update_expense', change)).toMatchObject({ error: 'NOT_FOUND' });
    const proposed = await invoke(alice, 'propose_expense_update', change);
    const id = z.object({ draftId: z.string() }).parse(proposed).draftId;
    const review = await ledgerReview(db, alice.actorId, id);
    expect(review).toMatchObject({
      beforeActivity: { ...flight, title: 'Flight' },
      activity: { ...train, title: 'Train' },
    });
    const apply = async (proposal: object) => {
      const form = new FormData();
      form.set('decision', 'apply');
      form.set('proposal', JSON.stringify(proposal));
      return decideLedger(
        db,
        { actorId: alice.actorId, tripId, id, operationId: review!.operationId },
        form,
        vi.fn()
      );
    };
    expect(await apply({ itineraryActivity: flight })).toBe('invalid');
    const permissions = new FormData();
    permissions.set('allTrips', 'on');
    permissions.set(
      'permissions',
      JSON.stringify(['members:read', 'expenses:read', 'expenses:draft', 'expenses:edit'])
    );
    permissions.set('ack:expenses:edit', 'on');
    expect(
      await grants.editPermissions(
        db,
        oauthConfig()!,
        { userId: alice.actorId },
        alice.grantId,
        0,
        permissions
      )
    ).toBe(true);
    expect(await ledgerReview(db, alice.actorId, id)).toBeNull();
    expect(await invoke(alice, 'get_draft_status', { draftId: id })).toMatchObject({
      error: 'NOT_FOUND',
    });
    await expect(apply({})).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(
      (
        await db.collection('expenses').findOne({ _id: new mongo.ObjectId(expenseId) })
      )?.itineraryActivity.toString()
    ).toBe(flight.activityId);
  });

  it('tracks the same stop through a move and detaches deleted stops without deleting expenses or reallocating days', async () => {
    const { flight, train, detail, update } = await linkedExpense();
    const draft = await invoke(
      alice,
      'propose_expense_update',
      await update({ mode: 'basic', itineraryActivity: train })
    );
    const id = z.object({ draftId: z.string() }).parse(draft).draftId;
    const review = await ledgerReview(db, alice.actorId, id);
    const form = new FormData();
    form.set('decision', 'apply');
    form.set('proposal', '{}');
    expect(
      await decideLedger(
        db,
        { actorId: alice.actorId, tripId, id, operationId: review!.operationId },
        form,
        vi.fn()
      )
    ).toBe('applied');
    const [departure, arrival] = await webDays();
    const target = (d: typeof arrival) => ({ id: d.id, revision: d.revision });
    const edit = (edits: object[]) =>
      invoke(alice, 'edit_itinerary', { ...dates, requestId: randomUUID(), edits });
    expect(
      await edit([
        { date: start, expectedDay: target(departure) },
        {
          date: end,
          expectedDay: target(arrival),
          changes: [
            {
              kind: 'update',
              activityId: train.activityId,
              expectedActivityRevision: arrival.activities[0].revision,
              toDate: start,
            },
          ],
        },
      ])
    ).toMatchObject({ status: 'applied' });
    const [moved] = await webDays();
    const stop = moved.activities.find((a) => a.id === train.activityId)!;
    expect(await invoke(alice, 'list_expenses', { activityId: train.activityId })).toMatchObject({
      count: 2,
      total: 160,
    });
    expect(
      await invoke(
        alice,
        'update_expense',
        await update({ mode: 'basic', itineraryActivity: train })
      )
    ).toMatchObject({ error: 'RESOURCE_CHANGED' });
    expect(
      await edit([
        {
          date: start,
          expectedDay: target(moved),
          changes: [
            { kind: 'delete', activityId: stop.id, expectedActivityRevision: stop.revision },
          ],
        },
      ])
    ).toMatchObject({ status: 'applied' });
    const result = await detail();
    expect(result).not.toHaveProperty('expense.activityId');
    expect(result).toMatchObject({ expense: { amount: 80, itineraryDayIds: [flight.dayId] } });
    expect(await invoke(alice, 'list_expenses')).toMatchObject({ count: 2, total: 160 });
  });

  it('rolls back an expense if the linked activity changes after draft review', async () => {
    const { flight, train, update, detail } = await linkedExpense();
    const change = await update({
      mode: 'basic',
      itineraryActivity: train,
      description: 'Updated',
    });
    const id = z
      .object({ draftId: z.string() })
      .parse(await invoke(alice, 'propose_expense_update', change)).draftId;
    const review = await ledgerReview(db, alice.actorId, id);
    const form = new FormData();
    form.set('decision', 'apply');
    form.set('proposal', JSON.stringify({ description: 'Updated' }));
    await db.collection('itinerarydays').updateOne(
      { _id: new mongo.ObjectId(train.dayId) },
      {
        $set: { 'activities.0.title': 'Changed' },
        $inc: { 'activities.0.revision': 1 },
      }
    );
    expect(
      await decideLedger(
        db,
        { actorId: alice.actorId, tripId, id, operationId: review!.operationId },
        form,
        vi.fn()
      )
    ).toBe('conflict');
    expect(await detail()).toMatchObject({
      expense: { activityId: flight.activityId, description: 'Transit' },
    });
  });

  it('retries partial expense batches and restores currency, payer, splits and day links exactly once', async () => {
    const actorId = alice.actorId;
    expect(await invoke(alice, 'append_itinerary_batch', itineraryBatch())).toMatchObject({
      status: 'applied',
    });
    const dayIds = (await webDays()).map((day) => day.id);
    const { revision: expectedRevision } = revision.parse(await invoke(alice, 'list_members'));
    const baseCurrency = 'TWD';
    const fields = {
      description: 'Dinner',
      category: 'food',
      date: start,
      payerId: actorId,
      memberIds: [actorId, bob.actorId],
      split: { mode: 'equal' },
      currency: baseCurrency,
      amount: 100.02,
      exchangeRate: 1,
    };
    const dinner = { ...fields, requestId: randomUUID(), itineraryDayIds: dayIds };
    const foreignDay = oid();
    await db.collection('itinerarydays').insertOne({ _id: foreignDay, trip: oid(), dayNumber: 1 });
    const invalid = {
      ...fields,
      description: 'Tea',
      amount: 20,
      requestId: randomUUID(),
      itineraryDayIds: [foreignDay.toString()],
    };
    const submit = (expenses: (typeof dinner)[]) =>
      invoke(alice, 'create_expenses', { expectedRevision, baseCurrency, expenses });
    const partial = await submit([dinner, invalid]);
    expect(partial).toMatchObject({
      status: 'partial',
      results: [{ status: 'applied' }, { status: 'failed', error: 'ITINERARY_DAY_NOT_FOUND' }],
    });
    expect(await submit([dinner, invalid])).toEqual(partial);
    expect(await db.collection('expenses').countDocuments({ trip })).toBe(1);
    const tea = { ...invalid, requestId: randomUUID(), itineraryDayIds: [] };
    for (const result of await Promise.all([submit([tea]), submit([tea])]))
      expect(result).toMatchObject({ status: 'applied' });
    expect(await db.collection('expenses').countDocuments({ trip })).toBe(2);
    expect(await invoke(alice, 'list_expenses')).toMatchObject({
      count: 2,
      total: 120.02,
      mySpent: 60.01,
    });
    for (const itineraryDayId of dayIds)
      expect(await invoke(alice, 'list_expenses', { itineraryDayId })).toMatchObject({
        total: 100.02,
        count: 1,
        items: [{ itineraryDayIds: dayIds }],
      });
    const webExpenses = async () => {
      const web = await getLedgerExpenses(tripId);
      if (!web.success) throw new Error(web.error);
      return web.data;
    };
    const original = (await webExpenses()).find((e) => e.description === 'Dinner')!;
    expect(original.itinerary_day_ids).toEqual(dayIds);
    const expenseId = original.id;
    const detail = () => invoke(alice, 'get_expense', { expenseId });
    const read = async () => {
      const expense = await withLedgerV2(() => mobileExpense(bob.actorId, tripId, expenseId));
      const budget = await withLedgerV2(() => mobileBudget(actorId, tripId));
      const settlement = await withLedgerV2(() => mobileSettlement(bob.actorId, tripId));
      const web = (await webExpenses()).find((e) => e.id === expenseId)!;
      expect(web).toMatchObject({
        amount: expense.amount,
        payer_id: expense.payerId,
        currency: expense.currency,
        splits: expense.splits.map((s) => ({ user_id: s.userId, share_amount: s.shareAmount })),
      });
      expect(await getLedgerSettlement(tripId)).toMatchObject({
        success: true,
        data: {
          totalExpenses: settlement.totalExpenses,
          transactions: settlement.suggestedTransfers.map(({ fromId, toId, amount }) => ({
            fromId,
            toId,
            amount,
          })),
        },
      });
      expect(await invoke(alice, 'get_settlement')).toMatchObject({
        totalExpenses: settlement.totalExpenses,
        suggestedTransfers: settlement.suggestedTransfers,
      });
      expect(await invoke(alice, 'get_my_budget')).toMatchObject({
        progress: { totalSpent: budget.progress.totalSpent, remaining: budget.progress.remaining },
      });
      return { expense, progress: budget.progress, settlement, links: web.itinerary_day_ids };
    };
    const before = await read();
    expect(before).toMatchObject({
      progress: { totalSpent: 60.01, remaining: 939.99 },
      settlement: {
        totalExpenses: 120.02,
        suggestedTransfers: [{ fromId: bob.actorId, toId: actorId, amount: 60.01 }],
      },
    });
    const change = {
      expenseId,
      baseCurrency,
      requestId: randomUUID(),
      expectedRevision: revision.parse(await detail()).revision,
      changes: {
        ...fields,
        mode: 'split',
        amount: 20,
        currency: 'USD',
        exchangeRate: 30,
        payerId: bob.actorId,
        split: { mode: 'shares', values: [1, 2] },
        itineraryDayIds: [dayIds[1]],
      },
    };
    const edit = () => invoke(alice, 'update_expense', change);
    expect(await edit()).toMatchObject({ status: 'applied' });
    // Alice owes USD 6.67 × 30 plus TWD 10 for tea. She paid the full TWD 20 for tea.
    expect(await read()).toMatchObject({
      expense: {
        amount: 600,
        currency: 'USD',
        originalAmount: 20,
        payerId: bob.actorId,
        splits: [
          { userId: actorId, shareAmount: 200.1 },
          { userId: bob.actorId, shareAmount: 399.9 },
        ],
      },
      progress: { totalSpent: 210.1, remaining: 789.9 },
      settlement: {
        totalExpenses: 620,
        suggestedTransfers: [{ fromId: actorId, toId: bob.actorId, amount: 190.1 }],
      },
      links: [dayIds[1]],
    });
    const updates = () =>
      recentActivity(db, actorId, [alice.grantId], { tripId, feature: 'expenseUpdate' });
    const [entry] = await updates();
    expect(await activityDetail(db, actorId, entry)).toMatchObject({ canUndo: true });
    expect(await activityDetail(db, bob.actorId, entry)).toBeNull();
    await expect(undoActivity(db, bob.actorId, entry)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const undo = () => undoActivity(db, actorId, entry);
    await Promise.all([undo(), undo()]);
    expect(await edit()).toMatchObject({ status: 'applied' });
    expect(await read()).toEqual(before);
    expect(await updates()).toMatchObject([{ restoredAt: expect.any(Date), status: 'applied' }]);
    expect(
      await db.collection('activitylogs').countDocuments({ trip, type: 'expense_updated' })
    ).toBe(2);
  });

  it.each(['peer edit', 'missing day'])(
    'rejects stale expense undo after a %s without a partial restore',
    async (reason) => {
      const { actorId, grantId } = alice;
      await invoke(alice, 'append_itinerary_batch', itineraryBatch());
      const [day] = await webDays();
      const baseCurrency = 'TWD';
      expect(
        await invoke(alice, 'create_expense', {
          requestId: randomUUID(),
          expectedRevision: revision.parse(await invoke(alice, 'list_members')).revision,
          description: 'Dinner',
          category: 'food',
          date: start,
          payerId: actorId,
          memberIds: [actorId, bob.actorId],
          split: { mode: 'equal' },
          baseCurrency,
          currency: baseCurrency,
          amount: 100,
          exchangeRate: 1,
          itineraryDayIds: [day.id],
        })
      ).toMatchObject({ status: 'applied' });
      const expenseId = (await db.collection('expenses').findOne({ trip }))!._id.toString();
      const detail = () => invoke(alice, 'get_expense', { expenseId });
      const edit = async (grant: OAuthGrant, description: string) =>
        invoke(grant, 'update_expense', {
          expenseId,
          baseCurrency,
          requestId: randomUUID(),
          expectedRevision: revision.parse(await detail()).revision,
          changes: { mode: 'basic', description, itineraryDayIds: [] },
        });
      expect(await edit(alice, 'Lunch')).toMatchObject({ status: 'applied' });
      const updates = () =>
        recentActivity(db, actorId, [grantId], { tripId, feature: 'expenseUpdate' });
      const [entry] = await updates();
      if (reason === 'peer edit') {
        expect(await edit(bob, 'Breakfast')).toMatchObject({ status: 'applied' });
      } else {
        // Simulate the original day disappearing after the expense was unlinked.
        await db.collection('itinerarydays').deleteOne({ _id: new mongo.ObjectId(day.id), trip });
      }
      const before = await detail();
      expect(before).toMatchObject({
        expense: {
          description: reason === 'peer edit' ? 'Breakfast' : 'Lunch',
          itineraryDayIds: [],
        },
      });
      await expect(undoActivity(db, actorId, entry)).rejects.toMatchObject({
        code: reason === 'peer edit' ? 'CONFLICT' : 'VALIDATION_ERROR',
      });
      expect(await detail()).toEqual(before);
      expect(await updates()).toEqual([entry]);
    }
  );

  it.each(['note', 'checklist'] as const)(
    'replays a direct %s request committed during its retry',
    async (kind) => {
      const { revision: expectedRevision } = revision.parse(
        await invoke(bob, 'list_' + kind + 's')
      );
      const proposal = kind === 'note' ? { text: 'Train' } : { title: 'Trip', items: ['Passport'] };
      const requestId = randomUUID();
      const send = () =>
        invoke(bob, 'create_' + kind, { requestId, expectedRevision, ...proposal });
      const result = await duringRetry(send, async () => {
        expect(await send()).toMatchObject({ requestId, status: 'applied' });
      });
      expect(result).toMatchObject({ requestId, status: 'applied' });
      const changed = kind === 'note' ? { text: 'Bus' } : { title: 'Trip', items: ['Camera'] };
      expect(
        await invoke(bob, 'create_' + kind, { requestId, expectedRevision, ...changed })
      ).toMatchObject({ error: 'REQUEST_ID_REUSED' });
      expect(await db.collection(kind + 's').countDocuments({ trip })).toBe(1);
      expect(await history(bob)).toMatchObject([{ source: kind, status: 'applied', direct: true }]);
    }
  );

  it.each([
    'set_my_budget',
    'create_virtual_member',
    'update_trip',
    'update_expense',
    'record_repayment',
  ] as const)('replays a direct %s committed before the revision check', async (tool) => {
    const version = async (read: string) => revision.parse(await invoke(alice, read)).revision;
    const requestId = randomUUID();
    const baseCurrency = 'TWD';
    async function input() {
      switch (tool) {
        case 'set_my_budget':
          return {
            requestId,
            expectedRevision: await version('get_my_budget'),
            baseCurrency,
            setTotal: 1200,
          };
        case 'create_virtual_member':
          return {
            requestId,
            expectedRevision: await version('list_members'),
            displayName: 'Charlie',
          };
        case 'update_trip':
          return {
            requestId,
            expectedRevision: await version('get_trip_settings'),
            changes: { name: 'Kyoto winter' },
          };
        case 'update_expense':
          return (await linkedExpense()).update({ mode: 'basic', description: 'New pass' });
        case 'record_repayment':
          await sharedPurchase(80);
          return {
            requestId,
            expectedRevision: await version('get_settlement'),
            baseCurrency,
            fromId: bob.actorId,
            toId: alice.actorId,
            amount: 40,
          };
      }
    }
    const args = await input();
    const send = () => invoke(alice, tool, args);
    const initial = await history(alice);
    const expected = { requestId: args.requestId, status: 'applied', tripId };
    const result = await duringRetry(send, async () => {
      expect(await send()).toEqual(expected);
    });
    expect(result).toEqual(expected);
    expect(await history(alice)).toHaveLength(initial.length + 1);
  });

  it('rechecks the grant when a revocation commits during a checklist confirmation', async () => {
    const list = await pending(bob, 'checklist');
    const original = mongo.Collection.prototype.updateOne;
    let revoked = false;
    const race = vi
      .spyOn(mongo.Collection.prototype, 'updateOne')
      .mockImplementation(async function (this: mongo.Collection, ...args) {
        if (!revoked && this.collectionName === 'mcpoauthgrants' && args[2]?.session) {
          revoked = true;
          await grants.revokeGrant(db, bob.actorId, bob.grantId);
        }
        return original.apply(this, args);
      });
    try {
      await expect(list.apply()).rejects.toMatchObject({ code: 'FORBIDDEN' });
    } finally {
      race.mockRestore();
    }
    expect(revoked).toBe(true);
    expect(await db.collection('checklists').countDocuments({ trip })).toBe(0);
    expect(await history(bob)).toHaveLength(0);
  });
});
