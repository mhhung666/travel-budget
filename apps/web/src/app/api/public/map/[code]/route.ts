import { NextResponse } from 'next/server';
import { dbConnect } from '@/lib/mongodb';
import { User } from '@/models';
import { isValidHashCode } from '@/lib/hashcode';
import { footprintScopeSchema } from '@/lib/validation';
import { readPublicFootprints } from '@/lib/publicFootprints';
import { PublicApiError, apiError } from '@/lib/publicApiError';
import { logger } from '@/lib/logger';

export async function GET(_request: Request, context: { params: Promise<{ code: string }> }) {
  try {
    const { code } = await context.params;
    if (!isValidHashCode(code)) return apiError(PublicApiError.NOT_FOUND, 404);
    await dbConnect();
    const user = await User.findOne({
      $or: [
        { 'footprintShare.code': code },
        { mapShareCode: code, mapShareDetached: { $ne: true }, footprintShare: { $exists: false } },
      ],
    })
      .select('_id footprintShare')
      .lean();
    if (!user) return apiError(PublicApiError.NOT_FOUND, 404);
    const link = user.footprintShare;
    const scope = link
      ? footprintScopeSchema.safeParse({ year: link.year, through: link.through })
      : null;
    if (scope && !scope.success) return apiError(PublicApiError.NOT_FOUND, 404);
    return NextResponse.json(await readPublicFootprints(user._id, scope?.data ?? null), {
      headers: { 'Cache-Control': 'private, no-store' },
    });
  } catch (error) {
    logger.error('Get public map error', error);
    return apiError(PublicApiError.INTERNAL_ERROR, 500);
  }
}
