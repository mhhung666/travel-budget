import type { Location } from '@/types';

// Whitelist the legacy wire fields for native and public reads. Backfill
// markers never travel, even in an authenticated member's cached data.
export function locationForViewer(
  point: Location | null | undefined,
  member = false
): Location | null {
  if (!point) return null;
  const { name, display_name, lat, lon, country_code, country, names, place, placeReview, picker } =
    point;
  return {
    name,
    display_name,
    lat,
    lon,
    ...(names !== undefined ? { names } : {}),
    ...(country_code !== undefined ? { country_code } : {}),
    ...(country !== undefined ? { country } : {}),
    ...(member && picker ? { picker } : {}),
    ...(member && place ? { place } : {}),
    ...(member && placeReview ? { placeReview } : {}),
  };
}
