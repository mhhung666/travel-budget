import { TicketDenied, TicketOffline, type TicketSource } from '@travel-budget/companion';
import { ticketKinds, ticketWalletSchema, ticketViewSchema } from '@travel-budget/contracts';
import type { DraftCatalog } from '@/features/localDrafts/catalog';
import type { SessionManager } from './session';
import { ApiError } from './client';

export function ticketSource(
  manager: SessionManager,
  accountId: string,
  tripId: string,
  catalog: DraftCatalog
): TicketSource {
  const scope = { accountId, environment: manager.api.environment };
  const path = '/trips/' + encodeURIComponent(tripId) + '/itinerary/tickets';
  const access = catalog.captureAccess(scope);
  const check = () => {
    access(tripId);
    if (!catalog.isVisible(scope, tripId) || manager.getSnapshot().user?.id !== accountId)
      throw new TicketDenied();
  };
  async function member<T>(call: () => Promise<T>, wallet = false) {
    try {
      check();
      const result = await call();
      check();
      return result;
    } catch (error) {
      if (error instanceof ApiError) {
        if ([401, 403, 404].includes(error.status)) {
          if (
            wallet &&
            [403, 404].includes(error.status) &&
            error.code === 'NOT_FOUND' &&
            manager.getSnapshot().user?.id === accountId
          )
            void catalog.deny(scope, tripId).catch(() => {});
          throw new TicketDenied();
        }
        if (['TIMEOUT', 'NETWORK'].includes(error.code)) throw new TicketOffline();
      }
      throw error;
    }
  }
  return {
    tripId,
    list: (signal) =>
      member(
        () =>
          manager.requestAs(
            accountId,
            path + '?ticketKinds=' + ticketKinds.join(','),
            ticketWalletSchema,
            { signal, beforeSend: check }
          ),
        true
      ),
    file: (id, file, signal) =>
      member(() =>
        manager.requestAs(
          accountId,
          path + '/' + encodeURIComponent(id) + '/' + encodeURIComponent(file),
          ticketViewSchema,
          { signal, beforeSend: check }
        )
      ),
    async download(url, file, signal) {
      check();
      const response = await fetch(url, {
        signal,
        cache: 'no-store',
        credentials: 'omit',
        redirect: 'error',
      });
      if (
        !response.ok ||
        response.headers.get('content-type')?.split(';')[0] !== file.contentType ||
        (response.headers.has('content-length') &&
          Number(response.headers.get('content-length')) !== file.size)
      )
        throw new Error('BAD_FILE');
      const bytes = new Uint8Array(await response.arrayBuffer());
      check();
      return bytes;
    },
  };
}
