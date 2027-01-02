import { isValidHashCode } from './hashcode';
import type { Trip } from '@/types';

/** Build the public claim URL for a virtual member using the trip share code. */
export function buildVirtualMemberInvitePath(
  trip: Pick<Trip, 'hash_code'>,
  username: string
): string {
  return `/link-virtual/${encodeURIComponent(trip.hash_code)}/${encodeURIComponent(username)}`;
}

export const inviterMarkerPattern = /^[A-Za-z0-9_-]{22}$/;

/** Leave the opaque sharing hint out of the join request and its offline recovery journal. */
export function parseTripInvitation(value: string): { code: string; by?: string } | null {
  const input = value.trim();
  if (!input) return null;

  const bareCode = input.toLowerCase();
  if (isValidHashCode(bareCode)) return { code: bareCode };

  try {
    const url = new URL(input, 'https://invitation.local');
    const segments = url.pathname.split('/').filter(Boolean);
    if (segments.length !== 2 || segments[0] !== 'join') return null;

    const code = decodeURIComponent(segments[1]).toLowerCase();
    if (!isValidHashCode(code)) return null;
    const by = url.searchParams.get('by');
    return by && inviterMarkerPattern.test(by) ? { code, by } : { code };
  } catch {
    return null;
  }
}

export function parseTripInviteInput(value: string): string | null {
  return parseTripInvitation(value)?.code ?? null;
}
