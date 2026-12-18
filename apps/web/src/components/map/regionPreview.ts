import type { PublicFootprints } from '@/lib/publicFootprints';
import { regionPoints } from '@travel-budget/companion/postcard';

/** Only take annual data from the server's already reduced, departure-limited preview. */
export function regionPreview(source: PublicFootprints, year: number | null) {
  if (!source.regional) throw new Error('Use a reduced map preview');
  const stops = source.destinations
    .filter((p) => year === null || p.years.includes(year))
    .map((p) => p.point);
  const days = year === null ? source.totals : source.heat.filter((p) => p.year === year);
  return {
    trips: year === null ? source.tripCounts.total : (source.tripCounts.byYear[year] ?? 0),
    points: regionPoints([...stops, ...days]),
  };
}
