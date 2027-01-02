// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import bcrypt from 'bcryptjs';
import { SignJWT } from 'jose';
import { up, down } from '../../migrations/20261228223000-account-sessions.js';
import {
  up as indexDeletions,
  down as unindexDeletions,
} from '../../migrations/20261229173000-account-deletion-receipts.js';
import mongoose from 'mongoose';
import { NextRequest } from 'next/server';
import { User } from '@/models/User';
import { WebSession } from '@/models/WebSession';
import { MobileSession } from '@/models/MobileSession';
import { createSession, getSession, getSessionFromRequest } from '@/lib/auth';
import { loginMobile, refreshMobile, requireMobileUser } from '@/lib/mobile/session';
import { accountSessions } from '@/lib/accountSessions';
import { listAccountSessions, revokeAccountSession } from '@/actions/session.actions';
import { getAccountDeletionPreview, deleteAccount } from '@/actions/accountDeletion.actions';
import { deletionConfirmed } from '@/lib/accountDeletion';
import { POST } from '@/app/(auth)/session/route';
import { changeAccountPassword } from '@/lib/accountPassword';

const h = vi.hoisted(() => ({
  cookie: '',
  secret: 'test-account-sessions-only-at-least-32-characters',
}));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'user-agent': 'Chrome/100 Macintosh private-test-value' }),
  cookies: async () => ({
    get: () => (h.cookie ? { value: h.cookie } : undefined),
    set: (_: string, value: string) => {
      h.cookie = value;
    },
  }),
}));
vi.mock('next-intl/server', () => ({ getTranslations: async () => () => 'Deleted account' }));
vi.mock('@/lib/env', () => ({ getEnv: () => ({ JWT_SECRET: h.secret }) }));
vi.mock('@/lib/mongodb', () => ({ dbConnect: async () => mongoose }));

const uri = process.env.MONGODB_MEMBER_TEST_URI;
const allowed = process.env.MONGODB_MEMBER_TEST_ALLOW_WRITES === '1';
if ((uri || allowed) && !(uri && allowed))
  throw new Error('Requires isolated URI and write opt-in');

