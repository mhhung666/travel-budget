import { cache } from 'react';
import { SignJWT, jwtVerify, type JWTPayload } from 'jose';
import { randomUUID } from 'node:crypto';
import { cookies, headers } from 'next/headers';
import { WebSession } from '@/models/WebSession';
import { activeWebLogin, closeWebLogin, webDevice } from './webSessionStore';
import { NextRequest } from 'next/server';
import { getEnv } from './env';
import { logger } from './logger';
import { dbConnect } from './mongodb';
import { User } from '@/models/User';

let cachedKey: Uint8Array | null = null;

function getKey(): Uint8Array {
  if (cachedKey) return cachedKey;

  // getEnv() 已驗證 JWT_SECRET 存在且 >= 32 字元，否則拋錯（無不安全 fallback）。
  cachedKey = new TextEncoder().encode(getEnv().JWT_SECRET);
  return cachedKey;
}

export interface SessionPayload {
  userId: string;
  username: string;
  expiresAt: Date;
  authVersion?: number;
  jti?: string;
}

export async function encrypt(payload: SessionPayload) {
  return await new SignJWT(payload as unknown as JWTPayload)
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('7d')
    .sign(getKey());
}

export async function decrypt(token: string) {
  try {
    const { payload } = await jwtVerify(token, getKey(), {
      algorithms: ['HS256'],
      requiredClaims: ['iat', 'exp'],
    });
    if (
      typeof payload.userId !== 'string' ||
      !/^[a-f\d]{24}$/i.test(payload.userId) ||
      typeof payload.iat !== 'number' ||
      typeof payload.exp !== 'number' ||
      (payload.jti !== undefined &&
        (typeof payload.jti !== 'string' || !/^[a-f0-9-]{36}$/.test(payload.jti))) ||
      (payload.authVersion !== undefined && !Number.isSafeInteger(payload.authVersion))
    )
      return null;
    return payload as unknown as SessionPayload & { iat: number; exp: number };
  } catch {
    return null;
  }
}

export async function createSession(
  userId: string,
  username: string,
  credential: string | { authVersion: 0 }
) {
  await dbConnect();
  const user = await User.findById(userId).select('authVersion isVirtual password').lean();
  // Registration starts at version zero. A password reset between the insert
  // and this read must not turn an old registration into a new valid session.
  if (
    !user ||
    user.isVirtual ||
    (typeof credential === 'string'
      ? credential !== user.password
      : credential.authVersion !== (user.authVersion ?? 0))
  )
    throw new Error('Account unavailable');
  const jar = await cookies();
  const previous = jar.get('session')?.value;
  const createdAt = new Date();
  const expiresAt = new Date(createdAt.getTime() + 7 * 24 * 60 * 60 * 1000);
  const jti = randomUUID();
  const authVersion = user.authVersion ?? 0;
  const session = await encrypt({ userId, username, expiresAt, authVersion, jti });
  await WebSession.create({
    _id: jti,
    user: userId,
    authVersion,
    createdAt,
    expiresAt,
    device: webDevice((await headers()).get('user-agent')),
  });
  try {
    jar.set('session', session, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      expires: expiresAt,
      sameSite: 'lax',
      path: '/',
    });
  } catch (error) {
    // No cookie was issued. Do not leave a phantom device in the account.
    await WebSession.deleteOne({ _id: jti, user: userId }).catch(() =>
      logger.warn('Failed to clean up an unissued Web login')
    );
    throw error;
  }
  if (previous) {
    const signed = await decrypt(previous);
    if (signed) await closeWebLogin(previous, signed);
  }
}

const getCachedSession = cache(validateSession);

export async function getSession(): Promise<SessionPayload | null> {
  const cookie = (await cookies()).get('session')?.value;
  if (!cookie) return null;

  return await getCachedSession(cookie);
}

export async function deleteSession(expectedAccount?: string) {
  const jar = await cookies();
  const value = jar.get('session')?.value;
  const signed = value && (await decrypt(value));
  if (signed && expectedAccount !== undefined && signed.userId !== expectedAccount) return false;
  jar.delete('session');
  if (value && signed) await closeWebLogin(value, signed);
  return true;
}

export async function getSessionFromRequest(request: NextRequest): Promise<SessionPayload | null> {
  const token = request.cookies.get('session')?.value;
  if (!token) return null;

  return await validateSession(token);
}

/** Signature alone is insufficient: password change/reset invalidates existing cookies. */
async function validateSession(token: string): Promise<SessionPayload | null> {
  const session = await decrypt(token);
  return session && activeWebLogin(token, session);
}
