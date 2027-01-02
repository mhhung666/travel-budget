import { expect, it } from 'vitest';
import { arrowLayout, legPaths, nodeLabel, transferAirports } from '@/components/map/routeGeometry';
import {
  filterRoute,
  routePointName,
  routeTimingLabel,
  serviceName,
  transferOrigin,
} from '@/components/map/routeDisplay';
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
const t = (key: string, values?: { day: number }) =>
  key === 'routeDay' ? '第 ' + values?.day + ' 天' : '到達日待確認';
it('dates each movement from the actual trip start, including sparse days and leap days', () => {
  const train = { ...leg, day: 4, time: '10:00', endTime: '13:15' };
  expect(routeTimingLabel(train, '2024-02-26', t)).toBe(
    '第 4 天 · 2024-02-29 10:00 → 2024-02-29 13:15'
  );
  expect(routeTimingLabel({ ...train, endDayOffset: null }, '2024-02-26', t)).toBe(
    '第 4 天 · 2024-02-29 10:00 → 13:15'
  );
  expect(routeTimingLabel(train, undefined, t)).toBe('第 4 天 10:00 → 13:15');
  expect(routeTimingLabel(leg, '2024-02-26', t)).toBe('第 1 天 · 2024-02-26');
  expect(routeTimingLabel({ ...leg, endTime: '21:10', endDayOffset: null }, undefined, t)).toBe(
    '第 1 天 — → 21:10'
  );
});
it('shows both explicit calendar dates and only flags ambiguous reversed clocks', () => {
  const flight = { ...leg, time: '23:20', endTime: '02:00' };
  const label = (endDayOffset: number | null) =>
    routeTimingLabel({ ...flight, endDayOffset }, '2026-12-31', t);
  expect(label(1)).toBe('第 1 天 · 2026-12-31 23:20 → 第 2 天 · 2027-01-01 02:00');
  expect(label(2)).toContain('第 3 天 · 2027-01-02');
  expect(label(-1)).toBe('第 1 天 · 2026-12-31 23:20 → 2026-12-30 02:00');
  expect(label(0)).toBe('第 1 天 · 2026-12-31 23:20 → 2026-12-31 02:00');
  expect(label(null)).toBe('第 1 天 · 2026-12-31 23:20 → 到達日待確認 02:00');
});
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
it('reserves an on-screen transfer label without hiding the selectable direction of a short ride', () => {
  const hk = point('iata:HKG', 22.31, 113.92, 'HK');
  const flight = { ...leg, to: hk };
  const ride = {
    ...leg,
    id: '1-1',
    transferFrom: flight.id,
    mode: 'ground_transport' as const,
    from: point('West Kowloon', 22.3, 114.16, 'HK'),
    to: point('Shenzhen', 22.61, 114.02, 'CN'),
  };
  const draw = (leg: RouteLeg) => ({ leg, paths: legPaths(leg) });
  expect([...transferAirports([draw(flight), draw(ride)])]).toEqual([hk.id]);
  expect(transferAirports([draw(ride)]).size).toBe(0);
  const taken = [
    { x: 18, y: 90, w: 14, h: 14 },
    { x: 29, y: 91, w: 14, h: 14 },
  ];
  const label = nodeLabel(taken[0], ['香港 (HKG)', 'HKG'], taken, 320, 280);
  expect(label?.text).toBe('香港 (HKG)');
  const arrow = arrowLayout(
    [
      [
        [29, 91],
        [31, 89],
      ],
    ],
    ([x, y]) => ({ x, y }),
    taken,
    320,
    280
  )!;
  expect(overlap(taken[2], arrow)).toBe(false);
  expect(nodeLabel({ x: -1, y: 85 }, ['HKG'], taken, 320, 280)).toBeUndefined();
});

it('keeps a readable airport label beside the West Kowloon, Shenzhen, Zhuhai and Macau cluster', () => {
  const taken = [
    [138, 179],
    [147, 179],
    [142, 166],
    [122, 182],
    [124, 184],
  ].map(([x, y]) => ({ x, y, w: 14, h: 14 }));
  const slot = nodeLabel(taken[0], ['香港 (HKG)', 'HKG'], taken, 365, 303, true);
  expect(slot?.text).toBe('香港 (HKG)');
  const shenzhen = nodeLabel(taken[2], ['深圳北站'], taken, 365, 303, true);
  expect(shenzhen?.text).toBe('深圳北站');
  expect(overlap(taken[5], taken[6])).toBe(false);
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
it('never connects a train to a hidden or unrelated preceding flight', () => {
  const train = { ...leg, id: '1-1', transferFrom: leg.id, mode: 'ground_transport' as const };
  expect(transferOrigin([leg, train], 1)).toBe(leg.to);
  expect(transferOrigin([train], 0)).toBeUndefined();
  expect(transferOrigin([{ ...leg, id: 'other' }, train], 1)).toBeUndefined();
});

it('finds a grouped flight by any activity title and prints each title only once', () => {
  const grouped = {
    ...leg,
    title: '回程',
    service: 'BR128',
    sameFlightTitles: ['回程', '同班機票'],
  };
  expect(serviceName(grouped)).toBe('回程 · 同班機票 · BR128');
  const route = { legs: [grouped], hasTransport: true, stays: [], issues: [] };
  expect(filterRoute(route, { filter: 'all', search: '同班機票' }, 'Winter', null).legs).toEqual([
    grouped,
  ]);
});

it('filters real endpoints without linking across hidden activities or counting stays', () => {
  const mid = point('松本市', 36, 137.9, 'JP');
  const route = {
    startDate: '2026-12-31',
    legs: [
      leg,
      { ...leg, from: to, to: mid, id: '1-1', title: 'Bus', mode: 'ground_transport' as const },
    ],
    hasTransport: true,
    stays: [{ day: 1, point: mid }],
    issues: [],
  };
  const view = filterRoute(route, { filter: 'airports', search: '' }, 'Winter', null);
  expect(view.startDate).toBe(route.startDate);
  expect(view.legs).toEqual([leg]);
  expect(view.stays).toEqual([]);
  expect(filterRoute(route, { filter: 'all', search: '中部機場' }, 'Winter', null).legs).toEqual(
    route.legs
  );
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
