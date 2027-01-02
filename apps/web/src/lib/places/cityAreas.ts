// Exact, coextensive administrative areas with a city identity in our atlas.
// These are roll-up keys, never evidence for a new city visit on their own.
export const bangkok = { area: 'admin:TH-10', city: 'ne:1159151509' } as const;
export const taoyuan = {
  area: 'admin:TW-TAO',
  city: 'tw:taoyuan',
  district: 'ne:1159122805',
} as const;
export const cityForArea = new Map([
  [bangkok.area, bangkok.city],
  [taoyuan.area, taoyuan.city],
  ['country:HK', 'ne:1159151629'],
  ['country:MO', 'ne:1159149085'],
]);

// The supplementary worldwide lookup has no province polygons. Keep this
// rejection window identical for the data build and the server resolver.
type Position = { lat: number; lon: number };
export function closeToCity(c: Position) {
  return (p: Position) => Math.abs(c.lat - p.lat) < 0.12 && Math.abs(c.lon - p.lon) < 0.15;
}
