import { createHmac } from 'node:crypto';
import { mongo } from 'mongoose';
import { z } from 'zod';
import { passwordChangeInput } from '@travel-budget/contracts';
import type { MobileSessionDoc } from '@/models/MobileSession';
import type { WebSessionDoc } from '@/models/WebSession';
import type { SessionPayload } from './auth';
import type { AccountContext } from './accountEntry';
import { verifyAccountPassword } from './accountPassword';
import { mobileCredentialHash } from './mobile/session';
import { withMongoTransaction } from './mongoDeadline';

export type AccountSession = {
  kind: 'web' | 'app';
  device: string | null;
  createdAt: string;
  expiresAt: string;
  // No action handle for the calling browser. Normal logout protects pending work.
  handle: string | null;
};

export class SessionManagementError extends Error {
  constructor(public code: 'UNAUTHORIZED' | 'RESOURCE_CHANGED' | 'VALIDATION_ERROR') {
    super(code);
  }
}

const revokeInput = z.strictObject({
  handle: z.string().regex(/^[a-f0-9]{64}$/),
  current_password: passwordChangeInput.shape.current_password,
});

export async function accountSessions(
  db: mongo.Db,
  actor: SessionPayload,
  context: AccountContext,
  operation: { kind: 'list' } | { kind: 'revoke'; input: unknown }
): Promise<AccountSession[]> {
  const caller = actor.jti;
  if (!caller) throw new SessionManagementError('UNAUTHORIZED');
  const user = new mongo.ObjectId(actor.userId);
  const authVersion = actor.authVersion ?? 0;
  const web = db.collection<WebSessionDoc>('websessions');
  const app = db.collection<MobileSessionDoc>('mobilesessions');
  // A form from a different login cannot select a target. Neither Web JWT IDs
  // nor native bearer session IDs are exposed to the client.
  const handle = (kind: 'web' | 'app', key: string) =>
    createHmac('sha256', context.secret)
      .update(['session-management', actor.userId, caller, kind, key].join(':'))
      .digest('hex');

  let revoke: { handle: string; checkedPassword: string } | undefined;
  if (operation.kind === 'revoke') {
    const parsed = revokeInput.safeParse(operation.input);
    if (!parsed.success) throw new SessionManagementError('VALIDATION_ERROR');
    // Expensive work stays outside the transaction and uses the shared quota.
    revoke = {
      handle: parsed.data.handle,
      checkedPassword: await verifyAccountPassword(
        db,
        actor.userId,
        parsed.data.current_password,
        context
      ),
    };
  }

  return db.client.withSession((session) =>
    withMongoTransaction(
      session,
      async (_, options) => {
        const account = await db
          .collection<{ password: string; authVersion?: number; isVirtual?: boolean }>('users')
          .findOne(
            { _id: user, isVirtual: { $ne: true } },
            { ...options(), projection: { password: 1, authVersion: 1 } }
          );
        if (
          !account ||
          (account.authVersion ?? 0) !== authVersion ||
          (revoke && account.password !== revoke.checkedPassword)
        )
          throw new SessionManagementError('UNAUTHORIZED');
        const active = () => ({ user, revokedAt: null, expiresAt: { $gt: new Date() } });
        const credentialHash = mobileCredentialHash(account.password);
        const projection = { createdAt: 1, expiresAt: 1 };
        const browsers = await web
          .find(
            { ...active(), authVersion },
            { ...options(), projection: { ...projection, device: 1 } }
          )
          .toArray();
        if (!browsers.some((row) => row._id === caller))
          throw new SessionManagementError('UNAUTHORIZED');
        const devices = await app
          .find({ ...active(), credentialHash }, { ...options(), projection })
          .toArray();

        if (revoke) {
          const browser = browsers.find(
            (row) => row._id !== caller && handle('web', row._id) === revoke.handle
          );
          const device = devices.find(
            (row) => handle('app', row._id.toHexString()) === revoke.handle
          );
          if (!browser && !device) throw new SessionManagementError('RESOURCE_CHANGED');
          // Force a write conflict if the initiating login was concurrently
          // signed out or revoked, including two browsers revoking each other.
          const locked = await web.updateOne(
            { ...active(), authVersion, _id: caller },
            { $inc: { managementRevision: 1 } },
            options()
          );
          if (locked.matchedCount !== 1) throw new SessionManagementError('UNAUTHORIZED');
          const update = { $set: { revokedAt: new Date() } };
          const result = browser
            ? await web.updateOne({ ...active(), authVersion, _id: browser._id }, update, options())
            : await app.updateOne(
                { ...active(), credentialHash, _id: device!._id },
                update,
                options()
              );
          if (result.modifiedCount !== 1) throw new SessionManagementError('RESOURCE_CHANGED');
        }

        const rows: AccountSession[] = [
          ...browsers.map((row) => ({
            kind: 'web' as const,
            device: row.device ?? null,
            createdAt: row.createdAt.toISOString(),
            expiresAt: row.expiresAt.toISOString(),
            handle: row._id === caller ? null : handle('web', row._id),
          })),
          ...devices.map((row) => ({
            kind: 'app' as const,
            device: null,
            createdAt: row.createdAt.toISOString(),
            expiresAt: row.expiresAt.toISOString(),
            handle: handle('app', row._id.toHexString()),
          })),
        ];
        return rows
          .filter((row) => row.handle !== revoke?.handle)
          .sort(
            (a, b) =>
              Number(!b.handle) - Number(!a.handle) || b.createdAt.localeCompare(a.createdAt)
          );
      },
      {
        readConcern: { level: 'snapshot' },
        writeConcern: { w: 'majority' },
        readPreference: 'primary',
        budgetMS: 10000,
      }
    )
  );
}
