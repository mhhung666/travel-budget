import type { SessionManager } from '@/api/session';
import { invitationSchema } from '@/api/contracts';

/** Invitation URLs are credentials. Never place these responses in the query or draft cache. */
export function requestInvitation(
  manager: SessionManager,
  accountId: string,
  tripId: string,
  signal: AbortSignal
) {
  return manager.requestAs(
    accountId,
    `/trips/${encodeURIComponent(tripId)}/invitation`,
    invitationSchema,
    { signal }
  );
}
