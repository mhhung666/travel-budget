import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { spreadFocusedPin } from '@/components/map/atlasBoxes';
import { layoutMapPins } from '@travel-budget/companion';

it('keeps the atlas independent of street tile providers, including offline', () => {
  for (const file of ['src/sw.ts', 'src/components/map/TripMapCanvas.tsx']) {
    expect(readFileSync(file, 'utf8').replaceAll('\\', '')).not.toMatch(
      /arcgisonline|tile\.openstreetmap|map-tiles|TileLayer/
    );
  }
});
it('reveals the nearby review point without changing coordinates or dropping a cluster member', () => {
  const places = Array.from({ length: 12 }, (_, i) => ({
    key: i ? 'review/' + i : 'hk',
    lat: 22.3 + i * 0.001,
    lon: 114.17,
    planned: false,
    name: '香港',
    tripIds: ['t'],
  }));
  const pins = layoutMapPins(places, () => ({ x: 180, y: 150 }), 360, 300, 'hk');
  const shown = spreadFocusedPin(pins, 'hk', 360, 300);
  expect(shown[0].members).toHaveLength(1);
  expect(shown[1].place).toBe(places[1]);
  expect(shown[1].side).toBe('none');
  expect(shown.flatMap((p) => p.members)).toEqual(places);
  expect(pins[0].members).toHaveLength(12);
});
