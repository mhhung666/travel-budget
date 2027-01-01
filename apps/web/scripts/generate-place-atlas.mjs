// Manual, reproducible build. node scripts/generate-place-atlas.mjs [source-directory]
// Natural Earth 5.1.2 (public domain) and 內政部國土測繪中心 114-03-18
// 直轄市、縣市界線 https://data.gov.tw/dataset/7442 (https://data.gov.tw/license).
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { closeToCity } from '../src/lib/places/cityAreas.ts';

const base = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/';
const tgos =
  'https://www.tgos.tw/tgos/VirtualDir/Product/85bc9c19-a076-4d83-8955-eeecf2ebdae8/COUNTY_MOI_1140318_.zip';
async function source(file, hash, url = base + file) {
  const data = process.argv[2]
    ? await readFile(join(process.argv[2], file))
    : Buffer.from(await (await fetch(url)).arrayBuffer());
  if (createHash('sha256').update(data).digest('hex') !== hash) throw Error('Unexpected ' + file);
  return data;
}

const countries = JSON.parse(
  await source(
    'ne_50m_admin_0_countries.geojson',
    '3e458fc036ad0a66411f2c1e6cac49c5d7bfb81cb1123bc513b22511a2b7fdeb'
  )
).features;
const admins = JSON.parse(
  await source(
    'ne_10m_admin_1_states_provinces.geojson',
    '22d0e3ad85eb3e27f17cabf8ba2d50e554fbc27a87796ff891d958185da62fb5'
  )
).features;
const cities = JSON.parse(
  await source(
    'ne_10m_populated_places.geojson',
    '9b8e3de09048ef00dfc70357dbb9fa324493f214b5e0ae4daf1aa79a8d10116b'
  )
).features;
const tw = await source(
  'tw.zip',
  'f4589a7c65bbb905e40b1eaee332df71f4000a366f2a6f2221a64f64ef314d61',
  tgos
);
// One pinned, verified GML entry. Read stdout only, never extract an archive into the repo.
const gml = execFileSync('tar', ['-xOf', '-', 'COUNTY_MOI_1140318.gml'], {
  input: tw,
  maxBuffer: 64 * 1024 * 1024,
  encoding: 'utf8',
});