describe.skipIf(!uri || !allowed)('Web management of individual logins', () => {
  const context = { secret: h.secret };
  const password = 'old password';
  const db = () => mongoose.connection.db!;
  let owned = false;
  let owner: string, hash: string, original: string;
  let mobile: Awaited<ReturnType<typeof loginMobile>>;
  async function browser(id: string) {
    h.cookie = '';
    await createSession(id, 'member', hash);
    const actor = await getSession();
    if (!actor) throw new Error('no login');
    return actor;
  }
  const list = async () => {
    const result = await listAccountSessions(owner);
    if (!result.success) throw new Error(result.error);
    return result.data;
  };
  const input = (handle: string | null) => ({ handle, current_password: password });
  const deletion = () => ({ confirmed: true, current_password: password, requestId: randomUUID() });
  const initialDeletion = { success: true, data: { username: 'member', trips: [] } };
  const native = (access: string) =>
    requireMobileUser(
      new Request('https://example.invalid/', {
        headers: { Authorization: 'Bearer ' + access },
      })
    );
  beforeAll(async () => {
    await mongoose.connect(uri!, {
      dbName: 'tb_session_' + randomUUID().replaceAll('-', ''),
      autoIndex: false,
      autoCreate: false,
    });
    expect(await db().listCollections().toArray()).toHaveLength(0);
    await db().createCollection('verification_owner');
    owned = true;
    await up(db());
    hash = await bcrypt.hash(password, 4);
  });
  afterAll(async () => {
    try {
      if (owned) await db().dropDatabase();
    } finally {
      await mongoose.disconnect();
    }
  });
  beforeEach(async () => {
    for (const name of [
      'users',
      'websessions',
      'mobilesessions',
      'mobileloginattempts',
      'accountentryattempts',
    ])
      await db().collection(name).deleteMany({});
    const user = await User.create({
      username: 'member',
      displayName: 'One',
      email: 'one@example.invalid',
      password: hash,
    });
    owner = user._id.toString();
    await browser(owner);
    original = h.cookie;
    mobile = await loginMobile('member', password);
  });

  it('preserves live and revoked logins and the original App TTL across index rollback', async () => {
    await MobileSession.createIndexes();
    const revoked = await browser(owner);
    const revokedCookie = h.cookie;
    h.cookie = original;
    const target = (await list()).find((row) => row.kind === 'web' && row.handle)!;
    expect((await revokeAccountSession(input(target.handle), owner)).success).toBe(true);
    const web = db().collection('websessions');
    const app = db().collection('mobilesessions');
    await up(db());
    const owners = { user: 1, revokedAt: 1, expiresAt: 1 };
    expect(await web.indexes()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'web_session_owner', key: owners }),
        expect.objectContaining({
          name: 'web_session_expiry',
          key: { expiresAt: 1 },
          expireAfterSeconds: 0,
        }),
      ])
    );
    expect(await app.indexes()).toContainEqual(
      expect.objectContaining({ name: 'mobile_session_owner', key: owners })
    );
    await down(db());
    await down(db());
    expect((await web.indexes()).map((index) => index.name)).toEqual(['_id_']);
    expect(await app.indexExists('mobile_session_owner')).toBe(false);
    expect(await app.indexExists('mobile_session_expiry')).toBe(true);
    expect((await WebSession.findById(revoked.jti))?.revokedAt).toBeInstanceOf(Date);
    expect(await list()).toHaveLength(2);
    await up(db());
    h.cookie = revokedCookie;
    expect(await getSession()).toBeNull();
    expect((await native(mobile.accessToken)).id).toBe(owner);
  });

  it('refuses a signed but undated cookie without enrolling a login', async () => {
    h.cookie = await new SignJWT({ userId: owner, username: 'member' })
      .setProtectedHeader({ alg: 'HS256' })
      .setExpirationTime('1h')
      .sign(new TextEncoder().encode(h.secret));
    expect(await getSession()).toBeNull();
    expect(await WebSession.countDocuments({ user: owner })).toBe(1);
  });

  it('lists this login first, exposes only coarse labels, and scopes actions to owner and caller', async () => {
    const second = await browser(owner);
    const other = await User.create({
      username: 'other',
      displayName: 'Two',
      email: 'two@example.invalid',
      password: hash,
    });
    await browser(other._id.toString());
    await loginMobile('other', password);
    expect(await listAccountSessions(owner)).toMatchObject({ error: 'ACCOUNT_CHANGED' });
    h.cookie = original;
    const rows = await list();
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({ kind: 'web', handle: null, device: 'Chrome · macOS' });
    const saved = JSON.stringify(rows);
    for (const value of [
      hash,
      original,
      mobile.accessToken,
      mobile.refreshToken,
      owner,
      second.jti!,
      (await MobileSession.findOne({ user: owner }))!._id.toString(),
      'private-test-value',
      'Chrome/100',
    ])
      expect(saved).not.toContain(value);
    const target = rows.find((row) => row.kind === 'web' && row.handle)!;
    expect(await revokeAccountSession(input(target.handle), other._id.toString())).toMatchObject({
      error: 'ACCOUNT_CHANGED',
    });
    expect(await revokeAccountSession(input(null), owner)).toMatchObject({
      code: 'VALIDATION_ERROR',
    });
    expect(
      await revokeAccountSession({ ...input(target.handle), user: other.id }, owner)
    ).toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(
      await revokeAccountSession({ ...input(target.handle), current_password: 'wrong' }, owner)
    ).toMatchObject({ error: 'INVALID_CURRENT_PASSWORD' });
    expect(await revokeAccountSession(input('0'.repeat(64)), owner)).toMatchObject({
      code: 'RESOURCE_CHANGED',
    });
    await expect(
      accountSessions(db(), second, context, { kind: 'revoke', input: input(target.handle) })
    ).rejects.toMatchObject({ code: 'RESOURCE_CHANGED' });
    expect(await WebSession.countDocuments({ revokedAt: null })).toBe(3);
    expect(await MobileSession.countDocuments({ revokedAt: null })).toBe(2);
    expect(await db().collection('accountentryattempts').countDocuments()).toBe(1);
  });

  it('revokes only the other browser, including request authorization, and rejects a replay', async () => {
    await browser(owner);
    const secondCookie = h.cookie;
    h.cookie = original;
    const target = (await list()).find((row) => row.kind === 'web' && row.handle)!;
    const result = await revokeAccountSession(input(target.handle), owner);
    expect(result.success && result.data).toHaveLength(2);
    expect(await revokeAccountSession(input(target.handle), owner)).toMatchObject({
      code: 'RESOURCE_CHANGED',
    });
    expect((await getSession())?.userId).toBe(owner);
    expect((await native(mobile.accessToken)).id).toBe(owner);
    h.cookie = secondCookie;
    expect(await getSession()).toBeNull();
    expect(
      await getSessionFromRequest(
        new NextRequest('https://example.invalid/', {
          headers: { cookie: 'session=' + secondCookie },
        })
      )
    ).toBeNull();
    expect(await listAccountSessions(owner)).toMatchObject({ code: 'UNAUTHORIZED' });
  });

  it('does not let concurrent native refresh restore access and leaves other devices intact', async () => {
    const target = (await list()).find((row) => row.kind === 'app')!;
    const other = await loginMobile('member', password);
    const [revoked, rotation] = await Promise.all([
      revokeAccountSession(input(target.handle), owner),
      refreshMobile(mobile.refreshToken).catch(() => null),
    ]);
    expect(revoked.success).toBe(true);
    await expect(native(mobile.accessToken)).rejects.toMatchObject({ status: 401 });
    await expect(
      refreshMobile(rotation?.refreshToken ?? mobile.refreshToken)
    ).rejects.toMatchObject({ status: 401 });
    if (rotation) await expect(native(rotation.accessToken)).rejects.toMatchObject({ status: 401 });
    expect((await native(other.accessToken)).id).toBe(owner);
    expect(await list()).toHaveLength(2);
  });

  it('serializes reciprocal revocations and refuses the losing login in the transaction', async () => {
    const first = (await getSession())!;
    const second = await browser(owner);
    const commands = await Promise.all(
      [first, second].map(async (actor) => {
        const rows = await accountSessions(db(), actor, context, { kind: 'list' });
        const target = rows.find((row) => row.kind === 'web' && row.handle)!;
        return { actor, input: input(target.handle) };
      })
    );
    const results = await Promise.allSettled(
      commands.map((cmd) =>
        accountSessions(db(), cmd.actor, context, { kind: 'revoke', input: cmd.input })
      )
    );
    expect(results.filter((row) => row.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((row) => row.status === 'rejected')[0]).toMatchObject({
      reason: { code: 'UNAUTHORIZED' },
    });
    expect(await WebSession.countDocuments({ user: owner, revokedAt: null })).toBe(1);
  });

  it('rolls back a deletion for active and archived trips, including a sole real admin', async () => {
    const user = new mongoose.Types.ObjectId(owner);
    const other = new mongoose.Types.ObjectId();
    const trips = db().collection('trips');
    await db().collection('users').insertOne({ _id: other, isVirtual: true });
    await trips.insertOne({
      name: 'Tokyo',
      hashCode: 'tokyo1',
      members: [
        { user, role: 'admin', archivedAt: new Date() },
        { user: other, role: 'admin' },
      ],
    });
    expect(await getAccountDeletionPreview(owner)).toEqual({
      success: true,
      data: {
        username: 'member',
        trips: [{ name: 'Tokyo', code: 'tokyo1', soleAdmin: true, archived: true }],
      },
    });
    expect(await deleteAccount(deletion(), owner)).toMatchObject({ code: 'RESOURCE_CHANGED' });
    await trips.deleteMany({ 'members.user': user });
    expect(await getAccountDeletionPreview(owner)).toEqual(initialDeletion);
    await trips.insertOne({ name: 'New', hashCode: 'after1', members: [{ user, role: 'member' }] });
    expect(await deleteAccount(deletion(), owner)).toMatchObject({ code: 'RESOURCE_CHANGED' });
    expect((await getSession())?.userId).toBe(owner);
    expect(await list()).toHaveLength(2);
    expect(await User.findById(owner)).toMatchObject({ username: 'member', password: hash });
  });

  it('erases personal data and access, preserving shared ledger and attachments under an anonymous id', async () => {
    const user = new mongoose.Types.ObjectId(owner);
    const peer = new mongoose.Types.ObjectId();
    const trip = new mongoose.Types.ObjectId();
    const key = 'avatars/' + owner + '/test.jpg';
    await User.updateOne(
      { _id: user },
      {
        $set: {
          avatarUrl: 'https://example.invalid/' + key,
          mapShareCode: 'shared1',
          footprintShare: { code: 'shared2', year: null, through: '2026-01-01' },
        },
      }
    );
    const personal = [
      'flightrecords',
      'stayrecords',
      'passwordresetcodes',
      'emailchangecodes',
      'pushsubscriptions',
      'notifications',
    ];
    for (const collection of personal)
      await db()
        .collection(collection)
        .insertMany([{ user }, { user: peer }]);
    await db()
      .collection('friendpreferences')
      .insertMany([
        { _id: user, link: { code: 'private' }, blocked: [peer] },
        { _id: peer, blocked: [user], prompted: [user] },
      ]);
    await db()
      .collection('friendships')
      .insertMany([
        { requester: user, recipient: peer },
        { requester: peer, recipient: user },
      ]);
    for (const collection of ['mcpoauthgrants', 'mcptripdrafts', 'mcpbudgetdrafts']) {
      await db()
        .collection(collection)
        .insertMany([{ actorId: owner }, { actorId: peer.toString() }]);
    }
    const expense = {
      trip,
      payer: user,
      amount: 100,
      splits: [{ user, shareAmount: 100 }],
      attachments: [{ key: 'shared' }],
    };
    const payment = { trip, from: user, to: peer, amount: 100 };
    await db().collection('expenses').insertOne(expense);
    await db().collection('payments').insertOne(payment);
    await db().collection('activitylogs').insertOne({ actor: user, actorName: 'One', trip });
    const input = deletion();
    const status = (id: string) =>
      POST(
        new Request('https://budget.example/session', {
          method: 'POST',
          headers: {
            host: 'budget.example',
            origin: 'https://budget.example',
            'content-type': 'application/json',
          },
          body: JSON.stringify({ action: 'deletionStatus', expectedAccount: owner, requestId: id }),
        })
      );
    const existing = db().collection('comments');
    await existing.createIndex({ author: 1 }, { name: 'deletion_author' });
    await indexDeletions(db());
    await indexDeletions(db());
    const receipts = db().collection('accountdeletionreceipts');
    expect(await receipts.listIndexes().toArray()).toContainEqual(
      expect.objectContaining({ key: { expiresAt: 1 }, expireAfterSeconds: 0 })
    );
    expect((await status(input.requestId)).status).toBe(404);
    const result = await deleteAccount(input, owner);
    expect(result).toEqual({ success: true, data: { deleted: true } });
    expect(await getSession()).toBeNull();
    await expect(native(mobile.accessToken)).rejects.toMatchObject({ status: 401 });
    expect(await deleteAccount(input, owner)).toMatchObject({ code: 'UNAUTHORIZED' });
    expect(await db().collection('users').findOne({ _id: user })).toEqual({
      _id: user,
      username: expect.stringMatching(/^deleted-/),
      email: expect.stringMatching(/@example.invalid$/),
      displayName: 'Deleted account',
      password: '!',
      isVirtual: true,
      notifyByEmail: false,
    });
    for (const collection of [...personal, 'websessions', 'mobilesessions']) {
      expect(await db().collection(collection).countDocuments({ user })).toBe(0);
      if (personal.includes(collection))
        expect(await db().collection(collection).countDocuments({ user: peer })).toBe(1);
    }
    for (const collection of ['mcpoauthgrants', 'mcptripdrafts', 'mcpbudgetdrafts']) {
      expect(await db().collection(collection).countDocuments({ actorId: owner })).toBe(0);
      expect(await db().collection(collection).countDocuments({ actorId: peer.toString() })).toBe(
        1
      );
    }
    expect(
      await db()
        .collection('friendships')
        .countDocuments({ $or: [{ requester: user }, { recipient: user }] })
    ).toBe(0);
    expect(await db().collection('friendpreferences').find().toArray()).toEqual([
      { _id: peer, blocked: [], prompted: [] },
    ]);
    expect(await db().collection('avatarcleanupjobs').findOne({ actor: owner })).toMatchObject({
      _id: key,
      retired: true,
    });
    expect(await db().collection('expenses').findOne({ trip })).toEqual(expense);
    expect(await db().collection('payments').findOne({ trip })).toEqual(payment);
    expect(await db().collection('activitylogs').findOne({ trip })).toMatchObject({
      actorName: 'Deleted account',
    });
    await unindexDeletions(db());
    await unindexDeletions(db());
    expect(await existing.indexExists('deletion_author')).toBe(true);
    expect(await receipts.indexExists('deletion_expiresAt')).toBe(false);
    expect(await deletionConfirmed(db(), owner, input.requestId)).toBe(true);
    expect(await deletionConfirmed(db(), peer.toHexString(), input.requestId)).toBe(false);
    expect((await status(input.requestId)).status).toBe(204);
    expect((await status(randomUUID())).status).toBe(404);
    const receipt = await receipts.findOne({});
    expect(Object.keys(receipt!).sort()).toEqual(['_id', 'expiresAt']);
    await receipts.updateOne({ _id: receipt!._id }, { $set: { expiresAt: new Date(0) } });
    expect((await status(input.requestId)).status).toBe(404);
    h.cookie = '';
    expect((await status(input.requestId)).status).toBe(401);
  });

  it('anonymizes historical author names without changing shared content or a namesake', async () => {
    const user = new mongoose.Types.ObjectId(owner);
    const peer = new mongoose.Types.ObjectId();
    const trip = new mongoose.Types.ObjectId();
    const deleted = 'Deleted account';
    const shared = [
      ['notifications', 'actor', 'actorName', { user: peer, type: 'expense_added' }],
      ['activitylogs', 'actor', 'actorName', { type: 'expense_added' }],
      ['comments', 'author', 'authorName', { body: 'Former name paid for lunch' }],
      ['notes', 'createdBy', 'authorName', { text: 'Lunch', attachments: [{ key: 'menu.jpg' }] }],
      ['photos', 'uploadedBy', 'uploadedByName', { key: 'food.jpg', thumbKey: 'food_t.webp' }],
    ] as const;
    for (const [collection, author, name, content] of shared) {
      await db()
        .collection(collection)
        .insertMany(
          [user, peer].map((id) => ({ trip, [author]: id, [name]: 'Former name', ...content }))
        );
    }
    const event = { actorId: owner, actorName: 'Former name', amount: 100 };
    await db().collection('expenses').insertOne({ trip, expenseDeliveryEvent: event });

    expect(await deleteAccount(deletion(), owner)).toMatchObject({ success: true });
    for (const [collection, author, name, content] of shared) {
      const history = db().collection(collection);
      expect(await history.findOne({ trip, [author]: user })).toMatchObject({
        ...content,
        [name]: deleted,
      });
      expect(await history.findOne({ trip, [author]: peer })).toMatchObject({
        ...content,
        [name]: 'Former name',
      });
    }
    expect(await db().collection('expenses').findOne({ trip })).toMatchObject({
      expenseDeliveryEvent: { ...event, actorName: deleted },
    });
  });

  it('preserves peers’ payment receipts and drafts while anonymizing only the deleted participant', async () => {
    const peer = new mongoose.Types.ObjectId().toHexString();
    const deleted = 'Deleted account';
    const requests = db().collection('mutationrequests');
    const outgoing = { fromId: owner, fromName: 'One', toId: peer, toName: 'One', amount: 35 };
    const incoming = { fromId: peer, fromName: 'One', toId: owner, toName: 'One', amount: 75 };
    const sent = await requests.insertOne({ payment: outgoing });
    const received = await requests.insertOne({ payment: incoming });
    const ledger = db().collection('mcpledgerdrafts');
    const checklists = db().collection('mcpchecklistdrafts');
    const members = [owner, peer].map((id) => ({ id, displayName: 'One' }));
    const splits = members.map(({ id, displayName }) => ({
      userId: id,
      displayName,
      shareAmount: 10,
    }));
    const items = members.map(({ id, displayName }) => ({
      assigneeId: id,
      assigneeName: displayName,
      text: 'Pack',
    }));
    await ledger.insertOne({
      actorId: peer,
      members,
      before: { payerId: owner, payerName: 'One', splits },
    });
    await checklists.insertOne({
      actorId: peer,
      memberNames: { [owner]: 'One', [peer]: 'One' },
      before: { items },
    });
    const unrelated = await checklists.insertOne({ actorId: peer, memberNames: {}, before: null });

    expect(await deleteAccount(deletion(), owner)).toMatchObject({ success: true });
    expect((await requests.findOne({ _id: sent.insertedId }))?.payment).toEqual({
      ...outgoing,
      fromName: deleted,
    });
    expect((await requests.findOne({ _id: received.insertedId }))?.payment).toEqual({
      ...incoming,
      toName: deleted,
    });
    expect(await ledger.findOne({ actorId: peer })).toMatchObject({
      members: [{ ...members[0], displayName: deleted }, members[1]],
      before: {
        payerId: owner,
        payerName: deleted,
        splits: [{ ...splits[0], displayName: deleted }, splits[1]],
      },
    });
    expect(
      await checklists.findOne({ actorId: peer, 'before.items.assigneeId': owner })
    ).toMatchObject({
      memberNames: { [owner]: deleted, [peer]: 'One' },
      before: { items: [{ ...items[0], assigneeName: deleted }, items[1]] },
    });
    expect((await checklists.findOne({ _id: unrelated.insertedId }))?.memberNames).toEqual({});
  });

  it('requires explicit confirmation and a correct password, and accepts only one concurrent deletion', async () => {
    const input = deletion();
    expect(await deleteAccount({ ...input, confirmed: false }, owner)).toMatchObject({
      code: 'VALIDATION_ERROR',
    });
    expect(await deleteAccount({ ...input, current_password: 'wrong' }, owner)).toMatchObject({
      error: 'INVALID_CURRENT_PASSWORD',
    });
    expect(await getAccountDeletionPreview(owner)).toEqual(initialDeletion);
    const results = await Promise.all([
      deleteAccount(input, owner),
      deleteAccount(deletion(), owner),
    ]);
    expect(results.filter((r) => r.success)).toHaveLength(1);
    expect(await getSession()).toBeNull();
  });

  it('restricts deletion requests to the signed-in account, even after a tab switches users', async () => {
    const request = deletion();
    h.cookie = '';
    expect(await getAccountDeletionPreview(owner)).toMatchObject({ code: 'UNAUTHORIZED' });
    expect(await deleteAccount(request, owner)).toMatchObject({
      code: 'UNAUTHORIZED',
    });

    const other = await User.create({
      username: 'other',
      displayName: 'Two',
      email: 'two@example.invalid',
      password: hash,
    });
    const otherId = other._id.toString();
    await browser(otherId);
    expect(await getAccountDeletionPreview(owner)).toMatchObject({ error: 'ACCOUNT_CHANGED' });
    expect(await deleteAccount(request, owner)).toMatchObject({
      error: 'ACCOUNT_CHANGED',
    });
    for (const invalid of [
      { ...request, user: owner },
      { ...request, operation: 'delete' },
      { ...request, revision: 'invalid' },
      { operation: 'request', current_password: password },
    ]) {
      expect(await deleteAccount(invalid, otherId)).toMatchObject({
        code: 'VALIDATION_ERROR',
      });
    }
    expect(await getAccountDeletionPreview(otherId)).toEqual({
      success: true,
      data: { username: 'other', trips: [] },
    });
    h.cookie = original;
    expect(await getAccountDeletionPreview(owner)).toEqual(initialDeletion);
  });

  it('shares password limits across session, deletion and password changes and still allows reads', async () => {
    const target = (await list()).find((row) => row.kind === 'app')!;
    const wrong = { handle: target.handle, current_password: 'incorrect' };
    for (let attempt = 0; attempt < 9; attempt++)
      expect(await revokeAccountSession(wrong, owner)).toMatchObject({
        error: 'INVALID_CURRENT_PASSWORD',
      });
    const request = deletion();
    expect(await deleteAccount({ ...request, current_password: 'incorrect' }, owner)).toMatchObject(
      {
        error: 'INVALID_CURRENT_PASSWORD',
      }
    );
    expect(await deleteAccount(request, owner)).toMatchObject({
      code: 'RATE_LIMITED',
      retryAfter: expect.any(Number),
    });
    expect(await getAccountDeletionPreview(owner)).toEqual(initialDeletion);
    expect(await revokeAccountSession(input(target.handle), owner)).toMatchObject({
      code: 'RATE_LIMITED',
      retryAfter: expect.any(Number),
    });
    await expect(
      changeAccountPassword(
        db(),
        owner,
        { current_password: password, new_password: 'changed password' },
        context
      )
    ).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    expect(await list()).toHaveLength(2);
    expect((await native(mobile.accessToken)).id).toBe(owner);
  });

  it('excludes expired sessions, old password generations and unprocessed TTL rows', async () => {
    const previous = await browser(owner);
    await WebSession.updateOne({ _id: previous.jti }, { expiresAt: new Date(0) });
    h.cookie = original;
    expect(await list()).toHaveLength(2);
    await changeAccountPassword(
      db(),
      owner,
      { current_password: password, new_password: 'changed password' },
      context
    );
    expect(await listAccountSessions(owner)).toMatchObject({ code: 'UNAUTHORIZED' });
    h.cookie = '';
    await createSession(owner, 'member', (await User.findById(owner))!.password);
    const valid = await list();
    expect(valid).toHaveLength(1);
    expect(valid[0].handle).toBeNull();
  });
});
