// Geometry is downloaded only with the map and used on the server at write time.
// See scripts/generate-place-atlas.mjs for source/licence and resolution.
import atlas from '../../../data/admin1.json' with { type: 'json' };
import type { LocalizedNames } from '../../types/common/location.ts';

export type Region = {
  code: string;
  names: LocalizedNames;
  lat: number;
  lon: number;
  fixedAnchor?: boolean;
  alternateAnchors?: number[][];
  polygons: number[][][];
};
export const regions: Region[] = atlas;
export const regionIndex = new Map(regions.map((r) => [r.code, r]));
type Bounds = { west: number; east: number; south: number; north: number };
export function decodeRing(deltas: number[]) {
  let x = 0,
    y = 0;
  const ring: [number, number][] = [];
  for (let i = 0; i < deltas.length; i += 2) {
    x += deltas[i];
    y += deltas[i + 1];
    ring.push([y / 10000, x / 10000]);
  }
  return ring;
}

const bounds = new Map<string, Bounds>();
export function regionBounds(region: Region) {
  const saved = bounds.get(region.code);
  if (saved) return saved;
  const box = { west: 180, east: -180, south: 90, north: -90 };
  for (const [outer] of region.polygons) {
    for (const [lat, lon] of decodeRing(outer)) {
      box.west = Math.min(box.west, lon);
      box.east = Math.max(box.east, lon);
      box.south = Math.min(box.south, lat);
      box.north = Math.max(box.north, lat);
    }
  }
  bounds.set(region.code, box);
  return box;
}
function inside(ring: number[], lat: number, lon: number) {
  // Ray crossing. Close the omitted last edge of the delta-encoded ring.
  let hit = false;
  let x0 = 0,
    y0 = 0;
  const x = lon * 10000,
    y = lat * 10000;
  for (let i = 0; i <= ring.length; i += 2) {
    const x1 = i === ring.length ? ring[0] : x0 + ring[i];
    const y1 = i === ring.length ? ring[1] : y0 + ring[i + 1];
    if (i && y0 > y !== y1 > y && x < ((x1 - x0) * (y - y0)) / (y1 - y0) + x0) hit = !hit;
    x0 = x1;
    y0 = y1;
  }
  return hit;
}
export function regionAt(lat: number, lon: number) {
  return regions.find((r) => {
    const { west, east, south, north } = regionBounds(r);
    if (lon < west || lon > east || lat < south || lat > north) return false;
    return r.polygons.some(
      (polygon) =>
        inside(polygon[0], lat, lon) && !polygon.slice(1).some((hole) => inside(hole, lat, lon))
    );
  });
}