const rounded = (n) => Math.round(n * 10000) / 10000;
// Some Natural Earth NAME_ZHT entries still contain simplified characters.
const variants = new Map(
  [...'台镇县乌庄来兴红统龙骚莱阳尔结图东农兰辉门区腾冈绥长岭亚开罗贝苏韦'].map((v, i) => [
    v,
    [...'臺鎮縣烏莊來興紅統龍騷萊陽爾結圖東農蘭輝門區騰岡綏長嶺亞開羅貝蘇韋'][i],
  ])
);
const traditional = (name) => name && [...name].map((ch) => variants.get(ch) ?? ch).join('');
// Douglas–Peucker in degrees. Keep small islands, holes, and more detail near HK/MO.
function simplify(points, tolerance) {
  const result = [];
  function split(start, end) {
    const [x, y] = points[start],
      dx = points[end][0] - x,
      dy = points[end][1] - y;
    const length = dx * dx + dy * dy;
    let furthest = -1,
      bound = tolerance * tolerance;
    for (let i = start + 1; i < end; i++) {
      const a = points[i][0] - x,
        b = points[i][1] - y;
      const t = length ? Math.max(0, Math.min(1, (a * dx + b * dy) / length)) : 0;
      const distance = (a - t * dx) ** 2 + (b - t * dy) ** 2;
      if (distance > bound) {
        furthest = i;
        bound = distance;
      }
    }
    if (furthest === -1) result.push(points[start]);
    else {
      split(start, furthest);
      split(furthest, end);
    }
  }
  split(0, points.length - 1);
  return result;
}
function encode(parts, tolerance) {
  return parts.flatMap((poly) => {
    const rings = poly.map((ring) => {
      const points = simplify(ring, tolerance);
      let x = 0,
        y = 0;
      return points.flatMap(([lon, lat]) => {
        const nx = Math.round(lon * 10000),
          ny = Math.round(lat * 10000);
        const pair = [nx - x, ny - y];
        x = nx;
        y = ny;
        return pair;
      });
    });
    return rings[0].length >= 6 ? [rings.filter((r) => r.length >= 6)] : [];
  });
}
// ISO country code and expected distinct first-level shapes in this release.
// Do not silently include countries whose available polygons describe a
// different administrative level, or reuse IDs for several subdivisions.
const coverage = {
  CN: 31,
  JP: 47,
  TH: 77,
  TW: 22,
  KR: 17,
  MY: 16,
  DE: 16,
  EG: 27,
};
const regions = [];
for (const { geometry, properties: p } of admins) {
  if (
    !['CHN', 'JPN', 'THA', 'HKG', 'MAC', 'KOR', 'MYS', 'DEU', 'EGY'].includes(p.adm0_a3) ||
    p.iso_3166_2 === 'CN-X01~'
  )
    continue;
  const code = p.iso_3166_2;
  const names = {
    zh: code === 'JP-13' ? '東京都' : traditional(p.name_zht),
    'zh-CN': p.name_zh,
    en: p.name_en || p.name,
    jp: p.name_ja,
  };
  const parts = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
  // Special regions use one independent parent. The districts are not provinces.
  const sar = ['HKG', 'MAC'].includes(p.adm0_a3);
  const polygons = encode(parts, sar ? 0.001 : code.startsWith('CN-') ? 0.017 : 0.006);
  if (sar) {
    const region = regions.find((r) => r.code === code.slice(0, 2));
    if (region) {
      region.polygons.push(...polygons);
      continue;
    }
    const hk = p.adm0_a3 === 'HKG';
    regions.push({
      code: hk ? 'HK' : 'MO',
      lat: hk ? 22.32 : 22.19,
      lon: hk ? 114.17 : 113.54,
      names: hk
        ? { zh: '香港', 'zh-CN': '香港', en: 'Hong Kong', jp: '香港' }
        : { zh: '澳門', 'zh-CN': '澳门', en: 'Macao', jp: 'マカオ' },
      polygons,
    });
  } else {
    const region = { code, names, lat: rounded(p.latitude), lon: rounded(p.longitude), polygons };
    // The atlas anchor is west of the viewport for Yangshuo to Hong Kong
    // trips. Keep alternatives inside eastern Guangxi and away from the pins.
    if (code === 'CN-GX')
      region.alternateAnchors = [
        [23.6, 110.4],
        [24.1, 111],
        [22.8, 110.2],
      ];
    regions.push(region);
  }
}
for (const [feature] of gml.matchAll(/<gml:featureMember>[\s\S]*?<\/gml:featureMember>/g)) {
  const zh = feature.match(/<名稱>(.*?)<\/名稱>/)[1];
  const p = admins.find(
    ({ properties: a }) => a.adm0_a3 === 'TWN' && traditional(a.name_zht) === zh
  )?.properties;
  if (!p && zh !== '連江縣') throw Error(zh);
  const parts = [...feature.matchAll(/<gml:Polygon>[\s\S]*?<\/gml:Polygon>/g)].map(([polygon]) =>
    [...polygon.matchAll(/<gml:coordinates>(.*?)<\/gml:coordinates>/g)].map(([, ring]) =>
      ring
        .trim()
        .split(/\s+/)
        .map((pair) => pair.split(',').map(Number))
    )
  );
  const code = p?.iso_3166_2 ?? 'TW-LIE';
  // The upstream Taitung label lies on Orchid Island. Use verified inland
  // anchors on the main island, including alternatives for crowded views.
  const anchors =
    code === 'TW-TTT'
      ? [
          [22.9, 121.05],
          [23.12, 121.21],
          [22.55, 120.97],
        ]
      : code === 'TW-PEN'
        ? [[23.57, 119.58]]
        : null;
  regions.push({
    code,
    lat: anchors?.[0][0] ?? rounded(p?.latitude ?? 26.16),
    lon: anchors?.[0][1] ?? rounded(p?.longitude ?? 119.95),
    ...(anchors && { fixedAnchor: true, alternateAnchors: anchors.slice(1) }),
    names: {
      zh,
      en: p?.name_en ?? 'Lienchiang County',
      'zh-CN': p?.name_zh ?? '连江县',
      jp: p?.name_ja ?? '連江県',
    },
    polygons: encode(parts, 0.0015),
  });
}

const anchors = countries
  .map((f) => f.properties)
  .filter((p) => /^[A-Z]{2}$/.test(p.ISO_A2_EH))
  .map((p) => ({
    code: p.ISO_A2_EH,
    lat: rounded(p.LABEL_Y),
    lon: rounded(p.LABEL_X),
    zoom: p.MIN_LABEL,
    rank: p.LABELRANK,
  }))
  .sort((a, b) => a.rank - b.rank || a.zoom - b.zoom)
  .filter((item, i, all) => all.findIndex((c) => c.code === item.code) === i);
