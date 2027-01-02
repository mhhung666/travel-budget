import { expect, it } from 'vitest';
import { arrowLayout, legPaths } from '@/components/map/routeGeometry';
import { filterRoute, routePointName } from '@/components/map/routeDisplay';
import type { RouteLeg, RoutePoint } from '@/lib/places/routeTypes';
import { overlap } from '@/components/map/atlasBoxes';

const point = (id: string, lat: number, lon: number, countryCode: string): RoutePoint => ({
  id,
  lat,
  lon,
  countryCode,
  name: id,
  names: {},
  type: id.startsWith('iata:') ? 'airport' : 'city',
});
const from = point('iata:TPE', 25, 121, 'TW'),
  to = point('iata:NGO', 35, 137, 'JP');
const leg: RouteLeg = {
  id: '1-0',
  day: 1,
  endDayOffset: 0,
  mode: 'flight',
  from,
  to,
  title: 'BR128',
};
it('curves opposite flights on different sides of the same endpoints and keeps rail straight', () => {
  const [out] = legPaths(leg),
    [back] = legPaths({ ...leg, from: to, to: from });
  expect(out[0]).toEqual([25, 121]);
  expect(out.at(-1)).toEqual([35, 137]);
  expect(back.at(-1)).toEqual([25, 121]);
  expect(out[16]).not.toEqual(back[16]);
  expect(legPaths({ ...leg, mode: 'ground_transport' })).toEqual([
    [
      [25, 121],
      [35, 137],
    ],
  ]);
  const halves = legPaths({ ...leg, to: { ...to, lon: -170 } });
  expect(halves).toHaveLength(2);
  for (const path of halves)
    expect(path.every((p, i) => i === 0 || Math.abs(p[1] - path[i - 1][1]) <= 180)).toBe(true);
});
it('retains a directed target even on crowded, opposing short journeys', () => {
  const taken = [{ x: 160, y: 160, w: 60, h: 30 }];
  const project = ([x, y]: [number, number]) => ({ x, y });
  const a = arrowLayout(
    [
      [
        [155, 160],
        [165, 160],
      ],
    ],
    project,
    taken,
    320,
    320
  )!;
  const b = arrowLayout(
    [
      [
        [165, 160],
        [155, 160],
      ],
    ],
    project,
    taken,
    320,
    320
  )!;
  expect(a.angle).toEqual(0);
  expect(b.angle).toEqual(180);
  expect(overlap(a, b)).toBe(false);
  expect(overlap(a, taken[0])).toBe(false);
  expect(a.origin.x).toBe(160);
});
it('keeps a direction arrow when only the last part of a leg is on screen', () => {
  const arrow = arrowLayout(
    [
      [
        [-3500, 160],
        [180, 160],
      ],
    ],
    ([x, y]) => ({ x, y }),
    [],
    320,
    320
  );
  expect(arrow?.x).toBeCloseTo(90);
  expect(arrow).toMatchObject({ y: 160, angle: 0 });
});
it('filters real endpoints without linking across hidden activities or counting stays', () => {
  const mid = point('松本市', 36, 137.9, 'JP');
  const route = {
    legs: [
      leg,
      { ...leg, from: to, to: mid, id: '1-1', title: 'Bus', mode: 'ground_transport' as const },
    ],
    hasTransport: true,
    stays: [{ day: 1, point: mid }],
    issues: [],
  };
  const view = filterRoute(route, { filter: 'airports', search: '' }, 'Winter', null);
  expect(view.legs).toEqual([leg]);
  expect(view.stays).toEqual([]);
  expect(
    filterRoute(route, { filter: 'all', region: 'JP', search: '' }, 'Winter', null).legs.map(
      (l) => l.title
    )
  ).toEqual(['Bus']);
  expect(filterRoute(route, { filter: 'all', search: 'br128' }, 'Winter', null).legs).toEqual([
    leg,
  ]);
  expect(routePointName({ ...to, name: '名古屋' }, 'zh')).toBe('名古屋 (NGO)');
});
