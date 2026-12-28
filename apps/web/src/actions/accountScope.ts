import type { SessionPayload } from '@/lib/auth';

// Another tab can replace the cookie without replacing this tab's account or
// QueryClient. Only the verified session grants access. A supplied page identity
// can veto a request, never choose its owner. Older callers may omit it.
export function accountMismatch(
  session: Pick<SessionPayload, 'userId'> | null,
  expectedAccount: string | undefined
) {
  if (expectedAccount !== undefined && expectedAccount !== (session?.userId ?? ''))
    return { success: false, code: 'UNAUTHORIZED', error: 'ACCOUNT_CHANGED' } as const;
}
