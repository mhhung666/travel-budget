import { forgetTripTickets } from '@/lib/ticketStorage';
import { requireWebLedger } from '@/lib/webLedger';
import { ActionQueryError } from '@/lib/actionQuery';
import type { ActionResult } from '@/actions';

interface PublicEndpoint {
  /** Path relative to /api/public/v2/trips/{tripId}/, e.g. '' for trip, 'itinerary' */
  path: string;
  /**
   * Key in the public JSON response holding the data, e.g. 'itinerary'.
   * Omit when the response body itself is the data (e.g. settlement returns
   * `{ balances, transactions, totalExpenses }` at the top level).
   */
  responseKey?: string;
  /** Require a network read, including when an older service worker controls this tab. */
  fresh?: boolean;
}

type AccessMode = 'member' | 'public';
const accessModeByTrip = new Map<string, Promise<AccessMode>>();
const resolvedAt = new Map<string, number>();

/** Only the public trip read can settle this. A member-only NOT_FOUND may
 * still resolve to a valid read-only share. */
export class TripNotFoundError extends ActionQueryError {
  constructor() {
    super('NOT_FOUND', 'NOT_FOUND');
  }
}

async function fetchPublic<T>(tripId: string, endpoint: PublicEndpoint, defaultValue: T) {
  const monetary = ['', 'shell', 'landing', 'expenses', 'settlement', 'stats'].includes(
    endpoint.path.split('?')[0]
  );
  const path = `/api/public/v2/trips/${encodeURIComponent(tripId)}/${endpoint.path}`;
  // A nonce also defeats offline fallback in older SWs that do not honor no-store.
  const res =
    endpoint.fresh || monetary
      ? await fetch(`${path}${path.includes('?') ? '&' : '?'}_fresh=${crypto.randomUUID()}`, {
          cache: 'no-store',
        })
      : await fetch(path);
  if (res.status === 404) throw new TripNotFoundError();
  if (!res.ok) throw new Error(`Failed to load (${res.status})`);
  const json = await res.json();
  const value = endpoint.responseKey ? json[endpoint.responseKey] : json;
  return monetary ? requireWebLedger((value ?? defaultValue) as T) : ((value ?? defaultValue) as T);
}

/** Test/logout utility; normal sessions are isolated by the hard navigation on auth changes. */
export function clearTripAccessModes() {
  accessModeByTrip.clear();
  resolvedAt.clear();
}

/**
 * Shared queryFn for trip-scoped data with the public-share fallback.
 *
 * The Server Action already encodes authorization. Depending on the action,
 * logged-out visitors return UNAUTHORIZED while logged-in non-members return
 * FORBIDDEN or NOT_FOUND (the latter avoids revealing that a private trip
 * exists). We try the action first, then use the public hash-code endpoint for
 * all three cases. The public endpoint independently validates the hash code,
 * so an ObjectId or an unknown code still returns 404.
 *
 * Throwing (rather than returning a default) is intentional: it keeps
 * `isError` meaningful instead of silently rendering empty data.
 */
export async function fetchWithPublicFallback<T>(
  tripId: string,
  serverAction: (tripId: string) => Promise<ActionResult<T>>,
  publicEndpoint: PublicEndpoint,
  defaultValue: T,
  authenticated = true
): Promise<T> {
  if (!authenticated) return fetchPublic(tripId, publicEndpoint, defaultValue);

  // Recheck remote membership changes on the next resource refetch after 30s.
  const timestamp = resolvedAt.get(tripId);
  if (timestamp !== undefined && Date.now() - timestamp >= 30_000) {
    accessModeByTrip.delete(tripId);
    resolvedAt.delete(tripId);
  }

  const knownMode = accessModeByTrip.get(tripId);
  if (knownMode && (await knownMode) === 'public') {
    return fetchPublic(tripId, publicEndpoint, defaultValue);
  }

  let resolveMode: ((mode: AccessMode) => void) | undefined;
  const ownsResolution = !knownMode;
  if (ownsResolution) {
    accessModeByTrip.set(
      tripId,
      new Promise<AccessMode>((resolve) => {
        resolveMode = resolve;
      })
    );
  }
  const resolution = knownMode ?? accessModeByTrip.get(tripId);
  const stillCurrent = () => accessModeByTrip.get(tripId) === resolution;

  let result: Awaited<ReturnType<typeof serverAction>>;
  try {
    result = await serverAction(tripId);
  } catch (error) {
    // Release callers waiting for access resolution. They will enforce auth again.
    resolveMode?.('member');
    if (ownsResolution && stillCurrent()) accessModeByTrip.delete(tripId);
    throw error;
  }

  if (result.success) {
    resolveMode?.('member');
    if (stillCurrent()) resolvedAt.set(tripId, Date.now());
    return ['', 'shell', 'landing', 'expenses', 'settlement', 'stats'].includes(
      publicEndpoint.path.split('?')[0]
    )
      ? requireWebLedger(result.data)
      : result.data;
  }

  if (
    result.code === 'FORBIDDEN' ||
    result.code === 'UNAUTHORIZED' ||
    result.code === 'NOT_FOUND'
  ) {
    const current = stillCurrent();
    if (current) await forgetTripTickets(tripId).catch(() => {});
    if (resolveMode) resolveMode('public');
    else if (current) accessModeByTrip.set(tripId, Promise.resolve('public'));
    if (current) resolvedAt.set(tripId, Date.now());
    return fetchPublic(tripId, publicEndpoint, defaultValue);
  }

  resolveMode?.('member');
  if (ownsResolution && stillCurrent()) accessModeByTrip.delete(tripId);
  throw new ActionQueryError(result.error, result.code);
}
