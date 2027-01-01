import type { Location } from '../../types/common/location.ts';

// Present the verified feature, never the municipality stored as a picker
// shortcut. Forms keep the original provider fields alongside the label.
export function locationName(point: Location, locale: string) {
  const ref = point.place ?? point;
  const localized = ref.names?.[locale];
  return typeof localized === 'string' && localized ? localized : ref.name;
}

export function locationCountry(point: Location) {
  if (point.place) return point.place.countryCode;
  if (point.reviewInfo) return point.reviewInfo.countryCode;
  return point.country_code;
}

// Read-only annotations, suggestions and reconciliation receipts are never
// submitted by editors. The server uses the same allowlist for new picks.
export function pickerFields(p: Location): Location {
  const { name, names, display_name, lat, lon, country, country_code, picker } = p;
  const source: Location = {
    name,
    display_name,
    lat,
    lon,
    ...(names ? { names } : {}),
    ...(country ? { country } : {}),
    ...(country_code ? { country_code } : {}),
    ...(picker ? { picker } : {}),
  };
  return source;
}
