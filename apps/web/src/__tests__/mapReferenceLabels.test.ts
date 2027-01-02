import { expect, it } from 'vitest';
import { CRS, latLng } from 'leaflet';
import { layoutMapPins, type MapPlace } from '@travel-budget/companion';
import { referenceLabels, centerRegion } from '@/components/map/referenceLabels';
import {
  ATLAS_MAX_ZOOM,
  controlBoxes,
  distinctPinLabels,
  overlap,
} from '@/components/map/atlasBoxes';
import { regions, regionAt } from '@/lib/places/regions';
import coverage from '../../data/admin1-coverage.json';
import { resolveLocation } from '@/lib/places/resolve';
import { placeLabel, placeSearchKey } from '@/lib/places/labels';
import { regionLabel } from '@/lib/places/footprints';

const names = new Intl.DisplayNames('zh-TW', { type: 'region', style: 'short' });
const points: MapPlace[] = [
  {
    key: 'a',
    lat: 22.32,
    lon: 114.17,
    name: '香港',
    countryCode: 'HK',
    planned: false,
    tripIds: ['1'],
  },
  {
    key: 'b',
    lat: 22.16,
    lon: 113.55,
    name: '澳門',
    countryCode: 'MO',
    planned: false,
    tripIds: ['2'],
  },
  {
    key: 'c',
    lat: 24.78,
    lon: 110.49,
    name: '桂林市',
    countryCode: 'CN',
    planned: false,
    tripIds: ['3'],
  },
];
function layout(
  width: number,
  height: number,
  zoom: number,
  lat = 23.4,
  lon = 111.5,
  places = points
) {
  const center = CRS.EPSG3857.latLngToPoint(latLng(lat, lon), zoom);
  function project(p: { lat: number; lon: number }) {
    const pt = CRS.EPSG3857.latLngToPoint(latLng(p.lat, p.lon), zoom);
    return { x: pt.x - center.x + width / 2, y: pt.y - center.y + height / 2 };
  }
  const reserved = controlBoxes(width, height);
  const pins = distinctPinLabels(
    layoutMapPins(places, project, width, height, undefined, reserved)
  );
  const localities = [
    resolveLocation({ name: '白馬村', lat: 36.69, lon: 137.86, country_code: 'JP' })!.place!,
  ];
  const labels = referenceLabels({
    zoom,
    width,
    height,
    locale: 'zh',
    names,
    pins,
    project,
    localities,
  });
  return { pins, labels, reserved };
}
it.each([
  [364, 300],
  [1050, 700],
])(
  'retains nearby city labels around Chengdu at the local zoom limit on %i × %i',
  (width, height) => {
    const city = { ...points[2], lat: 30.6719, lon: 104.0681, name: '成都市' };
    const { labels } = layout(width, height, ATLAS_MAX_ZOOM, city.lat, city.lon, [city]);
    const names = labels.map((label) => label.name);
    expect(names).toContain('德陽市');
    expect(names.length).toBeGreaterThan(1);
    expect(names).not.toContain('成都市');
  }
);
it.each([
  [22.32, 114.17, '香港'],
  [13.75, 100.5, '曼谷'],
])('retains geographic context at maximum zoom around %s, %s', (lat, lon, name) => {
  const city = { ...points[0], lat, lon, name, countryCode: name === '曼谷' ? 'TH' : 'HK' };
  const { labels } = layout(364, 300, ATLAS_MAX_ZOOM, lat, lon, [city]);
  expect(
    labels.filter(
      (l) =>
        l.name !== name && (l.level === 'city' || l.level === 'admin1' || l.level === 'country')
    ).length
  ).toBeGreaterThan(0);
});
it('keeps both Hong Kong targets but only one label when a review marker separates at high zoom', () => {
  const city = { ...points[0], key: 'past/ne:1159151629' };
  const review = { ...city, key: 'review/trip/pick', lat: 22.28 };
  for (const order of [
    [city, review],
    [review, city],
  ]) {
    const { pins, labels } = layout(960, 650, 11, 22.3, 114.17, order);
    expect(pins.map((p) => p.place.key)).toEqual(order.map((p) => p.key));
    expect(pins.map((p) => p.members.length)).toEqual([1, 1]);
    expect(pins[0].side).not.toBe('none');
    expect(pins[1].side).toBe('none');
    expect(labels.some((l) => l.name === '香港')).toBe(false);
  }
});
it('keeps independent verified homonyms and distant unconfirmed labels', () => {
  for (const other of [
    { key: 'past/other', lat: 22.28 },
    { key: 'review/trip/distant', lat: 22.17 },
    { key: 'review/trip/foreign', lat: 22.28, countryCode: 'MO' },
  ]) {
    const { pins } = layout(960, 650, 11, 22.25, 114.17, [points[0], { ...points[0], ...other }]);
    expect(pins.filter((pin) => pin.side !== 'none')).toHaveLength(2);
  }
});
it.each([
  [1050, 700, 6.75],
  [364, 304, 5.75],
  [330, 245, 5.5],
  [364, 303, 6, 23.48, 112.33],
  [334, 254, 6, 23.48, 112.33],
  [294, 204, 5.5, 23.48, 112.33],
  [349, 218, 5.75, 23.48, 112.33],
  [349, 270, 6, 23.45, 112.35],
  // Fitting a single Yangshuo, Hong Kong and Macao trip can crop the
  // provincial centroid even though eastern Guangxi fills a third of the map.
  [364, 302, 6.25, 23.49, 112.33],
  [742, 472, 7.5, 23.49, 112.33],
  [1002, 708, 8, 23.49, 112.33],
])('keeps the southern China labels apart on %i × %i', (w, h, z, lat?, lon?) => {
  const { pins, labels, reserved } = layout(w, h, z, lat, lon);
  const titles = [
    ...labels.map((l) => l.name),
    ...pins.filter((p) => p.side !== 'none').map((p) => p.place.name),
  ];
  for (const title of ['廣西壯族自治區', '廣東省', '香港', '澳門']) expect(titles).toContain(title);
  const boxes = [...reserved, ...pins.map((p) => ({ x: p.x, y: p.y, w: 38, h: 38 }))];
  for (const l of labels) {
    expect(
      boxes.some((box) => overlap(l, box)),
      l.name
    ).toBe(false);
    boxes.push(l);
  }
});
it.each([
  ['past/admin:JP-20', '長野縣', 'JP', 36.69, 137.86, 36.4, 138, 9],
  ['plan/ne:1159151629', '香港', 'HK', 22.44, 114.02, 22.38, 114.1, 11],
] as const)(
  'reserves a visible %s label even far from its atlas anchor',
  (key, name, countryCode, lat, lon, centerLat, centerLon, zoom) => {
    const plain = layout(1024, 720, zoom, centerLat, centerLon, []);
    expect(plain.labels.some((l) => l.name === name)).toBe(true);
    const { pins, labels } = layout(1024, 720, zoom, centerLat, centerLon, [
      { ...points[0], key, name, countryCode, lat, lon },
    ]);
    expect(pins[0].side).not.toBe('none');
    expect(labels.filter((l) => l.name === name)).toHaveLength(0);
  }
);
it.each([4.5, 5.25, 6, 6.25])(
  'already labels Korean provinces when their borders appear at %s',
  (zoom) => {
    const { labels } = layout(390, 300, zoom, 36.4, 127.7);
    const provinces = labels.filter((l) => l.id.startsWith('KR-'));
    expect(provinces.length).toBeGreaterThan(0);
    for (const l of provinces) expect(l).toMatchObject({ level: 'admin1', dx: 0, dy: 0 });
  }
);
it('progresses through country, region, city, and named locality zooms', () => {
  const world = layout(1080, 720, 2.75).labels;
  expect(world.length).toBeGreaterThan(0);
  expect(world.every((l) => l.level === 'country')).toBe(true);
  const regional = layout(1060, 700, 6.5).labels;
  expect(regional.some((l) => l.level === 'city')).toBe(true);
  expect(regional.some((l) => l.level === 'admin1')).toBe(true);
  expect(regional.some((l) => l.level === 'locality')).toBe(false);
  const town = layout(950, 520, 9, 36.65, 137.87).labels;
  expect(town.find((l) => l.id === 'jp:20485')?.name).toBe('白馬村');
});
it('does not swap north and south labels to clear mobile controls', () => {
  for (const zoom of [3, 3.25, 3.5, 3.75, 4, 4.25]) {
    const { labels } = layout(364, 302, zoom, 25.76, 120.19);
    const north = labels.find((p) => p.id === 'KP');
    const south = labels.find((p) => p.id === 'KR');
    if (north && south) expect(north.y).toBeLessThan(south.y);
  }
});
it('uses only the area containing the center for the breadcrumb', () => {
  expect(centerRegion(23.13, 113.27, names, 'zh')).toBe('中國 · 廣東省');
  expect(centerRegion(22.32, 114.17, names, 'zh')).toBe('香港');
  expect(centerRegion(22.19, 113.54, names, 'zh')).toBe('澳門');
  const alternate = { of: () => '中國大陸', resolvedOptions: () => names.resolvedOptions() };
  expect(centerRegion(23.13, 113.27, alternate, 'zh')).toBe('中國 · 廣東省');
  expect(centerRegion(0, 0, names, 'zh')).toBe('');
});

