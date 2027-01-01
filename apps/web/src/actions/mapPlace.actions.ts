'use server';

import mongoose from 'mongoose';
import { getTripMembership } from '@/lib/permissions';
import { confirmMapPlacesSchema, type ConfirmMapPlacesInput } from '@/lib/validation';
import { confirmTripPlaces } from '@/lib/places/confirm';
import { withLedgerAuth } from './withAuth';
import type { ActionResult } from './types';

export const confirmMapPlaces = withLedgerAuth(
  async (session, input: ConfirmMapPlacesInput): Promise<ActionResult<{ confirmed: number }>> => {
    const { tripId, selections } = confirmMapPlacesSchema.parse(input);
    const membership = await getTripMembership(session.userId, tripId, {
      excludeDeleting: true,
      validateChildren: false,
    });
    if (!membership) return { success: false, error: 'NOT_FOUND', code: 'NOT_FOUND' };
    if (membership.role !== 'admin')
      return { success: false, error: 'FORBIDDEN', code: 'FORBIDDEN' };
    const data = await confirmTripPlaces(
      mongoose.connection.db!,
      session.userId,
      membership.tripId,
      selections
    );
    return { success: true, data };
  }
);
