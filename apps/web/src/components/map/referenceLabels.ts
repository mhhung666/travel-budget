import cities from '../../../data/cities.json';
import countries from '../../../data/countries.json';
import { regions, regionAt } from '@/lib/places/regions';
import { placeLabel } from '@/lib/places/labels';
import { label, regionLabel } from '@/lib/places/footprints';
import type { PlacePin } from '@travel-budget/companion';
import type { CanonicalPlace } from '@/types/common/location';

import { ATLAS_MAX_ZOOM, type AtlasBox, controlBoxes, nearbyLabel, overlap } from './atlasBoxes';
type Level = 'country' | 'admin1' | 'city' | 'locality';
interface LabelPoint {
  lat: number;
  lon: number;
  level: Level;
  name: string;
  id: string;
  fixed?: boolean;
}
export interface AtlasLabel extends LabelPoint, AtlasBox {
  dx: number;
  dy: number;
}

function atlasName(names: Record<string, string>, locale: string) {
  return placeLabel({ names, name: names.zh }, locale);
}

// Give fixed inland anchors first choice before a movable neighbour takes their space.
const administrative = regions
  .filter((r) => r.code.length > 2)
  .sort((a, b) => Number(!!b.fixedAnchor) - Number(!!a.fixedAnchor));

function* candidates(
  zoom: number,
  locale: string,
  names: Intl.DisplayNames,
  localities: CanonicalPlace[]
): Generator<LabelPoint> {
  // Keep the two SARs legible even when the user's nearby pins form one cluster.
  for (const r of regions) {
    if (r.code.length === 2 && zoom >= 4.75)
      yield { ...r, level: 'country', id: r.code, name: regionLabel(r.code, names) };
  }
  for (const r of administrative) {
    // South Korea is often viewed as a whole at the first boundary zooms.
    // Only use the inland anchors until there is room to move labels.
    const peninsula = r.code.startsWith('KR-') && zoom < 6.5;
    const threshold = peninsula
      ? 4.5
      : r.code.startsWith('CN')
        ? 4.75
        : r.code.startsWith('TW')
          ? ATLAS_MAX_ZOOM
          : 6.5;
    if (zoom < threshold) continue;
    for (const [lat, lon] of [[r.lat, r.lon], ...(r.alternateAnchors ?? [])])
      yield {
        id: r.code,
        level: 'admin1',
        lat,
        lon,
        fixed: r.fixedAnchor || peninsula,
        name: atlasName(r.names, locale),
      };
  }
  if (zoom < 7) {
    for (const c of countries) {
      if (zoom < c.zoom || c.code === 'HK' || c.code === 'MO') continue;
      yield { ...c, id: c.code, name: regionLabel(c.code, names), level: 'country' };
    }
  }
  if (zoom >= 5.25) {
    for (const c of cities) {
      if (c.code === 'HK' || c.code === 'MO' || zoom < Math.min(c.zoom + 1.3, ATLAS_MAX_ZOOM))
        continue;
      const small = /(區|鎮|町|村|縣|街道)$/.test(c.names.zh);
      if (small && zoom < ATLAS_MAX_ZOOM) continue;
      yield {
        ...c,
        name: atlasName(c.names, locale),
        level: small ? 'locality' : 'city',
      };
    }
  }
  if (zoom >= ATLAS_MAX_ZOOM)
    for (const p of localities) {
      yield { id: p.id, name: label(p, locale), level: 'locality', lat: p.lat, lon: p.lon };
    }
}