it('keeps the region list, caption and atlas in Traditional Chinese even with a simplified ICU name', () => {
  const alternate = { of: () => '中国大陆', resolvedOptions: () => names.resolvedOptions() };
  expect(regionLabel('CN', alternate)).toBe('中國');
  expect(centerRegion(34.26, 108.94, alternate, 'zh')).toBe('中國 · 陝西省');
  const { labels } = layout(960, 640, 6, 34.26, 108.94, []);
  expect(labels.map((p) => p.name)).toContain('陝西省');
  for (const locale of ['zh-CN', 'ja']) {
    const localized = new Intl.DisplayNames(locale, { type: 'region', style: 'short' });
    expect(regionLabel('CN', localized)).toBe('中国');
  }
});

it('recognizes both scripts of provincial names in saved picks and keeps proper names intact', () => {
  for (const region of regions.filter((r) => r.code.startsWith('CN-'))) {
    const { zh, 'zh-CN': simplified } = region.names;
    const old = { name: simplified, names: { zh: simplified } };
    expect(placeLabel(old, 'zh'), region.code).toBe(zh);
    expect(placeLabel(old, 'zh-CN')).toBe(simplified);
    expect(placeSearchKey(zh)).toBe(placeSearchKey(simplified));
    expect(old.names.zh).toBe(simplified);
  }
  expect(placeLabel({ name: '富锦市、临江市、韩城市、海伦市、安陆市' }, 'zh')).toBe(
    '富錦市、臨江市、韓城市、海倫市、安陸市'
  );
  expect(placeLabel({ name: '斗六市、朴子市、后里區、台北車站' }, 'zh')).toBe(
    '斗六市、朴子市、后里區、台北車站'
  );
});

