// @vitest-environment node
import bcrypt from 'bcryptjs';
import { randomUUID } from 'node:crypto';
import { mongo } from 'mongoose';
import { describe, it, expect, vi } from 'vitest';
import { activityDetail, undoActivity } from '@/lib/mcp/activityDetail';
import { recentActivity } from '@/lib/mcp/activity';
import { budgetReview, decideBudget } from '@/lib/mcp/budgetDrafts';
import { decideTrip, tripReview } from '@/lib/mcp/tripDrafts';
import { callTool } from '@/lib/mcp/tools';
import { dbConnect } from '@/lib/mongodb';
import type { ReadGrant } from '@/lib/mcp/access';
import { authorizationRequest, hash } from '@/lib/mcp/oauth/config';
import {
  approve,
  editPermissions,
  connections,
  exchange,
  resolveAccess,
  revokeGrant,
} from '@/lib/mcp/oauth/grants';

vi.mock('@/lib/mongodb', () => ({ dbConnect: vi.fn() }));
vi.mock('@/lib/env', () => ({
  getEnv: () => ({ JWT_SECRET: 'test-only-mcp-integration-secret-for-budget' }),
}));
const uri = process.env.MONGODB_MEMBER_TEST_URI;
const allowed = process.env.MONGODB_MEMBER_TEST_ALLOW_WRITES === '1';
if ((uri || allowed) && !(uri && allowed)) throw new Error('Isolated URI and opt-in required');

