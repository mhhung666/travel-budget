'use server';

import { dbConnect } from '@/lib/mongodb';
import { placeSearchInput, type SearchResults } from '@/lib/places/placeSearch';
import { searchPlaces } from '@/lib/places/searchService';
import { withAuth } from './withAuth';

// The picker also runs before a trip exists. No trip or calendar data is read.
export const searchLocations = withAuth<[unknown], SearchResults>(async (session, request) => {
  const parsed = placeSearchInput.safeParse(request);
  if (!parsed.success)
    return { success: false, error: 'VALIDATION_ERROR', code: 'VALIDATION_ERROR' };
  const result = await dbConnect()
    .then(({ connection }) => searchPlaces(connection.db!, session.userId, parsed.data))
    .catch(() => ({ error: 'PLACE_SEARCH_FAILED' }) as const);
  if ('error' in result) {
    const code = result.error === 'RATE_LIMITED' ? 'RATE_LIMITED' : 'INTERNAL_ERROR';
    return { success: false, error: code, code };
  }
  return { success: true, data: result };
});
