import { travelMapSchema, travelMapQuery } from '@travel-budget/contracts';
import { readMemberMap } from '@/lib/memberFootprints';
import { ApiError } from '@/lib/mobile/http';
import { apiLedgerResponse, v2Output } from '@/lib/mobile/ledgerHttp';
import { requireMobileUser } from '@/lib/mobile/session';

export const runtime = 'nodejs';
export async function GET(request: Request) {
  return apiLedgerResponse(v2Output.none(travelMapSchema), async () => {
    const actor = await requireMobileUser(request);
    const params = new URL(request.url).searchParams;
    const input = travelMapQuery.safeParse(Object.fromEntries(params));
    if (!input.success || params.size !== 1) throw new ApiError(400, 'VALIDATION_ERROR');
    return readMemberMap(actor.id, input.data.date);
  });
}
