import { ticketViewSchema } from '@travel-budget/contracts';
import { apiLedgerResponse, v2Output } from '@/lib/mobile/ledgerHttp';
import { mobileOperation } from '@/lib/mobile/operations';
export const runtime = 'nodejs';
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string; activityId: string; attachmentId: string }> }
) {
  return apiLedgerResponse(v2Output.none(ticketViewSchema), () =>
    mobileOperation('itinerary.ticketView', request, params)
  );
}
