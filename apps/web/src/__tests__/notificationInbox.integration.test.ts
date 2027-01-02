// @vitest-environment node
import { randomUUID } from 'node:crypto';
import mongoose, { Types } from 'mongoose';
import bcrypt from 'bcryptjs';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { inboxSchema, inboxResultSchema, type InboxCommand } from '@travel-budget/contracts';
import { Friendship, Notification, Trip, User, type NotificationType } from '@/models';
import { loginMobile } from '@/lib/mobile/session';
import { GET, PATCH } from '@/app/api/v2/me/notifications/route';
import { GET as count } from '@/app/api/v2/me/notifications/unread-count/route';
import {
  getNotifications,
  getUnreadNotificationCount,
  markNotificationRead,
  markAllNotificationsRead,
} from '@/actions/notification.actions';

const h = vi.hoisted(() => ({ actor: '' }));
vi.mock('@/lib/env', () => ({
  getEnv: () => ({ JWT_SECRET: 'isolated-inbox-secret-at-least-32-characters' }),
}));
vi.mock('@/lib/mongodb', () => ({ dbConnect: async () => mongoose }));
vi.mock('@/lib/auth', () => ({ getSession: async () => ({ userId: h.actor }) }));

const uri = process.env.MONGODB_MEMBER_TEST_URI;
const allowed = process.env.MONGODB_MEMBER_TEST_ALLOW_WRITES === '1';
if ((uri || allowed) && !(uri && allowed)) throw Error('Requires isolated URI and write opt-in');
const oid = () => new Types.ObjectId();

