import { spendingSummarySchema } from '@travel-budget/contracts';
import { apiLedgerResponse, v2Output } from '@/lib/mobile/ledgerHttp';
import { requireMobileUser } from '@/lib/mobile/session';
import { memberSpending } from '@/lib/mobile/spending';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  return apiLedgerResponse(v2Output.service(spendingSummarySchema), async () => {
    const actor = await requireMobileUser(request);
    return memberSpending(actor.id, request);
  });
}
