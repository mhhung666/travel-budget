import { createHmac } from 'node:crypto';
import { getEnv } from './env';

/** Identifies the sharing member without putting a user ID in the public URL.
 * This hint never grants access. Only compare it with members of the just-joined trip. */
export function tripInviterMarker(code: string, userId: string) {
  return createHmac('sha256', getEnv().JWT_SECRET)
    .update('trip-inviter:v1:' + code + ':' + userId)
    .digest('base64url')
    .slice(0, 22);
}

export function withInviter<T extends { hash_code: string }>(trip: T, actorId: string) {
  return { ...trip, invite_by: tripInviterMarker(trip.hash_code, actorId) };
}
