// @vitest-environment node
import { up, down } from '../../migrations/20270102120000-friend-invitations.js';
import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { friendsSchema } from '@travel-budget/contracts';
import { Friendship, User, Trip } from '@/models';
import { tripInviterMarker } from '@/lib/tripInviter';
import { inviteFriend, acceptFriend, deleteFriend } from '@/lib/friends';
import {
  getFriends,
  getSharedFriendTrips,
  takeTripFriendPrompt,
  getFriendLink,
  changeFriendLink,
  findFriend,
  resendFriendRequest,
  blockFriendInvites,
  getBlockedFriends,
  unblockFriendInvites,
  sendFriendRequest,
  declineFriendRequest,
  removeFriend,
} from '@/actions/friend.actions';
import { loginMobile } from '@/lib/mobile/session';
import { GET, POST } from '@/app/api/v2/me/friends/route';
import { POST as command } from '@/app/api/v2/me/friends/[friendshipId]/route';
const h = vi.hoisted(() => ({ actor: '', notify: vi.fn() }));
vi.mock('@/lib/env', () => ({
  getEnv: () => ({ JWT_SECRET: 'isolated-friends-secret-at-least-32-characters' }),
}));
vi.mock('@/lib/mongodb', () => ({ dbConnect: async () => mongoose }));
vi.mock('@/lib/auth', () => ({
  getSession: async () => ({ userId: h.actor }),
  createSession: vi.fn(),
  deleteSession: vi.fn(),
}));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/notify', () => ({ notify: h.notify }));
const uri = process.env.MONGODB_MEMBER_TEST_URI;
const allowed = process.env.MONGODB_MEMBER_TEST_ALLOW_WRITES === '1';
if ((uri || allowed) && !(uri && allowed)) throw Error('Requires isolated URI and write opt-in');
describe.skipIf(!uri || !allowed)('M4b relationships on an owned database', () => {
  let owned = false,
    peer = '',
    outsider = '',
    virtual = '';
  let token: Awaited<ReturnType<typeof loginMobile>>;
  beforeAll(async () => {
    await mongoose.connect(uri!, {
      autoCreate: false,
      autoIndex: false,
      dbName: `tb_friends_${randomUUID().replaceAll('-', '')}`,
    });
    expect(await mongoose.connection.db!.listCollections().toArray()).toHaveLength(0);
    await mongoose.connection.db!.createCollection('verification_owner');
    owned = true;
    await Friendship.syncIndexes();
    await User.syncIndexes();
    await up(mongoose.connection.db!);
  });
  afterAll(async () => {
    try {
      if (owned) await mongoose.connection.db!.dropDatabase();
    } finally {
      await mongoose.disconnect();
    }
  });
  beforeEach(async () => {
    vi.clearAllMocks();
    h.notify.mockResolvedValue(undefined);
    for (const name of [
      'users',
      'friendships',
      'mobilesessions',
      'mobileloginattempts',
      'trips',
      'friendpreferences',
      'friendlimits',
    ])
      await mongoose.connection.db!.collection(name).deleteMany({});
    const password = await bcrypt.hash('password', 10);
    const users = await User.create(
      ['alice', 'bob', 'carol', 'virtual'].map((username) => ({
        username,
        displayName: username,
        email: `${username}@example.invalid`,
        password,
        isVirtual: username === 'virtual',
      }))
    );
    [h.actor, peer, outsider, virtual] = users.map((u) => u._id.toString());
    token = await loginMobile('alice', 'password');
  });
  const req = (body?: unknown, access = token.accessToken) =>
    new Request('https://example.invalid/api/v2/me/friends', {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${access}`, 'Content-Type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  const act = (id: string, action: string, access = token.accessToken) =>
    command(req({ action }, access), { params: Promise.resolve({ friendshipId: id }) });
  it('shares Web/native current relationships with public identity only, no-store and actor isolation', async () => {
    expect((await sendFriendRequest(peer)).success).toBe(true);
    const first = await GET(req());
    expect(first.status).toBe(200);
    expect(first.headers.get('cache-control')).toBe('no-store');
    expect(first.headers.get('vary')).toBe('Authorization');
    const current = friendsSchema.parse((await first.json()).data);
    expect(current.outgoing).toHaveLength(1);
    expect(Object.keys(current.outgoing[0].user).sort()).toEqual([
      'avatarUrl',
      'displayName',
      'id',
      'username',
    ]);
    const bob = await loginMobile('bob', 'password');
    expect((await act(current.outgoing[0].id, 'accept', bob.accessToken)).status).toBe(200);
    expect((await getFriends()).success).toBe(true);
    expect(friendsSchema.parse((await (await GET(req())).json()).data).friends).toHaveLength(1);
    expect((await removeFriend(current.outgoing[0].id)).success).toBe(true);
    expect(friendsSchema.parse((await (await GET(req())).json()).data)).toEqual({
      friends: [],
      incoming: [],
      outgoing: [],
    });
  });
  it('duplicate and opposite-direction concurrent invitations keep one pair and notify once per transition', async () => {
    const duplicate = await Promise.allSettled([
      inviteFriend(h.actor, peer),
      inviteFriend(h.actor, peer),
    ]);
    expect(duplicate.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await Friendship.countDocuments()).toBe(1);
    expect(h.notify).toHaveBeenCalledTimes(1);
    await Friendship.deleteMany({});
    h.notify.mockClear();
    const opposite = await Promise.all([inviteFriend(h.actor, peer), inviteFriend(peer, h.actor)]);
    expect(opposite.map((r) => r.status).sort()).toEqual(['accepted', 'pending']);
    expect(await Friendship.countDocuments()).toBe(1);
    expect((await Friendship.findOne().lean())?.status).toBe('accepted');
    expect(h.notify).toHaveBeenCalledTimes(2);
  });
  it('does not recreate friendships for an anonymized sender after session verification', async () => {
    await User.updateOne({ _id: h.actor }, { $set: { isVirtual: true } });
    await expect(inviteFriend(h.actor, peer)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(await Friendship.countDocuments()).toBe(0);
    expect(h.notify).not.toHaveBeenCalled();
  });
  it('rejects nonparticipants, wrong direction, already processed and repeated commands without changing the relationship', async () => {
    await inviteFriend(peer, h.actor);
    const row = (await Friendship.findOne().lean())!;
    const id = row._id.toString();
    await expect(acceptFriend(outsider, id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(deleteFriend(peer, id, 'decline')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(deleteFriend(h.actor, id, 'withdraw')).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(deleteFriend(outsider, id, 'remove')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect((await act(id, 'accept')).status).toBe(200);
    expect((await act(id, 'accept')).status).toBe(404);
    expect((await act(id, 'decline')).status).toBe(404);
    expect((await act(id, 'remove')).status).toBe(200);
    expect((await act(id, 'remove')).status).toBe(404);
  });
  it('accept-vs-cancel has exactly one successful terminal transition, without a phantom acceptance', async () => {
    await inviteFriend(peer, h.actor);
    const row = (await Friendship.findOne().lean())!;
    h.notify.mockClear();
    const results = await Promise.allSettled([
      acceptFriend(h.actor, row._id.toString()),
      deleteFriend(peer, row._id.toString(), 'withdraw'),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const saved = await Friendship.findById(row._id).lean();
    expect(saved?.status ?? 'deleted').toBe(
      results[0].status === 'fulfilled' ? 'accepted' : 'deleted'
    );
    expect(h.notify).toHaveBeenCalledTimes(saved ? 1 : 0);
  });
  it('strict bearer/input validation rejects forged actors, self, virtual and deleted targets; friendships do not alter trip membership', async () => {
    expect(
      (
        await GET(
          new Request('https://example.invalid/api/v2/me/friends', {
            headers: { Cookie: 'session=anything' },
          })
        )
      ).status
    ).toBe(401);
    expect((await POST(req({ target_user_id: peer }, 'invalid'))).status).toBe(401);
    for (const body of [
      { target_user_id: h.actor.toUpperCase() },
      { target_user_id: virtual },
      { target_user_id: peer, actorId: outsider },
      { target_user_id: 'invalid' },
    ])
      expect((await POST(req(body))).status).toBe(400);
    const before = await Trip.countDocuments();
    await inviteFriend(h.actor, peer);
    expect(await Trip.countDocuments()).toBe(before);
    await expect(
      inviteFriend(h.actor, new mongoose.Types.ObjectId().toString())
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect((await act('invalid', 'remove')).status).toBe(404);
    expect((await act((await Friendship.findOne())!._id.toString(), 'cancel')).status).toBe(400);
  });
  it('committed operations remain successful when notifications fail; old Web cancellation still works', async () => {
    h.notify.mockRejectedValue(new Error('notify unavailable'));
    expect((await POST(req({ target_user_id: peer }))).status).toBe(200);
    expect(await Friendship.countDocuments()).toBe(1);
    const row = (await Friendship.findOne())!;
    expect((await declineFriendRequest(row._id.toString())).success).toBe(true);
    expect(await Friendship.countDocuments()).toBe(0);
  });

  const db = () => mongoose.connection.db!;
  const link = async () => {
    const result = await getFriendLink(h.actor);
    if (!result.success || !result.data) throw Error('Expected an active friend link');
    return result.data;
  };

  it('limits exact handle lookups to real accounts and public identities with no relationship side effects', async () => {
    expect(await findFriend({ username: '  @BOB ' }, h.actor)).toEqual({
      success: true,
      data: { id: peer, username: 'bob', display_name: 'bob', avatar_url: null },
    });
    expect(await findFriend({ username: 'alice' }, h.actor)).toMatchObject({
      data: { id: h.actor },
    });
    for (const username of ['bo', 'bob@example.invalid', '.*', 'virtual', 'unknown']) {
      expect(await findFriend({ username }, h.actor)).toEqual({
        success: false,
        error: 'NOT_FOUND',
        code: 'NOT_FOUND',
      });
    }
    for (const lookup of [
      { username: '@' },
      { username: { $ne: '' } },
      { username: 'bob', actorId: peer },
      { code: 'bad' },
    ])
      expect(await findFriend(lookup as { username: string }, h.actor)).toMatchObject({
        code: 'VALIDATION_ERROR',
      });
    expect(await findFriend({ username: 'bob' }, peer)).toMatchObject({ code: 'UNAUTHORIZED' });
    expect(await sendFriendRequest(peer, peer)).toMatchObject({ code: 'UNAUTHORIZED' });
    expect(await Friendship.countDocuments()).toBe(0);
    expect(h.notify).not.toHaveBeenCalled();
  });

  it('uses one stable seven-day link, binds it to the recipient and checks revocation again on send', async () => {
    const owner = h.actor;
    const [first, other] = await Promise.all([link(), link()]);
    expect(first).toEqual(other);
    expect(first.code).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(Date.parse(first.expires_at) - Date.now()).toBeGreaterThan(6.99 * 86400000);
    h.actor = peer;
    expect(await findFriend({ code: first.code }, peer)).toMatchObject({ data: { id: owner } });
    expect(await sendFriendRequest(outsider, peer, first.code)).toMatchObject({
      code: 'INVITATION_INVALID',
    });
    expect(await Friendship.countDocuments()).toBe(0);
    h.actor = owner;
    expect(await changeFriendLink({ action: 'rotate', previous: first.code }, owner)).toMatchObject(
      { success: true }
    );
    const next = await link();
    expect(next.code).not.toBe(first.code);
    expect(await changeFriendLink({ action: 'revoke', previous: first.code }, owner)).toMatchObject(
      { code: 'CONFLICT' }
    );
    h.actor = peer;
    expect(await sendFriendRequest(owner, peer, first.code)).toMatchObject({
      code: 'INVITATION_INVALID',
    });
    expect(await sendFriendRequest(owner, peer, next.code)).toMatchObject({
      data: { status: 'pending' },
    });
    expect(await Trip.countDocuments()).toBe(0);
    h.actor = owner;
    expect(await changeFriendLink({ action: 'revoke', previous: next.code }, owner)).toEqual({
      success: true,
      data: null,
    });
    expect(await getFriendLink(owner)).toEqual({ success: true, data: null });
    expect(await findFriend({ code: next.code }, owner)).toMatchObject({
      code: 'INVITATION_INVALID',
    });
    expect(await changeFriendLink({ action: 'rotate', previous: null }, owner)).toMatchObject({
      success: true,
    });
    expect(await Friendship.countDocuments()).toBe(1);
    expect(h.notify).toHaveBeenCalledOnce();
  });

  it('reads an active or deliberately revoked link without writing the account again', async () => {
    const readFence = async () =>
      (
        await db()
          .collection('users')
          .findOne(
            { _id: new mongoose.Types.ObjectId(h.actor) },
            { projection: { expenseDeliveryFence: 1 } }
          )
      )?.expenseDeliveryFence;
    const active = await link();
    const issued = await readFence();
    expect(issued).toBeGreaterThan(0);
    expect(await link()).toEqual(active);
    expect(await readFence()).toBe(issued);
    await changeFriendLink({ action: 'revoke', previous: active.code }, h.actor);
    const revoked = await readFence();
    expect(revoked).toBeGreaterThan(issued);
    expect(await getFriendLink(h.actor)).toEqual({ success: true, data: null });
    expect(await readFence()).toBe(revoked);
  });

  it('checks expiry without relying on the TTL sweep, including on reverse acceptance', async () => {
    const owner = h.actor;
    const { code } = await link();
    await inviteFriend(owner, peer);
    await db()
      .collection('friendpreferences')
      .updateOne({ 'link.code': code }, { $set: { 'link.expiresAt': new Date(0) } });
    h.actor = peer;
    expect(await findFriend({ code }, peer)).toMatchObject({ code: 'INVITATION_INVALID' });
    expect(await sendFriendRequest(owner, peer, code)).toMatchObject({
      code: 'INVITATION_INVALID',
    });
    expect((await Friendship.findOne())?.status).toBe('pending');
    h.actor = owner;
    expect((await link()).code).not.toBe(code);
  });

  it('allows only the sender to remind after 24 hours and keeps the date and id in concurrent sends', async () => {
    await inviteFriend(h.actor, peer);
    const row = (await Friendship.findOne())!;
    const id = row.id;
    h.notify.mockClear();
    expect(await resendFriendRequest(id, h.actor)).toMatchObject({ code: 'RATE_LIMITED' });
    const when = new Date(Date.now() - 25 * 3600000);
    await db()
      .collection('friendships')
      .updateOne({ _id: row._id }, { $set: { createdAt: when } });
    const sender = h.actor;
    h.actor = peer;
    expect(await resendFriendRequest(id, peer)).toMatchObject({ code: 'NOT_FOUND' });
    h.actor = sender;
    const reminders = await Promise.all([
      resendFriendRequest(id, sender),
      resendFriendRequest(id, sender),
    ]);
    expect(reminders.filter((res) => res.success)).toHaveLength(1);
    expect(reminders.find((res) => !res.success)).toMatchObject({ code: 'RATE_LIMITED' });
    expect(await getFriends()).toMatchObject({
      data: {
        outgoing: [{ id, created_at: when.toISOString(), last_sent_at: expect.any(String) }],
      },
    });
    expect(await Friendship.countDocuments()).toBe(1);
    expect(h.notify).toHaveBeenCalledExactlyOnceWith({
      actorId: sender,
      recipientIds: [peer],
      type: 'friend_request',
    });
    await acceptFriend(peer, id);
    expect(await resendFriendRequest(id, sender)).toMatchObject({ code: 'NOT_FOUND' });
  });

  it('blocks only an incoming request and prevents search, link and native re-invites until explicitly unblocked', async () => {
    const { code } = await link();
    await inviteFriend(peer, h.actor);
    const id = (await Friendship.findOne())!.id;
    const recipient = h.actor;
    h.actor = peer;
    expect(await blockFriendInvites(id, peer)).toMatchObject({ code: 'NOT_FOUND' });
    h.actor = recipient;
    expect(await blockFriendInvites(id, recipient)).toMatchObject({ success: true });
    expect(await getBlockedFriends(recipient)).toMatchObject({
      data: [{ id: peer, username: 'bob' }],
    });
    expect(await findFriend({ username: 'bob' }, recipient)).toMatchObject({ code: 'NOT_FOUND' });
    expect((await POST(req({ target_user_id: peer }))).status).toBe(404);
    h.actor = peer;
    expect(await findFriend({ code }, peer)).toMatchObject({ code: 'INVITATION_INVALID' });
    expect(await findFriend({ username: 'alice' }, peer)).toMatchObject({ code: 'NOT_FOUND' });
    expect(await sendFriendRequest(recipient, peer)).toMatchObject({ code: 'NOT_FOUND' });
    expect(await unblockFriendInvites(recipient, peer)).toMatchObject({ code: 'NOT_FOUND' });
    expect(await Friendship.countDocuments()).toBe(0);
    h.actor = recipient;
    expect(await unblockFriendInvites(peer, recipient)).toMatchObject({ success: true });
    expect(await getBlockedFriends(recipient)).toEqual({ success: true, data: [] });
    expect(await sendFriendRequest(peer, recipient)).toMatchObject({ data: { status: 'pending' } });
  });

  it('caps exact lookups and repeated withdrawals across adapters without storing searched names', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now());
    try {
      for (let i = 0; i < 20; i++)
        expect(await findFriend({ username: 'nonexistent' }, h.actor)).toMatchObject({
          code: 'NOT_FOUND',
        });
      expect(await findFriend({ username: 'bob' }, h.actor)).toMatchObject({
        code: 'RATE_LIMITED',
        retryAfter: expect.any(Number),
      });
      expect(JSON.stringify(await db().collection('friendlimits').find().toArray())).not.toContain(
        'nonexistent'
      );
      for (let i = 0; i < 2; i++) {
        await inviteFriend(h.actor, peer);
        await deleteFriend(h.actor, (await Friendship.findOne())!.id, 'withdraw');
      }
      expect((await POST(req({ target_user_id: peer }))).status).toBe(429);
      expect(await Friendship.countDocuments()).toBe(0);
      expect(h.notify).toHaveBeenCalledTimes(2);
    } finally {
      now.mockRestore();
    }
  });

  const createSharedTrip = async (hashCode: string) => {
    const { insertedId } = await db()
      .collection('trips')
      .insertOne({
        name: 'shared',
        hashCode,
        baseCurrency: 'TWD',
        members: [peer, outsider, h.actor, virtual].map((id, i) => ({
          user: new mongoose.mongo.ObjectId(id),
          role: i ? 'member' : 'admin',
        })),
      });
    return insertedId.toHexString();
  };
  it('attributes a signed link to its sharing member once across trips and devices, with an explicit organizer fallback for codes', async () => {
    const tripId = await createSharedTrip('triptest');
    const by = tripInviterMarker('triptest', outsider);
    expect(by).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(by).not.toContain(outsider);
    const results = await Promise.all([
      takeTripFriendPrompt({ tripId, by }, h.actor),
      takeTripFriendPrompt({ tripId, by }, h.actor),
    ]);
    expect(results).toContainEqual({ success: true, data: null });
    expect(results).toContainEqual({
      success: true,
      data: {
        organizer: false,
        user: { id: outsider, username: 'carol', display_name: 'carol', avatar_url: null },
      },
    });
    const second = await createSharedTrip('tripnext');
    expect(
      await takeTripFriendPrompt(
        { tripId: second, by: tripInviterMarker('tripnext', outsider) },
        h.actor
      )
    ).toEqual({ success: true, data: null });
    expect(await takeTripFriendPrompt({ tripId: second }, h.actor)).toMatchObject({
      data: { organizer: true, user: { id: peer } },
    });
    expect(await takeTripFriendPrompt({ tripId }, h.actor)).toEqual({ success: true, data: null });
    expect(await Friendship.countDocuments()).toBe(0);
    expect(h.notify).not.toHaveBeenCalled();
  });
  it('skips withdrawn members, stale hints, virtual and self, and refuses a changed login or inaccessible trip', async () => {
    const tripId = await createSharedTrip('triptest');
    expect(await takeTripFriendPrompt({ tripId }, peer)).toMatchObject({
      error: 'ACCOUNT_CHANGED',
    });
    expect(await takeTripFriendPrompt({ tripId, by: outsider }, h.actor)).toMatchObject({
      code: 'VALIDATION_ERROR',
    });
    for (const by of [
      tripInviterMarker('triptest', h.actor),
      tripInviterMarker('triptest', virtual),
      tripInviterMarker('previous', peer),
    ])
      expect(await takeTripFriendPrompt({ tripId, by }, h.actor)).toEqual({
        success: true,
        data: null,
      });
    await Trip.updateOne({ _id: tripId }, { $pull: { members: { user: outsider } } });
    expect(
      await takeTripFriendPrompt({ tripId, by: tripInviterMarker('triptest', outsider) }, h.actor)
    ).toEqual({ success: true, data: null });
    await Trip.updateOne({ _id: tripId }, { $pull: { members: { user: h.actor } } });
    expect(await takeTripFriendPrompt({ tripId }, h.actor)).toMatchObject({ code: 'NOT_FOUND' });
    expect(await db().collection('friendpreferences').countDocuments()).toBe(0);
  });
  it('suppresses both directions of pending requests, accepted friends and blocks at presentation time', async () => {
    const tripId = await createSharedTrip('triptest');
    const prompt = () => takeTripFriendPrompt({ tripId }, h.actor);
    await inviteFriend(h.actor, peer);
    expect(await prompt()).toEqual({ success: true, data: null });
    await inviteFriend(peer, h.actor);
    expect(await prompt()).toEqual({ success: true, data: null });
    await removeFriend((await Friendship.findOne())!.id);
    await inviteFriend(peer, h.actor);
    expect(await prompt()).toEqual({ success: true, data: null });
    await blockFriendInvites((await Friendship.findOne())!.id, h.actor);
    expect(await prompt()).toEqual({ success: true, data: null });
  });

  it('returns only accepted, still mutual trips and prioritizes the most recent start date over creation order or future plans', async () => {
    const day = '2027-01-02';
    expect(await getSharedFriendTrips(day, peer)).toMatchObject({ error: 'ACCOUNT_CHANGED' });
    expect(await getSharedFriendTrips('2027-02-31', h.actor)).toMatchObject({
      code: 'VALIDATION_ERROR',
    });
    await inviteFriend(h.actor, peer);
    await inviteFriend(peer, h.actor);
    await inviteFriend(outsider, h.actor);
    const trip = (name: string, date: string, ids: string[], deleting = false) => ({
      name,
      hashCode: randomUUID().slice(0, 8),
      createdAt: new Date(),
      startDate: date ? new Date(date) : null,
      expenseDeliveryDeleting: deleting,
      members: ids.map((id) => ({ user: new mongoose.mongo.ObjectId(id), archivedAt: new Date() })),
    });
    const both = [h.actor, peer];
    await db()
      .collection('trips')
      .insertMany([
        trip('Today', day, both),
        trip('Earlier', '2026-12-31', both),
        trip('Future', '2027-01-20', both),
        trip('Undated', '', both),
        trip('Only theirs', day, [peer]),
        trip('Only mine', day, [h.actor]),
        trip('Deleting', day, both, true),
        trip('Pending', day, [h.actor, outsider]),
        trip('Not mine', day, [peer, outsider]),
      ]);
    const expected = { [peer]: { count: 4, name: 'Today', when: 'latest' } };
    expect(await getSharedFriendTrips(day, h.actor)).toEqual({ success: true, data: expected });
    expect(await getSharedFriendTrips('2026-01-01', h.actor)).toEqual({
      success: true,
      data: { [peer]: { count: 4, name: 'Earlier', when: 'next' } },
    });
    const roster = await GET(req());
    expect(JSON.stringify(await roster.json())).not.toContain('Today');
    await db()
      .collection('trips')
      .deleteMany({ startDate: { $ne: null } });
    expect(await getSharedFriendTrips(day, h.actor)).toEqual({
      success: true,
      data: { [peer]: { count: 1, name: 'Undated', when: 'undated' } },
    });
    await Trip.updateMany({}, { $pull: { members: { user: peer } } });
    expect(await getSharedFriendTrips(day, h.actor)).toEqual({ success: true, data: {} });
    await createSharedTrip('afteradd');
    const row = await Friendship.findOne({ status: 'accepted' });
    await removeFriend(row!.id);
    expect(await getSharedFriendTrips(day, h.actor)).toEqual({ success: true, data: {} });
    expect(await Trip.countDocuments({ hashCode: 'afteradd', 'members.user': peer })).toBe(1);
  });

  it('can reapply and roll back the indexes without reactivating a revoked invite', async () => {
    const { code } = await link();
    await changeFriendLink({ action: 'revoke', previous: code }, h.actor);
    await up(db());
    await down(db());
    await down(db());
    expect(await db().collection('friendpreferences').indexExists('friend_link')).toBe(false);
    await up(db());
    expect(await db().collection('friendpreferences').indexExists('friend_link')).toBe(true);
    expect(await db().collection('friendlimits').indexExists('friend_limits_expiry')).toBe(true);
    expect(await getFriendLink(h.actor)).toEqual({ success: true, data: null });
  });
});