describe.skipIf(!uri || !allowed)('MCP read isolation on a replica set', () => {
  it('intersects grants and memberships, redacts private data and observes revocation', async () => {
    const client = await new mongo.MongoClient(uri!).connect();
    const db = client.db('tb_mcp_' + randomUUID().replaceAll('-', ''));
    let owned = false;
    try {
      expect((await db.admin().command({ hello: 1 })).setName).toBeTruthy();
      expect(await db.listCollections().toArray()).toHaveLength(0);
      await db.createCollection('verification_owner');
      owned = true;
      vi.mocked(dbConnect).mockResolvedValue({ connection: { db } } as unknown as Awaited<
        ReturnType<typeof dbConnect>
      >);
      const actor = new mongo.ObjectId(),
        peer = new mongo.ObjectId(),
        trip = new mongo.ObjectId(),
        other = new mongo.ObjectId();
      const tripId = trip.toHexString();
      const access: ReadGrant = {
        actorId: actor.toHexString(),
        trips: [
          { tripId, scopes: ['budget:read', 'budget:draft', 'itinerary:read', 'budget:write'] },
          { tripId: other.toHexString(), scopes: ['budget:read'] },
        ],
      };
      const peerMember = { user: peer, budget: { total: 987654, categories: [] } };
      await db.collection('trips').insertMany([
        {
          _id: trip,
          name: 'Ski',
          startDate: new Date('2027-01-09'),
          members: [{ user: actor }, peerMember],
          hashCode: 'private',
        },
        { _id: other, name: 'private', members: [peerMember] },
        { _id: new mongo.ObjectId(), name: 'private', members: [{ user: actor }] },
      ]);
      await db.collection('itinerarydays').insertMany(
        [1, 3].map((dayNumber) => ({
          trip,
          dayNumber,
          revision: 1,
          title: 'Trip day',
          content: 'private',
          activities: [
            {
              _id: new mongo.ObjectId(),
              title: 'Train',
              time: '22:00',
              endDayOffset: 1,
              confirmationCode: 'private',
              note: 'private',
              attachments: [{ key: 'private' }],
            },
          ],
        }))
      );
      const list = await callTool(access, 'list_trips', {});
      expect(list).toMatchObject({
        structuredContent: { trips: [{ tripId, name: 'Ski', baseCurrency: 'TWD' }] },
      });
      const itinerary = await callTool(access, 'get_itinerary', {
        tripId,
        from: '2027-01-11',
        to: '2027-01-11',
      });
      expect(itinerary).toMatchObject({
        structuredContent: {
          days: [
            { dayNumber: 3, date: '2027-01-11', activities: [{ title: 'Train', endDayOffset: 1 }] },
          ],
        },
      });
      const budget = await callTool(access, 'get_my_budget', { tripId });
      expect(budget).toMatchObject({
        structuredContent: { budget: null, progress: { remaining: null } },
      });
      expect(JSON.stringify([list, itinerary, budget])).not.toMatch(/private|987654/);
      const hidden = await callTool(access, 'get_my_budget', { tripId: other.toHexString() });
      expect(hidden).toMatchObject({ isError: true, content: [{ text: 'NOT_FOUND' }] });
      expect(
        await db.collection('trips').countDocuments({ expenseDeliveryFence: { $exists: true } })
      ).toBe(0);
      await db
        .collection('users')
        .insertMany([{ _id: actor, password: await bcrypt.hash('test-only', 4) }, { _id: peer }]);
      const issuer = 'https://budget.example';
      const resource = issuer + '/api/mcp';
      const redirect_uri = 'https://test.example/callback';
      const config = {
        issuer,
        resource,
        clients: [{ id: 'test', name: 'Test', redirectUris: [redirect_uri] }],
      };
      vi.stubEnv('APP_URL', issuer);
      vi.stubEnv('MCP_OAUTH_CLIENTS', JSON.stringify(config.clients));
      const code_verifier = 'x'.repeat(50);
      const request = authorizationRequest(config, {
        response_type: 'code',
        client_id: 'test',
        redirect_uri,
        state: 'test',
        resource,
        code_challenge: hash(code_verifier),
        code_challenge_method: 'S256',
        scope: 'trips:read budget:read budget:draft itinerary:read budget:write offline_access',
      })!;
      const owner = { userId: access.actorId };
      expect(await approve(db, config, request, owner, access.trips, randomUUID())).toBeNull();
      const issue = async () => {
        const code = await approve(db, config, request, owner, [access.trips[0]], randomUUID());
        expect(code).toBeTruthy();
        return new URLSearchParams({
          grant_type: 'authorization_code',
          resource,
          code_verifier,
          redirect_uri,
          code: code!,
        });
      };
      const race = await issue();
      const redeem = (form: URLSearchParams) => exchange(db, config, 'test', form);
      const results = await Promise.all([redeem(race), redeem(race)]);
      expect(results.filter(Boolean)).toHaveLength(1);
      expect(await resolveAccess(db, config, results.find(Boolean)!.access_token)).toBeNull();
      const tokens = await redeem(await issue());
      const grants = await connections(db, access.actorId, 0);
      expect(grants).toHaveLength(1);
      expect(await connections(db, peer.toHexString(), 0)).toEqual([]);
      await revokeGrant(db, peer.toHexString(), grants[0]._id);
      const read = () => resolveAccess(db, config, tokens!.access_token);
      expect(await read()).toMatchObject({ actorId: access.actorId, trips: [access.trips[0]] });
      const connected = await read();
      if (!connected || connected === 'limited') throw new Error('Expected active grant');
      const expectedRevision = JSON.parse(budget!.content[0].text).revision;
      const requestDraft = async () => {
        const proposal = await callTool(connected, 'propose_my_budget', {
          tripId,
          requestId: randomUUID(),
          baseCurrency: 'TWD',
          expectedRevision,
          setTotal: 50000,
        });
        expect(proposal).toMatchObject({ structuredContent: { status: 'pending' } });
        const { draftId } = JSON.parse(proposal!.content[0].text);
        expect(await budgetReview(db, peer.toHexString(), draftId)).toBeNull();
        return (await budgetReview(db, access.actorId, draftId))!;
      };
      const review = await requestDraft(),
        stale = await requestDraft();
      expect(await db.collection('mutationrequests').countDocuments()).toBe(0);
      expect(await callTool(connected, 'get_my_budget', { tripId })).toMatchObject({
        structuredContent: { budget: null },
      });
      const form = new FormData();
      form.set('decision', 'apply');
      form.set('amount:total', '48000.25');
      expect(
        await Promise.all([decideBudget(db, review, form), decideBudget(db, review, form)])
      ).toEqual(['applied', 'applied']);
      expect(await db.collection('mutationrequests').countDocuments()).toBe(1);
      expect(await decideBudget(db, stale, form)).toBe('conflict');
      const history = await recentActivity(db, access.actorId, [grants[0]._id]);
      expect(history).toHaveLength(2);
      expect(history.map((entry) => entry.status).sort()).toEqual(['applied', 'conflict']);
      expect(await recentActivity(db, peer.toHexString(), [grants[0]._id])).toEqual([]);
      expect(await callTool(connected, 'get_my_budget', { tripId })).toMatchObject({
        structuredContent: { budget: { total: 48000.25 } },
      });
      expect(
        await callTool(connected, 'get_draft_status', { tripId, draftId: review.id })
      ).toMatchObject({ structuredContent: { status: 'applied' } });
      expect((await db.collection('trips').findOne({ _id: trip }))!.members[1].budget.total).toBe(
        987654
      );
      const latest = await callTool(connected, 'get_my_budget', { tripId });
      const input = {
        tripId,
        requestId: randomUUID(),
        baseCurrency: 'TWD',
        setTotal: 51000,
        expectedRevision: JSON.parse(latest!.content[0].text).revision,
      };
      const count = await db.collection('mutationrequests').countDocuments();
      const run = () => callTool(connected, 'set_my_budget', input);
      for (const result of await Promise.all([run(), run()]))
        expect(result?.structuredContent).toEqual({
          tripId,
          requestId: input.requestId,
          status: 'applied',
        });
      expect(await db.collection('mutationrequests').countDocuments()).toBe(count + 1);
      expect(await callTool(connected, 'get_my_budget', { tripId })).toMatchObject({
        structuredContent: { budget: { total: 51000 } },
      });
      expect(
        (await recentActivity(db, access.actorId, [grants[0]._id])).filter((entry) => entry.direct)
      ).toHaveLength(1);
      const prior = { source: 'budget', id: review.id };
      expect(await activityDetail(db, access.actorId, prior)).toMatchObject({
        changes: [{ field: 'total', before: null, after: 48000.25 }],
      });
      await expect(undoActivity(db, access.actorId, prior)).rejects.toThrow('CONFLICT');
      const direct = (await recentActivity(db, access.actorId, [grants[0]._id])).find(
        (entry) => entry.direct
      )!;
      const restore = () => undoActivity(db, access.actorId, { source: 'budget', id: direct.id });
      await Promise.all([restore(), restore()]);
      expect(await db.collection('mutationrequests').countDocuments()).toBe(count + 2);
      expect(await activityDetail(db, access.actorId, direct)).toMatchObject({
        canUndo: false,
        restoredAt: expect.any(Date),
      });
      expect(await run()).toMatchObject({ structuredContent: { status: 'applied' } });
      expect(await callTool(connected, 'get_my_budget', { tripId })).toMatchObject({
        structuredContent: { budget: { total: 48000.25 } },
      });
      await db.collection('trips').updateOne({ _id: trip }, { $set: { members: [peerMember] } });
      expect(await activityDetail(db, access.actorId, prior)).toBeNull();
      expect(await budgetReview(db, access.actorId, review.id)).toBeNull();
      await expect(decideBudget(db, review, form)).rejects.toThrow('FORBIDDEN');
      const afterExit = await read();
      if (!afterExit || afterExit === 'limited') throw new Error('Expected active grant');
      expect(await callTool(afterExit, 'list_trips', {})).toMatchObject({
        structuredContent: { trips: [] },
      });
      expect(await callTool(afterExit, 'get_my_budget', { tripId })).toEqual(hidden);
      const permissions = new FormData();
      permissions.set('allTrips', 'on');
      permissions.set('password', 'test-only');
      permissions.set('permissions', JSON.stringify(['budget:read']));
      const edit = () => editPermissions(db, config, owner, grants[0]._id, 0, permissions);
      expect((await Promise.all([edit(), edit()])).filter(Boolean)).toHaveLength(1);
      const newTrip = new mongo.ObjectId();
      await db
        .collection('trips')
        .insertOne({ _id: newTrip, name: 'Future', members: [{ user: actor }] });
      const updated = await read();
      if (!updated || updated === 'limited') throw new Error('Expected active grant');
      expect(updated.trips).toHaveLength(2);
      expect(updated.trips).toContainEqual({ tripId: newTrip.toString(), scopes: ['budget:read'] });
      expect(updated.trips.some((t) => t.tripId === tripId || t.tripId === other.toString())).toBe(
        false
      );
      await revokeGrant(db, access.actorId, grants[0]._id);
      expect(await read()).toBeNull();
      expect(await connections(db, access.actorId, 0)).toEqual([]);
      expect(await callTool(access, 'get_my_budget', { tripId })).toEqual(hidden);
      expect(await callTool(access, 'get_itinerary', { tripId })).toEqual(hidden);
      expect(await callTool(access, 'list_trips', {})).toMatchObject({
        structuredContent: { trips: [] },
      });

      const tripScopes = [
        'trip-create:draft',
        'trip-create:write',
        'trip-settings:read',
        'trip-settings:draft',
        'trip-settings:write',
      ] as const;
      const tripCode = await approve(
        db,
        config,
        { ...request, requested: ['trips:read', ...tripScopes] },
        owner,
        { allTripScopes: [...tripScopes] },
        randomUUID()
      );
      const tripTokens = await redeem(
        new URLSearchParams({
          grant_type: 'authorization_code',
          resource,
          code_verifier,
          redirect_uri,
          code: tripCode!,
        })
      );
      const tripAccess = async () => {
        const current = await resolveAccess(db, config, tripTokens!.access_token);
        if (!current || current === 'limited') throw new Error('Missing trip grant');
        return current;
      };
      const beforeCreation = await tripAccess();
      const create = { requestId: randomUUID(), name: 'New trip', baseCurrency: 'JPY' };
      const runCreate = () => callTool(beforeCreation, 'create_trip', create);
      const created = await Promise.all([runCreate(), runCreate()]);
      expect(created[0]).toMatchObject({ structuredContent: { status: 'applied' } });
      expect(created[1]).toEqual(created[0]);
      expect(await db.collection('trips').countDocuments({ name: 'New trip' })).toBe(1);
      const createdId = JSON.parse(created[0]!.content[0].text).tripId;
      const current = await tripAccess();
      const settings = await callTool(current, 'get_trip_settings', { tripId: createdId });
      const update = {
        tripId: createdId,
        expectedRevision: JSON.parse(settings!.content[0].text).revision,
        requestId: randomUUID(),
        changes: { name: 'First' },
      };
      const draft = await callTool(current, 'propose_trip_update', update);
      const id = JSON.parse(draft!.content[0].text).draftId;
      const operationId = (await tripReview(db, access.actorId, id))!.operationId;
      const raceUpdate = (name: string) =>
        callTool(current, 'update_trip', { ...update, requestId: randomUUID(), changes: { name } });
      const competing = await Promise.all([raceUpdate('A'), raceUpdate('B')]);
      expect(competing.filter((r) => r && 'isError' in r)).toHaveLength(1);
      expect(competing).toContainEqual(
        expect.objectContaining({
          structuredContent: expect.objectContaining({ error: 'RESOURCE_CHANGED' }),
        })
      );
      const apply = new FormData();
      apply.set('decision', 'apply');
      apply.set('name', 'First');
      expect(
        await decideTrip(db, { actorId: access.actorId, id, operationId }, apply)
      ).toMatchObject({ status: 'conflict' });
      expect(
        (await db.collection('trips').findOne({ _id: new mongo.ObjectId(createdId) }))?.name
      ).toMatch(/^[AB]$/);
    } finally {
      vi.unstubAllEnvs();
      try {
        if (owned) await db.dropDatabase();
      } finally {
        await client.close();
      }
    }
  });
});
