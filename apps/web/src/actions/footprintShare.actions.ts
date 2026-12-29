'use server';
import { randomInt } from 'node:crypto';
import { User } from '@/models';
import { dbConnect } from '@/lib/mongodb';
import {
  readPublicFootprints,
  type FootprintScope,
  type PublicFootprints,
} from '@/lib/publicFootprints';
import {
  footprintScopeSchema,
  footprintCodeSchema,
  footprintPublishSchema,
} from '@/lib/validation';
import { withLedgerAuth } from './withAuth';
import type { ActionResult } from './types';

export interface FootprintLink {
  code: string;
  scope: FootprintScope | null;
}

function predicate(previous: string | null) {
  return previous
    ? {
        $or: [
          { 'footprintShare.code': previous },
          {
            footprintShare: { $exists: false },
            mapShareDetached: { $ne: true },
            mapShareCode: previous,
          },
        ],
      }
    : {
        footprintShare: { $exists: false },
        $or: [{ mapShareDetached: true }, { mapShareCode: null }],
      };
}

function validDay(through: string) {
  const now = Date.now();
  // Permit the viewer's current calendar day in any real UTC offset, not a future cutoff.
  return (
    through >= new Date(now - 12 * 3600000).toISOString().slice(0, 10) &&
    through <= new Date(now + 14 * 3600000).toISOString().slice(0, 10)
  );
}

export const previewFootprints = withLedgerAuth(
  async (
    session,
    input: FootprintScope
  ): Promise<ActionResult<{ link: FootprintLink | null; preview: PublicFootprints }>> => {
    const scope = footprintScopeSchema.parse(input);
    if (!validDay(scope.through))
      return { success: false, error: 'VALIDATION_ERROR', code: 'VALIDATION_ERROR' };
    await dbConnect();
    const owner = await User.findById(session.userId)
      .select('footprintShare mapShareDetached mapShareCode')
      .lean();
    if (!owner) return { success: false, error: 'NOT_FOUND', code: 'NOT_FOUND' };
    const active = owner.footprintShare;
    const link = active
      ? { code: active.code, scope: { year: active.year ?? null, through: active.through } }
      : !owner.mapShareDetached && owner.mapShareCode
        ? { code: owner.mapShareCode, scope: null }
        : null;
    return {
      success: true,
      data: { link, preview: await readPublicFootprints(session.userId, scope) },
    };
  }
);

export const publishFootprints = withLedgerAuth(
  async (
    session,
    input: FootprintScope & { previous: string | null }
  ): Promise<ActionResult<FootprintLink>> => {
    const { previous, ...scope } = footprintPublishSchema.parse(input);
    if (!validDay(scope.through))
      return { success: false, error: 'VALIDATION_ERROR', code: 'VALIDATION_ERROR' };
    await dbConnect();
    const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
    let code: string;
    do {
      code = Array.from({ length: 10 }, () => alphabet[randomInt(alphabet.length)]).join('');
    } while (await User.exists({ $or: [{ mapShareCode: code }, { 'footprintShare.code': code }] }));
    const result = await User.updateOne(
      { _id: session.userId, isVirtual: { $ne: true }, ...predicate(previous) },
      { $set: { mapShareDetached: true, footprintShare: { code, ...scope } } }
    );
    if (result.matchedCount !== 1) return { success: false, error: 'CONFLICT', code: 'CONFLICT' };
    return { success: true, data: { code, scope } };
  }
);

export const unpublishFootprints = withLedgerAuth(
  async (session, previous: string): Promise<ActionResult<null>> => {
    const code = footprintCodeSchema.parse(previous);
    await dbConnect();
    const result = await User.updateOne(
      { _id: session.userId, isVirtual: { $ne: true }, ...predicate(code) },
      { $set: { mapShareDetached: true }, $unset: { footprintShare: 1 } }
    );
    if (result.matchedCount !== 1) return { success: false, error: 'CONFLICT', code: 'CONFLICT' };
    return { success: true, data: null };
  }
);
