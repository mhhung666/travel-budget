import test from 'node:test';
import assert from 'node:assert/strict';
import { groupMapPlaces, layoutMapPins } from '../src/footprints.ts';
import { land } from '../src/land.ts';
import { regionPolygons } from '../src/regions.ts';

test('local contours include small regions and only finite coordinates', () => {
  assert.ok(land.length > 1000);
  for (const code of ['TW', 'SG', 'MO', 'HK', 'JP', 'FR', 'AU', 'MV', 'CN'])
    assert.ok(regionPolygons(code).length > 0, code);
  assert.deepEqual(regionPolygons('__proto__'), []);
  assert.ok(
    land.every((poly) =>
      poly.every(
        (ring) =>
          ring.length >= 4 &&
          ring.every(([lon, lat]) => Math.abs(lon) <= 180 && Math.abs(lat) <= 90)
      )
    )
  );
});
test('an upcoming visit does not merge with the same departed place', () => {
  const p = { lat: 35.682, lon: 139.752, name: '東京', tripIds: ['a'] };
  const places = groupMapPlaces([
    p,
    { ...p, lat: 35.681, tripIds: ['a', 'b'] },
    { ...p, planned: true, tripIds: ['c'] },
    { ...p, lat: 95 },
  ]);
  assert.deepEqual(
    places.map((p) => p.tripIds),
    [['a', 'b'], ['c']]
  );
});
test('nearby places separate when space permits and never inflate revisit counts', () => {
  const rows = groupMapPlaces([
    { lat: 35, lon: 139, name: '東京', tripIds: ['1'] },
    { lat: 36, lon: 140, name: '日光', tripIds: ['2'] },
  ]);
  const close = layoutMapPins(rows, (p) => ({ x: p.lon, y: p.lat + 64 }), 320, 300, rows[1].key);
  assert.equal(close.length, 1);
  assert.equal(close[0].members.length, 2);
  assert.equal(close[0].place.key, rows[1].key);
  assert.equal(close[0].place.tripIds.length, 1);
  const far = layoutMapPins(rows, (p) => ({ x: (p.lon - 138) * 105, y: 95 }), 320, 300);
  assert.equal(far.length, 2);
  assert.ok(far.every((p) => p.side !== 'none'));
});
