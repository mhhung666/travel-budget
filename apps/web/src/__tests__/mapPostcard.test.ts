import { it, expect } from 'vitest';
import { atlasPosterSvg, regionPreview } from '@/components/map/regionPreview';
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

it('exports only coarse dots and aggregate captions for all years, without duplicate trips', () => {
  const preview = regionPreview(
    {
      ...example,
      destinations: [
        {
          id: 'secret',
          years: [2024, 2025],
          point: { name: 'private hotel', lat: 35.51234, lon: 139.51456 },
        },
      ],
    },
    null
  );
  expect(preview.trips).toBe(2);
  expect(preview.points).toEqual([
    { lat: 35.5, lon: 139.5 },
    { lat: 25, lon: 121.5 },
  ]);
  const svg = atlasPosterSvg(preview.points, {
    title: 'Travel & <map>',
    period: 'All years',
    trips: '2 trips',
    regions: '2 areas',
  });
  expect(svg).toContain('Travel &amp; &lt;map&gt;');
  expect(svg).toContain('All years');
  expect(svg).not.toMatch(/secret|private|35\.51234|139\.51456|<image|<script|href=/);
  expect(svg).toContain('width="1200" height="1400"');
});