describe.skipIf(!uri || !allowed)('shared notification inbox on an owned database', () => {
  let owned = false;
  let token: string, trip: Types.ObjectId, peer: Types.ObjectId;
  const now = new Date();
  beforeAll(async () => {
    await mongoose.connect(uri!, {
      autoCreate: false,
      autoIndex: false,
      dbName: `tb_inbox_${randomUUID().replaceAll('-', '')}`,
    });
    expect(await mongoose.connection.db!.listCollections().toArray()).toHaveLength(0);
    await mongoose.connection.db!.createCollection('verification_owner');
    owned = true;
    await Notification.syncIndexes();
  });
  afterAll(async () => {
    try {
      if (owned) await mongoose.connection.db!.dropDatabase();
    } finally {
      await mongoose.disconnect();
    }
  });
  beforeEach(async () => {
    const username = oid().toString();
    const user = await User.create({
      username,
      displayName: 'A',
      email: username + '@example.invalid',
      password: await bcrypt.hash('password', 4),
      isVirtual: false,
    });
    h.actor = user._id.toString();
    peer = oid();
    trip = oid();
    await Trip.collection.insertOne({
      _id: trip,
      members: [
        { user: user._id, role: 'member' },
        { user: peer, role: 'admin' },
      ],
    });
    token = (await loginMobile(username, 'password')).accessToken;
  });
  const req = (body?: unknown, access = token) =>
    new Request('https://example.invalid/api/v2/me/notifications', {
      method: body ? 'PATCH' : 'GET',
      headers: { Authorization: `Bearer ${access}`, 'Content-Type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  async function item(type: NotificationType, extra: Record<string, unknown> = {}) {
    const _id = oid();
    await Notification.collection.insertOne({
      _id,
      user: new Types.ObjectId(h.actor),
      actor: peer,
      actorName: 'A',
      ...(!type.startsWith('friend_') ? { trip } : {}),
      tripName: 'Tokyo',
      type,
      read: false,
      createdAt: now,
      meta: { description: 'Lunch', amount: 901, comment_body: 'private', url: 'private' },
      ...extra,
    });
    return _id.toString();
  }
  const list = async () => inboxSchema.parse((await (await GET(req())).json()).data);
  const read = async (body: InboxCommand) =>
    inboxResultSchema.parse((await (await PATCH(req(body))).json()).data);
  it('keeps the friend badge independent of read and historical notification counts', async () => {
    const id = await item('friend_request');
    const relation = await Friendship.create({ requester: peer, recipient: h.actor });
    await markNotificationRead(id);
    expect(await getUnreadNotificationCount(h.actor)).toMatchObject({
      data: { count: 0, friendRequests: 1 },
    });
    await Friendship.updateOne({ _id: relation._id }, { $set: { status: 'accepted' } });
    await item('friend_request');
    expect(await getUnreadNotificationCount(h.actor)).toMatchObject({
      data: { count: 1, friendRequests: 0 },
    });
  });
  it('shares summaries and read state in both directions without delivery metadata', async () => {
    const id = await item('expense_comment_added');
    const friend = await item('friend_request');
    const inbox = await list();
    expect(inbox).toEqual({
      unreadCount: 2,
      items: [
        {
          id: friend,
          type: 'friend_request',
          tripId: null,
          actorName: 'A',
          read: false,
          createdAt: now.toISOString(),
        },
        {
          id,
          type: 'expense_comment_added',
          actorName: 'A',
          read: false,
          tripId: trip.toString(),
          tripName: 'Tokyo',
          description: 'Lunch',
          createdAt: now.toISOString(),
        },
      ],
    });
    expect(await getNotifications()).toEqual({ success: true, data: inbox });
    expect(await read({ action: 'open', id })).toEqual({
      target: 'expenses',
      tripId: trip.toString(),
    });
    expect(await getUnreadNotificationCount()).toEqual({
      success: true,
      data: { count: 1, friendRequests: 0 },
    });
    expect(await markNotificationRead(friend)).toEqual({
      success: true,
      data: { target: 'friends' },
    });
    expect((await (await count(req())).json()).data).toEqual({ count: 0 });
    expect((await list()).items.every((n) => n.read)).toBe(true);
  });
  it('rechecks an already read tap, counts and bulk writes after removal even if old records remain', async () => {
    const a = await item('expense_added');
    const b = await item('payment_recorded');
    const c = await item('friend_accepted');
    expect(await read({ action: 'open', id: a })).toMatchObject({ target: 'expenses' });
    expect((await list()).items).toHaveLength(3);
    await Trip.updateOne({ _id: trip }, { $pull: { members: { user: h.actor } } });
    expect(await list()).toEqual({ unreadCount: 1, items: [expect.objectContaining({ id: c })] });
    expect(await getUnreadNotificationCount()).toMatchObject({ data: { count: 1 } });
    expect(await markNotificationRead(a)).toMatchObject({ success: false, code: 'NOT_FOUND' });
    expect((await PATCH(req({ action: 'open', id: a }))).status).toBe(404);
    expect((await PATCH(req({ action: 'all', throughId: b }))).status).toBe(404);
    expect(await markAllNotificationsRead(c)).toMatchObject({ success: true });
    expect((await Notification.findById(b))?.read).toBe(false);
  });
  it('isolates recipients, malformed associations and deleting or absent trips', async () => {
    const foreign = await item('friend_accepted', { user: peer });
    await item('expense_added', { trip: oid() });
    await item('payment_recorded', { trip: null });
    await item('friend_request', { trip });
    await item('member_joined');
    await Trip.updateOne({ _id: trip }, { $set: { expenseDeliveryDeleting: true } });
    expect(await list()).toEqual({ unreadCount: 0, items: [] });
    for (const id of [foreign, oid().toString()]) {
      expect((await PATCH(req({ action: 'open', id }))).status).toBe(404);
      expect(await markAllNotificationsRead(id)).toMatchObject({
        success: false,
        code: 'NOT_FOUND',
      });
    }
    expect((await Notification.findById(foreign))?.read).toBe(false);
  });
  it('bounds the preview but counts all, and retries use the original (time, id) cutoff', async () => {
    for (let i = 0; i < 31; i++) await item('member_joined');
    const page = await list();
    expect(page.items).toHaveLength(30);
    expect(page.unreadCount).toBe(31);
    const throughId = page.items[0].id;
    const later = await item('payment_recorded');
    await item('expense_added', { createdAt: new Date(now.getTime() + 1) });
    expect(await read({ action: 'all', throughId })).toEqual({ target: 'all' });
    expect(await markAllNotificationsRead(throughId)).toMatchObject({ success: true });
    expect(await getUnreadNotificationCount()).toMatchObject({ data: { count: 2 } });
    expect(await read({ action: 'open', id: later })).toEqual({
      target: 'settlement',
      tripId: trip.toString(),
    });
    expect(await read({ action: 'open', id: throughId })).toEqual({
      target: 'trip',
      tripId: trip.toString(),
    });
  });
  it('accepts concurrent opens without extra writes or a negative unread count', async () => {
    const id = await item('friend_accepted');
    const [a, b] = await Promise.all([read({ action: 'open', id }), markNotificationRead(id)]);
    expect(a).toEqual({ target: 'friends' });
    expect(b).toEqual({ success: true, data: a });
    expect((await list()).unreadCount).toBe(0);
  });
  it('requires mobile auth, rejects forged commands and never caches success or failure', async () => {
    const id = await item('expense_added');
    for (const route of [GET, count, PATCH]) {
      const response = await route(req(undefined, 'invalid'));
      expect(response.status).toBe(401);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(response.headers.get('vary')).toBe('Authorization');
    }
    for (const body of [
      { action: 'open', id, user: peer },
      { action: 'all' },
      { action: 'open', id: 'bad' },
    ])
      expect((await PATCH(req(body))).status).toBe(400);
    expect(await markNotificationRead('bad')).toMatchObject({
      success: false,
      code: 'VALIDATION_ERROR',
    });
    for (const response of [
      await GET(req()),
      await count(req()),
      await PATCH(req({ action: 'open', id })),
    ]) {
      expect(response.status).toBe(200);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(response.headers.get('vary')).toBe('Authorization');
    }
  });
});
