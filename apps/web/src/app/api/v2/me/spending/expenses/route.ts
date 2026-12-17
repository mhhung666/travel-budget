import { spendingPageSchema } from '@travel-budget/contracts';
import { apiLedgerResponse, v2Output } from '@/lib/mobile/ledgerHttp';
import { requireMobileUser } from '@/lib/mobile/session';
import { memberSpendingPage } from '@/lib/mobile/spending';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  return apiLedgerResponse(v2Output.service(spendingPageSchema), async () => {
    const actor = await requireMobileUser(request);
    return memberSpendingPage(actor.id, request);
  });
}
