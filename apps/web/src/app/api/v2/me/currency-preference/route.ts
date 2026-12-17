import { currencyPreferenceSchema } from '@travel-budget/contracts';
import {
  AccountProfileError,
  readCurrencyPreference,
  updateCurrencyPreference,
} from '@/lib/accountProfile';
import { ApiError, readBody } from '@/lib/mobile/http';
import { apiLedgerResponse, v2Output } from '@/lib/mobile/ledgerHttp';
import { requireMobileUser } from '@/lib/mobile/session';

export const runtime = 'nodejs';

async function preference(request: Request, write: boolean) {
  const actor = await requireMobileUser(request);
  try {
    return write
      ? await updateCurrencyPreference(actor.id, await readBody(request, currencyPreferenceSchema))
      : await readCurrencyPreference(actor.id);
  } catch (error) {
    if (error instanceof AccountProfileError)
      throw new ApiError(error.code === 'NOT_FOUND' ? 404 : 400, error.code);
    throw error;
  }
}

export async function GET(request: Request) {
  return apiLedgerResponse(v2Output.none(currencyPreferenceSchema), () =>
    preference(request, false)
  );
}

export async function PATCH(request: Request) {
  return apiLedgerResponse(v2Output.none(currencyPreferenceSchema), () =>
    preference(request, true)
  );
}
