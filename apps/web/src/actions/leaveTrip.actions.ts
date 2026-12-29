'use server';

import mongoose from 'mongoose';
import { tripAccessInput } from '@travel-budget/contracts';
import { getEnv } from '@/lib/env';
import { getTripMembership } from '@/lib/permissions';
import { manageTripAccess, readTripAccess } from '@/lib/tripAccess';
import { tripIdOrCodeSchema } from '@/lib/validation';
import { accountMismatch } from './accountScope';
import type { ActionResult } from './types';
import { withLedgerAuth } from './withAuth';

type LeavePreview = { name: string; canLeave: boolean; accessRevision: string };
const missing = { success: false, code: 'NOT_FOUND', error: 'NOT_FOUND' } as const;

export const previewLeaveTrip = withLedgerAuth(
  async (session, trip: string, expectedAccount: string): Promise<ActionResult<LeavePreview>> => {
    const mismatch = accountMismatch(session, expectedAccount ?? '');
    if (mismatch) return mismatch;
    const member = await getTripMembership(session.userId, tripIdOrCodeSchema.parse(trip), {
      validateChildren: false,
    });
    if (!member) return missing;
    const { name, canLeave, accessRevision } = await readTripAccess(
      mongoose.connection.db!,
      session.userId,
      member.tripId,
      getEnv().JWT_SECRET
    );
    return { success: true, data: { name, canLeave, accessRevision } };
  }
);

export const leaveTrip = withLedgerAuth(
  async (
    session,
    trip: string,
    revision: string,
    requestId: string,
    expectedAccount: string
  ): Promise<ActionResult<null>> => {
    const mismatch = accountMismatch(session, expectedAccount ?? '');
    if (mismatch) return mismatch;
    // A Web caller cannot choose a different access operation or target member.
    const input = tripAccessInput.parse({
      action: 'leave',
      expected_revision: revision,
      client_request_id: requestId,
    });
    const member = await getTripMembership(session.userId, tripIdOrCodeSchema.parse(trip), {
      validateChildren: false,
    });
    if (!member) return missing;
    await manageTripAccess(
      mongoose.connection.db!,
      session.userId,
      member.tripId,
      input,
      getEnv().JWT_SECRET
    );
    return { success: true, data: null };
  }
);
