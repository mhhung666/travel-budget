'use server';

import { z } from 'zod';
import { placeMetadata } from '@/lib/places/resolve';
import { searchDayCatalogue } from '@/lib/places/dayCatalogue';
import { dbConnect } from '@/lib/mongodb';
import { placeSearchInput, type SearchResults } from '@/lib/places/placeSearch';
import { searchPlaces } from '@/lib/places/searchService';
import { withAuth } from './withAuth';

const searchInput = z.union([
  placeSearchInput,
  placeSearchInput.omit({ city: true }).extend({ catalogue: z.literal(true) }),
]);

// The picker also runs before a trip exists. No trip or calendar data is read.
export const searchLocations = withAuth<[unknown], SearchResults>(async (session, request) => {
  const parsed = searchInput.safeParse(request);
  if (!parsed.success)
    return { success: false, error: 'VALIDATION_ERROR', code: 'VALIDATION_ERROR' };
  // Never send a directory query to the provider, even on a miss.
  if ('catalogue' in parsed.data) {
    const places = searchDayCatalogue(parsed.data.query).map(({ location }) => location);
    return { success: true, data: { places } };
  }
  const result = await dbConnect()
    .then(({ connection }) => searchPlaces(connection.db!, session.userId, parsed.data))
    .catch(() => ({ error: 'PLACE_SEARCH_FAILED' }) as const);
  if ('error' in result) {
    const code = result.error === 'RATE_LIMITED' ? 'RATE_LIMITED' : 'INTERNAL_ERROR';
    return { success: false, error: code, code };
  }
  // Return the server's classification for day-area eligibility. Never
  // cache a form-specific filter in the shared Web/MCP search cache.
  return {
    success: true,
    data: { ...result, places: result.places.map((p) => ({ ...p, ...placeMetadata(p) })) },
  };
});
