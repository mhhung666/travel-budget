import { expect, it } from 'vitest';
import { groupMapPlaces } from '@travel-budget/companion';
import { countryBreakdown } from '@/components/map/countryBreakdown';
import { flightPaths } from '@/components/map/arc';

it('counts distinct places and past itinerary days, with links only to the right status', () => {
  const tokyo = { lat: 35.68, lon: 139.7, countryCode: 'jp', weight: 4 };
  const kyoto = { lat: 35, lon: 135, countryCode: 'JP', weight: 2 };
  const taipei = { lat: 25, lon: 121.5, countryCode: 'TW', weight: 8, planned: true };
  const days = [tokyo, kyoto, { ...tokyo, planned: true }, taipei];
  const all = groupMapPlaces([...days, tokyo]);
  const rows = countryBreakdown(all, days, new Set(['TW']));
  expect(rows).toMatchObject([
    { code: 'JP', visits: 6, planned: false, keys: ['past/35.68,139.7', 'past/35,135'] },
    { code: 'TW', visits: 0, planned: true, keys: ['plan/25,121.5'] },
  ]);
});

it('shows both halves of Pacific flights without drawing a line over Eurasia', () => {
  const tokyo: [number, number] = [35.55, 139.78],
    sf: [number, number] = [37.62, -122.38];
  for (const [a, b] of [
    [tokyo, sf],
    [sf, tokyo],
  ]) {
    const paths = flightPaths(a, b);
    expect(paths).toHaveLength(2);
    expect(paths[0][0][1]).toBeCloseTo(a[1]);
    expect(paths[1].at(-1)![1]).toBeCloseTo(b[1]);
    expect(paths[0].at(-1)![0]).toBeCloseTo(paths[1][0][0]);
    expect(paths[0].at(-1)![1]).toEqual(-paths[1][0][1]);
    expect(paths.flat().every(([, lon]) => Math.abs(lon) <= 180 && Math.abs(lon) > 120)).toBe(true);
  }
  expect(flightPaths(tokyo, [25, 121])).toHaveLength(1);
});
