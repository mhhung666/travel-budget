import { tripEstimateIds, tripShareEstimatesSchema } from '@travel-budget/contracts';
import { ApiError } from '@/lib/mobile/http';
import { apiLedgerResponse, v2Output } from '@/lib/mobile/ledgerHttp';
import { requireMobileUser } from '@/lib/mobile/session';
import { readTripShareEstimates } from '@/lib/tripShareEstimates';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  return apiLedgerResponse(v2Output.service(tripShareEstimatesSchema), async () => {
    const actor = await requireMobileUser(request);
    const params = new URL(request.url).searchParams;
    const parsed = tripEstimateIds.safeParse(params.getAll('tripId'));
    if (!parsed.success || [...params.keys()].some((key) => key !== 'tripId'))
      throw new ApiError(400, 'VALIDATION_ERROR');
    return readTripShareEstimates(actor.id, parsed.data);
  });
}
