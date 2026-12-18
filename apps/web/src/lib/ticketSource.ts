import { ticketPdf } from './ticketPdf';
import { TicketDenied, TicketOffline, type TicketSource } from '@travel-budget/companion';
import { getTicketWallet, getTicketView, type ActionResult } from '@/actions';

async function member<T>(work: Promise<ActionResult<T>>) {
  try {
    const result = await work;
    if (result.success) return result.data;
    if (['NOT_FOUND', 'UNAUTHORIZED', 'FORBIDDEN'].includes(result.code ?? ''))
      throw new TicketDenied();
    throw new Error('READ_FAILED');
  } catch (error) {
    if (!(error instanceof TicketDenied) && !navigator.onLine) throw new TicketOffline();
    throw error;
  }
}
export function webSource(tripId: string): TicketSource {
  return {
    tripId,
    list: () => member(getTicketWallet(tripId)),
    file: (activity, id) => member(getTicketView(tripId, activity, id)),
    async download(url, file, signal) {
      const response = await fetch(url, {
        signal,
        cache: 'no-store',
        credentials: 'omit',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
      });
      if (
        !response.ok ||
        response.headers.get('content-type')?.split(';')[0] !== file.contentType ||
        (response.headers.has('content-length') &&
          Number(response.headers.get('content-length')) !== file.size)
      )
        throw new Error('BAD_FILE');
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (file.contentType === 'application/pdf') await ticketPdf();
      return bytes;
    },
  };
}