export function referenceLabels({
  zoom,
  width,
  height,
  locale,
  names,
  pins,
  project,
  localities = [],
  reserved,
  routeLabels,
}: {
  zoom: number;
  width: number;
  height: number;
  locale: string;
  names: Intl.DisplayNames;
  pins: PlacePin[];
  project: (point: { lat: number; lon: number }) => { x: number; y: number };
  localities?: CanonicalPlace[];
  reserved?: AtlasBox[];
  routeLabels?: Set<string>;
}) {
  const taken = reserved ? [...reserved] : controlBoxes(width, height);
  const anchors = zoom < 7 ? countries.map(project) : [];
  const labels: AtlasLabel[] = [];
  const labelled = new Set<string>();
  const drawn = new Map<string, AtlasBox[]>();
  function reserve(name: string, box: AtlasBox) {
    taken.push(box);
    const items = drawn.get(name) ?? [];
    items.push(box);
    drawn.set(name, items);
  }
  for (const pin of pins) {
    const size = pin.members.length > 1 ? 38 : 26;
    taken.push({ x: pin.x, y: pin.y, w: size, h: size });
    if (pin.side !== 'none') {
      // A provincial pin can be anchored at a visit far from its atlas
      // label. Suppress that same identity even outside the collision box.
      const { key, countryCode, name } = pin.place;
      labelled.add(key.replace(/^(past|plan)\/(?:admin:|country:)?/, ''));
      if (countryCode && name === regionLabel(countryCode, names)) labelled.add(countryCode);
      reserve(pin.place.name, {
        x: pin.x,
        y: pin.y + (pin.side === 'above' ? -31 : 31),
        w: pin.labelWidth,
        h: 26,
      });
    }
  }
  for (const p of candidates(zoom, locale, names, localities)) {
    const { x, y } = project(p);
    if (x < 0 || y < 0 || x > width || y > height) continue;
    if (
      routeLabels?.has(p.name) ||
      labelled.has(p.id) ||
      drawn.get(p.name)?.some((box) => nearbyLabel(box, { x, y }))
    )
      continue;
    const size = p.level === 'country' ? 15 : p.level === 'admin1' ? 14 : 12;
    const w = Math.min(
      184,
      Math.ceil(
        Array.from(p.name).reduce(
          (sum, ch) => sum + (ch.charCodeAt(0) > 255 ? size : size * 0.67),
          0
        )
      ) + 14
    );
    const h = size + 8;
    const shift = p.id === 'MO' ? -1 : 1;
    const pad = Math.round(w / 2) + 25;
    // Keep Hong Kong east and Macao west of a shared marker. At the
    // viewport edge, wide province names may need to clear the zoom stack too.
    const sar = p.id === 'HK' || p.id === 'MO';
    // At world scale even a short shift can put a country on the wrong
    // side of a neighbour. Omit a label when its own anchor has no room.
    const country = p.level === 'country' && !sar;
    // Coastal and island names with curated anchors must never be pushed
    // into the sea. Try the next inland anchor if a pin occupies this one.
    const offsets = p.fixed
      ? [[0, 0]]
      : country
        ? [
            [0, 0],
            [0, 8],
            [0, -8],
            [pad, 0],
            [-pad, 0],
          ]
        : sar || p.level === 'admin1'
          ? [
              [0, 0],
              ...(sar
                ? [
                    [shift * (pad + 9), 0],
                    [shift * (pad + 9), 20],
                    [shift * (pad + 9), -20],
                  ]
                : []),
              [0, -27],
              [0, 27],
              [shift * pad, 0],
              [-shift * pad, 0],
              [shift * pad, 28],
              [-shift * pad, 28],
              [0, 40],
              [0, 55],
              [0, -55],
              [shift * pad, 54],
              [-shift * pad, 54],
              [shift * pad, -34],
              [-shift * pad, -34],
            ]
          : [
              [0, 0],
              [0, 20],
              [0, -20],
            ];
    for (const [shiftX, dy] of offsets) {
      // A long region name may extend off-screen even while its geographic
      // anchor is visible. Keep the whole label within the viewport.
      const dx =
        p.level === 'admin1' && !shiftX && !p.fixed
          ? Math.min(width - w / 2 - 4, Math.max(w / 2 + 4, x)) - x
          : shiftX;
      const box = { x: x + dx, y: y + dy, w, h };
      if (
        box.x < w / 2 + 3 ||
        box.x + w / 2 > width - 3 ||
        box.y < h / 2 + 3 ||
        box.y + h / 2 > height - 3 ||
        taken.some((b) => overlap(b, box)) ||
        (country &&
          (dx || dy) &&
          anchors.some((a) => (box.x - a.x) ** 2 + (box.y - a.y) ** 2 < dx ** 2 + dy ** 2 - 1))
      )
        continue;
      labels.push({
        id: p.id,
        name: p.name,
        lat: p.lat,
        lon: p.lon,
        level: p.level,
        ...box,
        dx,
        dy,
      });
      reserve(p.name, box);
      labelled.add(p.id);
      break;
    }
  }
  return labels;
}

/** The center must be inside the region. Never label an offshore center with
 * the nearest city or infer the administrative area from selected records. */
export function centerRegion(lat: number, lon: number, names: Intl.DisplayNames, locale: string) {
  const region = regionAt(lat, lon);
  if (!region) return '';
  const country = regionLabel(region.code.slice(0, 2), names);
  return region.code.length === 2
    ? country
    : [country, atlasName(region.names, locale)].join(' · ');
}
