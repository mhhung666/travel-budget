// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { NextRequest } from 'next/server';
import { User } from '@/models/User';
import { WebSession } from '@/models/WebSession';
import { MobileSession } from '@/models/MobileSession';
import { createSession, getSession, getSessionFromRequest } from '@/lib/auth';
import { loginMobile, refreshMobile, requireMobileUser } from '@/lib/mobile/session';
import { accountSessions } from '@/lib/accountSessions';
import { listAccountSessions, revokeAccountSession } from '@/actions/session.actions';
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

  it('shares password verification limits with password changes and still allows a read', async () => {
    const target = (await list()).find((row) => row.kind === 'app')!;
    const wrong = { handle: target.handle, current_password: 'incorrect' };
    for (let attempt = 0; attempt < 10; attempt++)
      expect(await revokeAccountSession(wrong, owner)).toMatchObject({
        error: 'INVALID_CURRENT_PASSWORD',
      });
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
