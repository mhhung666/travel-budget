import { unreadCountSchema } from '@travel-budget/contracts';
import { countUnreadNotifications } from '@/lib/notificationInbox';
import { requireMobileUser } from '@/lib/mobile/session';
import { apiLedgerResponse, v2Output } from '@/lib/mobile/ledgerHttp';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  return apiLedgerResponse(v2Output.none(unreadCountSchema), async () =>
    countUnreadNotifications((await requireMobileUser(request)).id)
  );
}
