import type { Location } from '@/types';
import { placeReviewInfo, storedPlaceMetadata } from './resolve';

export function memberPlace(point: Location) {
  const result = storedPlaceMetadata(point);
  return result.placeReview
    ? { ...result, reviewInfo: placeReviewInfo(point, result.placeReview) }
    : result;
}

// Whitelist the legacy wire fields for native and public reads. Backfill
// markers never travel, even in an authenticated member's cached data.
export function locationForViewer(
  point: Location | null | undefined,
  member = false
): Location | null {
  if (!point || typeof point !== 'object') return null;
  const { name, display_name, lat, lon, country_code, country, names, picker } = point;
  return {
    name,
    display_name,
    lat,
    lon,
    ...(names !== undefined ? { names } : {}),
    ...(country_code !== undefined ? { country_code } : {}),
    ...(country !== undefined ? { country } : {}),
    // Preserve a stored longitude labelled "lng" in the member DTO. It is
    // not a validated picker coordinate and supplies no grouping identity.
    ...(member && 'lng' in point && typeof point.lng === 'number' ? { lng: point.lng } : {}),
    ...(member && picker ? { picker } : {}),
    ...(member && typeof name === 'string' ? memberPlace(point) : {}),
  };
}
