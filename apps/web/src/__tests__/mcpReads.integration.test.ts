// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { mongo } from 'mongoose';
import { describe, it, expect, vi } from 'vitest';
import { callTool } from '@/lib/mcp/tools';
import { dbConnect } from '@/lib/mongodb';
import type { ReadGrant } from '@/lib/mcp/localGrant';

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
          { tripId, scopes: ['budget:read', 'itinerary:read'] },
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
      await db.collection('trips').updateOne({ _id: trip }, { $set: { members: [peerMember] } });
      expect(await callTool(access, 'get_my_budget', { tripId })).toEqual(hidden);
      expect(await callTool(access, 'get_itinerary', { tripId })).toEqual(hidden);
      expect(await callTool(access, 'list_trips', {})).toMatchObject({
        structuredContent: { trips: [] },
      });
    } finally {
      try {
        if (owned) await db.dropDatabase();
      } finally {
        await client.close();
      }
    }
  });
});
