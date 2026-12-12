import { createHash } from 'node:crypto';
import { z } from 'zod';
import { idSchema } from '@travel-budget/contracts';

const tripAccess = z.strictObject({
  tripId: idSchema.toLowerCase(),
  scopes: z.array(z.enum(['itinerary:read', 'budget:read'])).max(2),
});
const localGrant = z.strictObject({
  tokenHash: z.string().regex(/^[a-f0-9]{64}$/),
  expiresAt: z.iso.datetime(),
  actorId: idSchema.toLowerCase(),
  trips: z
    .array(tripAccess)
    .min(1)
    .max(20)
    .refine((trips) => new Set(trips.map((t) => t.tripId)).size === trips.length),
});
export type ReadGrant = Pick<z.infer<typeof localGrant>, 'actorId' | 'trips'>;

// P1 only. Never accept a Web session, a Mobile JWT or a caller-supplied actor.
export function localGrantFor(request: Request): ReadGrant | 401 | 403 | 404 {
  const config = process.env.MCP_LOCAL_GRANTS;
  if (!config || (process.env.NODE_ENV !== 'development' && process.env.NODE_ENV !== 'test'))
    return 404;
  const url = new URL(request.url);
  const host = request.headers.get('host');
  const origin = request.headers.get('origin');
  if (
    !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
    (host !== null && !/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host)) ||
    (origin !== null && origin !== url.origin)
  )
    return 403;

  const match = /^Bearer ([a-f0-9]{64})$/i.exec(request.headers.get('authorization') ?? '');
  if (!match) return 401;
  const hash = createHash('sha256').update(match[1]).digest('hex');
  try {
    const grants = z.array(localGrant).max(20).parse(JSON.parse(config));
    const matches = grants.filter((g) => g.tokenHash === hash);
    if (matches.length !== 1 || Date.parse(matches[0].expiresAt) <= Date.now()) return 401;
    const { actorId, trips } = matches[0];
    return { actorId, trips };
  } catch {
    return 404;
  }
}
