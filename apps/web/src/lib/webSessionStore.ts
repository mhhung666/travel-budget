import { createHash } from 'node:crypto';
import { Types } from 'mongoose';
import { User } from '@/models/User';
import { WebSession } from '@/models/WebSession';
import type { SessionPayload } from './auth';
import { dbConnect } from './mongodb';
import { logger } from './logger';

type Verified = SessionPayload & { iat: number; exp: number };

// Never persist untrusted UA text, versions or IPs. The label is a hint, not identity.
export function webDevice(agent: string | null) {
  if (!agent) return undefined;
  const browser = /Edg[AiOS]*\//i.test(agent)
    ? 'Edge'
    : /Firefox\/|FxiOS\//i.test(agent)
      ? 'Firefox'
      : /Chrome\/|CriOS\//i.test(agent)
        ? 'Chrome'
        : /Safari\//i.test(agent)
          ? 'Safari'
          : '';
  const os = /iPhone|iPad|iPod/i.test(agent)
    ? 'iOS'
    : /Android/i.test(agent)
      ? 'Android'
      : /Windows/i.test(agent)
        ? 'Windows'
        : /Macintosh/i.test(agent)
          ? 'macOS'
          : /Linux/i.test(agent)
            ? 'Linux'
            : '';
  return [browser, os].filter(Boolean).join(' · ') || undefined;
}

// Old signed cookies have no unique ID. Use their verified payload, never a
// credential or serialisation of the signature, to recognize the same login.
function record(token: string, session: Verified) {
  return {
    _id: session.jti ?? 'legacy:' + createHash('sha256').update(token.split('.')[1]).digest('hex'),
    user: new Types.ObjectId(session.userId),
    authVersion: session.authVersion ?? 0,
    createdAt: new Date(session.iat * 1000),
    expiresAt: new Date(session.exp * 1000),
  };
}

/** One database round trip for the usual path. Both matches use the _id index.
 * A missing managed session must fail closed, even if the JWT is still valid. */
export async function activeWebLogin(token: string, session: Verified) {
  await dbConnect();
  const login = record(token, session);
  const [account] = await User.aggregate<{
    login: { expiresAt: Date; revokedAt?: Date | null }[];
  }>([
    {
      $match: {
        _id: login.user,
        isVirtual: { $ne: true },
        $expr: { $eq: [{ $ifNull: ['$authVersion', 0] }, login.authVersion] },
      },
    },
    { $project: { _id: 1 } },
    {
      $lookup: {
        from: WebSession.collection.name,
        pipeline: [
          { $match: { _id: login._id, user: login.user, authVersion: login.authVersion } },
          { $project: { _id: 0, expiresAt: 1, revokedAt: 1 } },
        ],
        as: 'login',
      },
    },
  ]);
  if (!account) return null;
  let stored = account.login[0];
  if (!stored && !session.jti) {
    // First use after upgrade. Concurrent enrollment or logout must never
    // overwrite an existing revocation, nor extend the signed expiry.
    const existing = await WebSession.findOneAndUpdate(
      { _id: login._id },
      { $setOnInsert: login },
      { upsert: true, returnDocument: 'after' }
    ).lean();
    if (
      !existing ||
      !existing.user.equals(login.user) ||
      existing.authVersion !== login.authVersion
    )
      return null;
    stored = existing;
  }
  if (!stored || stored.revokedAt != null || !(stored.expiresAt > new Date())) return null;
  return { ...session, jti: login._id };
}

export async function closeWebLogin(token: string, session: Verified) {
  try {
    await dbConnect();
    const login = record(token, session);
    await WebSession.updateOne(
      { _id: login._id, user: login.user },
      { $set: { revokedAt: new Date() }, ...(!session.jti && { $setOnInsert: login }) },
      { upsert: !session.jti }
    );
  } catch {
    // Clearing the local cookie still works when the database is down.
    logger.warn('Could not retire the Web login during local sign-out');
  }
}