it('matches the advertised coverage and keeps each label anchor within its own boundary', () => {
  expect(new Set(regions.filter((r) => r.code.length > 2).map((r) => r.code.slice(0, 2)))).toEqual(
    new Set(coverage)
  );
  for (const region of regions) {
    for (const [lat, lon] of [[region.lat, region.lon], ...(region.alternateAnchors ?? [])]) {
      expect(regionAt(lat, lon)?.code, region.code).toBe(region.code);
    }
  }
});
it.each([
  [37.57, 126.98, 'KR-11', '首爾'],
  [3.14, 101.69, 'MY-14', '吉隆坡'],
  [48.8, 11.5, 'DE-BY', '巴伐利亞'],
  [30.04, 31.24, 'EG-C', '開羅省'],
] as const)('displays the supported regional labels near %s, %s', (lat, lon, code, title) => {
  const { labels } = layout(1000, 760, 8, lat, lon);
  expect(labels.find((l) => l.id === code)?.name).toBe(title);
});
it('shows Taitung County on a focused city at the atlas limit', () => {
  const city = {
    ...points[0],
    key: 'past/taitung',
    lat: 22.755,
    lon: 121.15,
    name: '臺東市',
    countryCode: 'TW',
  };
  const { labels } = layout(364, 300, ATLAS_MAX_ZOOM, city.lat, city.lon, [city]);
  expect(labels.find((l) => l.id === 'TW-TTT')?.name).toBe('臺東縣');
});
it('anchors Taitung County inland even when a marker occupies its first choice', () => {
  const main = regions.find((r) => r.code === 'TW-TTT')!;
  const width = 660,
    height = 540,
    zoom = 8.5;
  const center = CRS.EPSG3857.latLngToPoint(latLng(main.lat, main.lon), zoom);
  const project = (p: { lat: number; lon: number }) => {
    const pt = CRS.EPSG3857.latLngToPoint(latLng(p.lat, p.lon), zoom);
    return { x: pt.x - center.x + width / 2, y: pt.y - center.y + height / 2 };
  };
  for (const crowded of [false, true]) {
    const pins = layoutMapPins(
      crowded ? [{ ...points[0], name: '已去過', lat: main.lat, lon: main.lon }] : [],
      project,
      width,
      height
    );
    const labels = referenceLabels({ width, height, zoom, names, locale: 'zh', pins, project });
    const label = labels.find((l) => l.id === 'TW-TTT')!;
    expect(label).toMatchObject({ name: '臺東縣', dx: 0, dy: 0 });
    expect(label.lat).toBeGreaterThan(22.4);
    expect(label.lon).toBeLessThan(121.3);
    expect(regionAt(label.lat, label.lon)?.code).toBe('TW-TTT');
    if (crowded) expect(label.lat).not.toBe(main.lat);
  }
});
