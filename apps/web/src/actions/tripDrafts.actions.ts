'use server';

import { dbConnect } from '@/lib/mongodb';
import { getTripMembership } from '@/lib/permissions';
import { tripIdOrCodeSchema } from '@/lib/validation';
import { connections } from '@/lib/mcp/oauth/grants';
import { pendingReviews } from '@/lib/mcp/pendingReviews';
import { withLedgerAuth } from './withAuth';
import type { ActionResult } from './types';

export type TripDraftLink = {
  href: string;
  label: string;
  expiresAt: string;
};

export const getTripDrafts = withLedgerAuth(
  async (session, input: string): Promise<ActionResult<TripDraftLink[] | null>> => {
    const id = tripIdOrCodeSchema.parse(input);
    const member = await getTripMembership(session.userId, id, {
      validateChildren: false,
      excludeDeleting: true,
    });
    if (!member) return { success: false, error: 'FORBIDDEN', code: 'FORBIDDEN' };
    const db = (await dbConnect()).connection.db!;
    const grants = await connections(db, session.userId, session.authVersion ?? 0);
    const reviews = await pendingReviews(
      db,
      session.userId,
      grants,
      [{ id: member.tripId, isAdmin: member.role === 'admin' }],
      member.tripId
    );
    return {
      success: true,
      data:
        reviews?.map(({ href, label, expiresAt }) => ({
          href,
          label,
          expiresAt: expiresAt.toISOString(),
        })) ?? null,
    };
  }
);
