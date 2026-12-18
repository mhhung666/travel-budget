import test from 'node:test';
import assert from 'node:assert/strict';
import { fitMap, moveMap, projectPoint, atlasPath } from '../src/viewport.ts';
import { regionPoints, postcardSvg } from '../src/postcard.ts';
import { land } from '../src/land.ts';

test('nearby pins across the Pacific stay on screen. Zoom keeps the focal point stable', () => {
  const points = [
    { lat: 18, lon: -179 },
    { lat: 19, lon: 179 },
  ];
  const frame = fitMap(points, 400, 310);
  assert.ok(Math.abs(frame.x) > 179);
  for (const p of points) {
    const pin = projectPoint(p, frame);
    assert.ok(pin.x >= 30 && pin.y >= 30 && pin.x <= 370 && pin.y <= 280);
    const zoomed = moveMap(frame, 0, 0, 2, pin);
    const result = projectPoint(p, zoomed);
    assert.ok(Math.abs(result.x - pin.x) < 1e-6 && Math.abs(result.y - pin.y) < 1e-6);
    const moved = projectPoint(p, moveMap(frame, 20, -10));
    assert.ok(Math.abs(moved.x - pin.x - 20) < 1e-6 && Math.abs(moved.y - pin.y + 10) < 1e-6);
  }
});
test('a viewport inside land remains filled and projection never emits non-finite vertices', () => {
  const frame = fitMap([{ lat: 0, lon: 0 }], 400, 300);
  const box = [
    [
      [
        [-20, -20],
        [20, -20],
        [20, 20],
        [-20, 20],
        [-20, -20],
      ],
    ],
  ];
  const result = atlasPath(box, frame);
  assert.ok(result.includes('400 300') && result.includes('0 0'));
  const globe = atlasPath(land, fitMap([], 350, 320));
  assert.ok(globe.length > 100);
  assert.doesNotMatch(globe, /NaN|Infinity|undefined/);
});
test('postcard input rounds and deduplicates coordinates without retaining names or metadata', () => {
  const points = [
    { lat: 35.6812, lon: 139.702, name: 'private place', tripIds: ['secret'] },
    { lat: 35.684, lon: 139.699 },
    { lat: -92, lon: 0 },
  ];
  assert.deepEqual(regionPoints(points), [{ lat: 35.5, lon: 139.5 }]);
  const svg = postcardSvg(
    { year: 2026, trips: 2, points },
    { title: 'A & <B>', trips: '2 trips', regions: '1 area' }
  );
  assert.match(svg, /A &amp; &lt;B&gt;/);
  assert.match(svg, />2026<\/text>/);
  assert.doesNotMatch(svg, /35\.6812|private place|secret|href=|<image|NaN|Infinity/);
});
