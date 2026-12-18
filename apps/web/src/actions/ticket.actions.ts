'use server';
import mongoose from 'mongoose';
import type { TicketWallet, TicketView } from '@travel-budget/contracts';
import { getTripMembership } from '@/lib/permissions';
import { ReceiptReadError } from '@/lib/receiptRead';
import { ticketWallet, ticketView } from '@/lib/ticketRead';
import type { ActionResult } from './types';
import { withLedgerAuth as withAuth } from './withAuth';

async function memberRead<T>(
  actor: string,
  trip: string,
  read: (tripId: string) => Promise<T>
): Promise<ActionResult<T>> {
  try {
    const membership = await getTripMembership(actor, trip, { validateChildren: false });
    if (!membership) return { success: false, error: 'NOT_FOUND', code: 'NOT_FOUND' };
    return { success: true, data: await read(membership.tripId) };
  } catch (error) {
    const code =
      error instanceof ReceiptReadError && error.code !== 'ATTACHMENT_DATA_INVALID'
        ? 'NOT_FOUND'
        : 'INTERNAL_ERROR';
    return { success: false, error: code, code };
  }
}

export const getTicketWallet = withAuth((session, trip: string) =>
  memberRead<TicketWallet>(session.userId, trip, (id) =>
    ticketWallet(mongoose.connection.db!, session.userId, id)
  )
);
export const getTicketView = withAuth(
  (session, trip: string, activity: string, attachment: string) =>
    memberRead<TicketView>(session.userId, trip, (id) =>
      ticketView(mongoose.connection.db!, session.userId, id, activity, attachment)
    )
);
