import { locationKey, type MapPlace, type MapCoordinate } from './footprints.ts';

type DayPoint = MapCoordinate & { planned?: boolean; weight: number };

/** Group only visible places and retain keys for opening their related trips. */
export function countryBreakdown(places: MapPlace[], days: DayPoint[], plannedOnly: Set<string>) {
  const counts = new Map<string, number>();
  for (const point of days) {
    if (point.planned) continue;
    const key = locationKey(point);
    counts.set(key, (counts.get(key) ?? 0) + point.weight);
  }
  const rows = new Map<
    string,
    { code: string; keys: string[]; visits: number; planned: boolean }
  >();
  for (const p of places) {
    const code = p.countryCode;
    if (!code || (p.planned && !plannedOnly.has(code))) continue;
    const row = rows.get(code) ?? { code, keys: [], visits: 0, planned: p.planned };
    row.keys.push(p.key);
    if (!p.planned) row.visits += counts.get(locationKey(p)) ?? 0;
    rows.set(code, row);
  }
  return Array.from(rows.values()).sort(
    (a, b) =>
      Number(a.planned) - Number(b.planned) || b.visits - a.visits || b.keys.length - a.keys.length
  );
}
