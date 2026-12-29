'use server';

import { accountSessions } from '@/lib/accountSessions';
import { withAccountManagement } from './withAccountManagement';

export async function listAccountSessions(expectedAccount: string) {
  return withAccountManagement(expectedAccount, ({ db, context }, session) =>
    accountSessions(db, session, context, { kind: 'list' })
  );
}

export async function revokeAccountSession(input: unknown, expectedAccount: string) {
  return withAccountManagement(expectedAccount, ({ db, context }, session) =>
    accountSessions(db, session, context, { kind: 'revoke', input })
  );
}
