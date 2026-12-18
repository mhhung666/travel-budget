import { it, expect } from 'vitest';
import { regionPreview } from '@/components/map/regionPreview';
import type { PublicFootprints } from '@/lib/publicFootprints';
const example: PublicFootprints = {
  regional: true,
  years: [2025, 2024],
  tripCounts: { total: 2, byYear: { 2024: 1, 2025: 2 } },
  destinations: [{ id: 'r0', years: [2024, 2025], point: { lat: 35.5, lon: 139.5, name: '' } }],
  heat: [{ year: 2025, lat: 25, lon: 121.5, weight: 2 }],
  totals: [{ year: null, lat: 25, lon: 121.5, weight: 2 }],
};
it('limits an annual image to the selected period including trips with days only', () => {
  expect(regionPreview(example, 2024)).toEqual({ trips: 1, points: [{ lat: 35.5, lon: 139.5 }] });
  expect(regionPreview(example, 2025)).toEqual(regionPreview(example, null));
  expect(regionPreview(example, 2026)).toEqual({ trips: 0, points: [] });
  expect(() => regionPreview({ ...example, regional: false }, null)).toThrow();
});
