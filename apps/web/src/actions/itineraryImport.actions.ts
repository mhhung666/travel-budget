'use server';

import { z } from 'zod';
import mongoose from 'mongoose';
import { dbConnect } from '@/lib/mongodb';
import {
  withItineraryDayUpdateTransaction,
  ItineraryDayUpdateError,
} from '@/lib/itineraryDayUpdate';
import { getTripMembership } from '@/lib/permissions';
import {
  itineraryImportDraftSchema,
  type ItineraryImportDay,
} from '@/lib/ai/itineraryImportSchema';
import { logger } from '@/lib/logger';
import { logActivity } from '@/lib/activity';
import { withLedgerAuth as withAuth } from './withAuth';
import type { ActionResult } from './types';

const confirmItineraryImportInputSchema = z
  .object({
    operationId: z.string().uuid(),
    draft: itineraryImportDraftSchema,
  })
  .strict();

export type {
  ItineraryImportDayStatus,
  ItineraryImportDayErrorCode,
  ItineraryImportDayResult,
} from '@/lib/ai/itineraryImportDay';
import {
  appendImportDay,
  failed,
  type ItineraryImportDayResult,
} from '@/lib/ai/itineraryImportDay';
export type ItineraryImportConfirmation = {
  operationId: string;
  days: ItineraryImportDayResult[];
  summary: {
    successfulDays: number;
    addedActivities: number;
    alreadyImportedDays: number;
    failedDays: number;
  };
};

type GroupedDay = ItineraryImportDay & { date?: string };

function formatDate(value: Date | null | undefined): string | null {
  return value ? value.toISOString().slice(0, 10) : null;
}

function groupDaysByDate(days: ItineraryImportDay[]): GroupedDay[] {
  const grouped = new Map<string, GroupedDay>();
  const withoutDate: GroupedDay[] = [];

  for (const day of days) {
    if (!day.date) {
      withoutDate.push({ ...day, activities: [...day.activities] });
      continue;
    }
    const existing = grouped.get(day.date);
    if (!existing) {
      grouped.set(day.date, { ...day, activities: [...day.activities] });
      continue;
    }
    existing.activities.push(...day.activities);
    if (!existing.title && day.title) existing.title = day.title;
    if (day.content)
      existing.content = [existing.content, day.content].filter(Boolean).join('\n\n');
  }

  return [...grouped.values(), ...withoutDate];
}

export const confirmItineraryImport = withAuth(
  async (
    session,
    tripIdOrCode: string,
    input: unknown
  ): Promise<ActionResult<ItineraryImportConfirmation>> => {
    const parsed = confirmItineraryImportInputSchema.safeParse(input);
    if (!parsed.success) {
      return { success: false, error: 'VALIDATION_ERROR', code: 'VALIDATION_ERROR' };
    }

    try {
      const membership = await getTripMembership(session.userId, tripIdOrCode, {
        validateChildren: false,
      });
      if (!membership) return { success: false, error: 'NOT_FOUND', code: 'NOT_FOUND' };
      if (membership.role !== 'admin') {
        return { success: false, error: 'FORBIDDEN', code: 'FORBIDDEN' };
      }

      await dbConnect();
      const db = mongoose.connection.db!;
      const days: ItineraryImportDayResult[] = [];
      // Each date commits independently. Do not run parallel operations in one session.
      for (const day of groupDaysByDate(parsed.data.draft.days)) {
        try {
          days.push(
            await withItineraryDayUpdateTransaction(
              db,
              membership.tripId,
              session.userId,
              async (transactionSession, parent) => {
                const startDate = formatDate(parent.startDate);
                if (!startDate) return failed(day.date ?? '', 'TRIP_DATES_REQUIRED');
                return appendImportDay(
                  db,
                  {
                    tripId: membership.tripId,
                    operationId: parsed.data.operationId,
                    startDate,
                    endDate: formatDate(parent.endDate),
                    day,
                    session: transactionSession,
                  },
                  parent
                );
              }
            )
          );
        } catch (error) {
          const code =
            error instanceof ItineraryDayUpdateError && error.code === 'FORBIDDEN'
              ? 'FORBIDDEN'
              : 'INTERNAL_ERROR';
          logger.warn('AI itinerary import day failed', { status: 'error', errorCode: code });
          days.push(failed(day.date ?? '', code));
        }
      }

      const summary = {
        successfulDays: days.filter((day) => day.status === 'success').length,
        addedActivities: days.reduce((sum, day) => sum + day.addedActivities, 0),
        alreadyImportedDays: days.filter((day) => day.status === 'already_imported').length,
        failedDays: days.filter((day) => day.status === 'failed').length,
      };
      logger.info('AI itinerary import confirmed', {
        status: summary.failedDays > 0 ? 'partial' : 'success',
        ...summary,
      });
      if (summary.addedActivities > 0 || summary.successfulDays > 0) {
        await logActivity({
          tripId: membership.tripId,
          actorId: session.userId,
          type: 'itinerary_imported',
          meta: { days: summary.successfulDays, activities: summary.addedActivities },
        });
      }

      return {
        success: true,
        data: { operationId: parsed.data.operationId, days, summary },
      };
    } catch {
      logger.warn('AI itinerary import confirmation failed', {
        status: 'error',
        errorCode: 'INTERNAL_ERROR',
      });
      return { success: false, error: 'INTERNAL_ERROR', code: 'INTERNAL_ERROR' };
    }
  }
);
