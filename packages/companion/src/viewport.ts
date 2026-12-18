import type { AtlasPolygon } from './atlas.ts';
import { validCoordinate, type MapCoordinate, type ScreenPoint } from './footprints.ts';

export interface MapFrame {
  width: number;
  height: number;
  /** Centre in Web Mercator degrees, y grows south. */
  x: number;
  y: number;
  scale: number;
}

const rad = Math.PI / 180;
const wrap = (x: number) => ((((x + 180) % 360) + 360) % 360) - 180;
const mercator = (lat: number) =>
  -Math.asinh(Math.tan(Math.max(-85.051129, Math.min(85.051129, lat)) * rad)) / rad;

/** Cut at the widest empty longitude interval, so Pacific destinations stay together. */
export function fitMap(
  points: readonly MapCoordinate[],
  width: number,
  height: number,
  padding = 30,
  maxScale = 50
): MapFrame {
  const coords = points.filter(validCoordinate);
  if (!coords.length)
    return { width, height, x: 0, y: -20, scale: Math.min(width / 365, height / 226) };
  const longitudes = coords.map((p) => p.lon).sort((a, b) => a - b);
  let start = longitudes[0],
    gap = start + 360 - longitudes[longitudes.length - 1];
  for (let i = 1; i < longitudes.length; i++) {
    const delta = longitudes[i] - longitudes[i - 1];
    if (delta > gap) {
      gap = delta;
      start = longitudes[i];
    }
  }
  const span = 360 - gap;
  const ys = coords.map((p) => mercator(p.lat));
  const top = Math.min(...ys),
    bottom = Math.max(...ys);
  const scale = Math.min(
    maxScale,
    Math.max(1, width - 2 * padding) / Math.max(0.01, span),
    Math.max(1, height - 2 * padding) / Math.max(0.01, bottom - top)
  );
  return { width, height, x: wrap(start + span / 2), y: (top + bottom) / 2, scale };
}

export function projectPoint(p: MapCoordinate, frame: MapFrame): ScreenPoint {
  return {
    x: frame.width / 2 + wrap(p.lon - frame.x) * frame.scale,
    y: frame.height / 2 + (mercator(p.lat) - frame.y) * frame.scale,
  };
}

export function moveMap(
  frame: MapFrame,
  dx: number,
  dy: number,
  factor = 1,
  focus: ScreenPoint = { x: frame.width / 2, y: frame.height / 2 }
): MapFrame {
  const min = Math.min(frame.width / 365, frame.height / 226);
  const scale = Math.min(380, Math.max(min, frame.scale * factor));
  const correction = 1 / frame.scale - 1 / scale;
  return {
    ...frame,
    scale,
    x: wrap(frame.x - dx / scale + (focus.x - frame.width / 2) * correction),
    y: Math.max(
      -178,
      Math.min(178, frame.y - dy / scale + (focus.y - frame.height / 2) * correction)
    ),
  };
}

type Ring = { x0: number; x1: number; y0: number; y1: number; points: number[][] };
const projected = new WeakMap<AtlasPolygon[], Ring[]>();

function projectedRings(polygons: AtlasPolygon[]) {
  let rings = projected.get(polygons);
  if (rings) return rings;
  rings = [];
  for (const polygon of polygons)
    for (const ring of polygon) {
      let x0 = 180,
        x1 = -180,
        y0 = 180,
        y1 = -180;
      const points = ring.map(([x, lat]) => {
        const y = mercator(lat);
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x);
        y0 = Math.min(y0, y);
        y1 = Math.max(y1, y);
        return [x, y];
      });
      rings.push({ x0, x1, y0, y1, points });
    }
  projected.set(polygons, rings);
  return rings;
}

// Clip the polygon, not individual vertices. A map entirely inside land must stay filled.
function clip(points: number[][], axis: 0 | 1, edge: number, dir: number) {
  const output: number[][] = [];
  let a = points[points.length - 1];
  for (const b of points) {
    const fromIn = (a[axis] - edge) * dir >= 0,
      toIn = (b[axis] - edge) * dir >= 0;
    if (fromIn !== toIn) {
      const f = (edge - a[axis]) / (b[axis] - a[axis]);
      output.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]);
    }
    if (toIn) output.push(b);
    a = b;
  }
  return output;
}

/** SVG path for an offline canvas. Reuse the projected geography and omit subpixel detail. */
export function atlasPath(polygons: AtlasPolygon[], frame: MapFrame) {
  const { width, height, x, y, scale } = frame;
  const half = Math.min(180, width / (2 * scale));
  const top = y - height / (2 * scale),
    bottom = y + height / (2 * scale);
  let result = '';
  for (const ring of projectedRings(polygons)) {
    if (
      ring.y0 > bottom ||
      ring.y1 < top ||
      (ring.y1 - ring.y0) * scale < 0.6 ||
      (ring.x1 - ring.x0) * scale < 0.6
    )
      continue;
    for (const offset of [-360, 0, 360]) {
      const left = x - half - offset,
        right = x + half - offset;
      if (ring.x1 < left || ring.x0 > right) continue;
      let points = ring.points;
      if (ring.x0 < left) points = clip(points, 0, left, 1);
      if (ring.x1 > right) points = clip(points, 0, right, -1);
      if (ring.y0 < top) points = clip(points, 1, top, 1);
      if (ring.y1 > bottom) points = clip(points, 1, bottom, -1);
      let lastX = -100,
        lastY = -100,
        n = 0,
        part = '';
      for (const [px, py] of points) {
        const sx = Math.round((width / 2 + (px + offset - x) * scale) * 10) / 10;
        const sy = Math.round((py - top) * scale * 10) / 10;
        if (Math.abs(sx - lastX) < 0.65 && Math.abs(sy - lastY) < 0.65) continue;
        part += (n ? 'L' : 'M') + sx + ' ' + sy;
        n++;
        lastX = sx;
        lastY = sy;
      }
      if (n >= 3) result += part + 'Z';
    }
  }
  return result;
}
