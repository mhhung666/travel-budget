import { personalBudgetSchema } from '@travel-budget/contracts';
import { apiLedgerResponse, v2Output } from '@/lib/mobile/ledgerHttp';
import { requireMobileUser } from '@/lib/mobile/session';
import { mobilePersonalBudget } from '@/lib/mobile/budget';
export const runtime = 'nodejs';
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return apiLedgerResponse(v2Output.service(personalBudgetSchema), async () => {
    const actor = await requireMobileUser(request);
    return mobilePersonalBudget(request, actor.id, (await params).id);
  });
}