const cityData = cities
  .map((f) => f.properties)
  .filter((p) => /^[A-Z]{2}$/.test(p.ISO_A2))
  .map((p) => ({
    id: 'ne:' + p.NE_ID,
    code: p.ISO_A2,
    lat: rounded(p.LATITUDE),
    lon: rounded(p.LONGITUDE),
    names: {
      zh: p.NAME_ZHT === '北榄府' ? '沙沒巴干市' : traditional(p.NAME_ZHT) || p.NAME_EN || p.NAME,
      'zh-CN': p.NAME_ZH || p.NAME_EN || p.NAME,
      en: p.NAME_EN || p.NAME,
      jp: p.NAME_JA || p.NAME_EN || p.NAME,
    },
    zoom: p.MIN_ZOOM,
    pop: p.POP_MAX,
  }))
  .sort((a, b) => a.zoom - b.zoom || b.pop - a.pop);
const hasRegions = (c) => Object.hasOwn(coverage, c.code) || ['HK', 'MO'].includes(c.code);
const labels = cityData.filter(hasRegions);
// The supplemental index is used only by the server and the migration.
// Natural Earth can have two cartographic anchors for the same named entity.
// Require a shared authority id, country, all four labels AND a compact area.
// Never use a translated name or an external id alone as a deduplication key.
const sources = new Map(cities.map(({ properties: p }) => ['ne:' + p.NE_ID, p]));
const identities = Map.groupBy(
  cityData.filter((c) => !hasRegions(c)),
  (c) => {
    const id = sources.get(c.id).WIKIDATAID;
    return /^Q[1-9]\d*$/.test(id) ? JSON.stringify([c.code, id, c.names]) : c.id;
  }
);
const supplemental = [...identities.values()].flatMap((rows) => {
  if (rows.length === 1 || !rows.every((c) => rows.every(closeToCity(c)))) return rows;
  // Prefer the source point whose own name matches its display name.
  return [rows.find((c) => sources.get(c.id).NAME === c.names.en) ?? rows[0]];
});
// For overlapping homonyms (such as the two Kansas Cities), keep the
// verified parent labels to distinguish the choices without shipping shapes.
const keyFor = (c) => c.code + '/' + c.names.en;
const homonyms = Map.groupBy(supplemental, keyFor);
function parentLabels(c) {
  if (!homonyms.get(keyFor(c)).some((peer) => peer !== c && closeToCity(c)(peer))) return [];
  const name = sources.get(c.id).ADM1NAME;
  const matches = admins.filter(
    ({ properties: p }) => p.iso_3166_2?.startsWith(c.code + '-') && p.name_en === name
  );
  if (matches.length !== 1) return [];
  const p = matches[0].properties;
  return [
    p.iso_3166_2,
    name,
    traditional(p.name_zht) || name,
    p.name_zh || name,
    p.name_ja || name,
  ];
}
// Compact tuples omit repeated translations and display-only zoom/population.
const lookup = supplemental.map((c) => {
  const { id, code, lat, lon, names: n } = c;
  return [
    id,
    code,
    lat,
    lon,
    n.en,
    n.zh === n.en ? '' : n.zh,
    n['zh-CN'] === n.zh ? '' : n['zh-CN'],
    n.jp === n.en ? '' : n.jp,
    ...parentLabels(c),
  ];
});
if (
  regions.length !== Object.values(coverage).reduce((a, b) => a + b, 2) ||
  new Set(regions.map((r) => r.code)).size !== regions.length ||
  Object.entries(coverage).some(
    ([cc, count]) => regions.filter((r) => r.code.startsWith(cc + '-')).length !== count
  ) ||
  regions.some((r) => !r.polygons.length || !r.names.zh || !r.lat || !r.lon) ||
  new Set(cityData.map((c) => c.id)).size !== cityData.length ||
  lookup.some(
    ([id, code, lat, lon, name]) =>
      !id || !code || !Number.isFinite(lat) || !Number.isFinite(lon) || !name
  )
)
  throw Error('Incomplete atlas');
await mkdir(new URL('../data/', import.meta.url), { recursive: true });
for (const [file, items] of [
  ['countries', anchors],
  ['admin1', regions],
  ['admin1-coverage', Object.keys(coverage)],
  ['cities', labels],
  ['city-lookup', lookup],
]) {
  const text = JSON.stringify(items) + '\n';
  await writeFile(new URL('../data/' + file + '.json', import.meta.url), text);
  console.info(file, items.length, Buffer.byteLength(text));
}
