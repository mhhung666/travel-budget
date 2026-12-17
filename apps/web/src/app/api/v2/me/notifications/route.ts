import { inboxCommandInput, inboxResultSchema, inboxSchema } from '@travel-budget/contracts';
import { readInbox, markInboxRead } from '@/lib/notificationInbox';
import { requireMobileUser } from '@/lib/mobile/session';
import { apiLedgerResponse, v2Output } from '@/lib/mobile/ledgerHttp';
import { ApiError, readBody } from '@/lib/mobile/http';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  return apiLedgerResponse(v2Output.none(inboxSchema), async () =>
    readInbox((await requireMobileUser(request)).id)
  );
}
export async function PATCH(request: Request) {
  return apiLedgerResponse(v2Output.none(inboxResultSchema), async () => {
    const actor = await requireMobileUser(request);
    const result = await markInboxRead(actor.id, await readBody(request, inboxCommandInput));
    if (!result) throw new ApiError(404, 'NOT_FOUND');
    return result;
  });
}
