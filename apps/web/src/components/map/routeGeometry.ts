import { CRS, latLng, point } from 'leaflet';
import type { RouteLeg, RoutePoint } from '@/lib/places/routeTypes';
import { flightPaths } from './arc';
import { overlap, type AtlasBox } from './atlasBoxes';

type Coord = [number, number];
export const position = (p: RoutePoint): Coord => [p.lat, p.lon];

// A schematic bend in projected space makes outbound and return flights
// readable even over short distances where the great circles coincide.
export function legPaths(leg: RouteLeg): Coord[][] {
  const from = position(leg.from),
    to = position(leg.to);
  if (Math.abs(from[1] - to[1]) > 180) return flightPaths(from, to);
  if (leg.mode === 'ground_transport') return [[from, to]];
  const crs = CRS.EPSG3857;
  const a = crs.latLngToPoint(latLng(from), 0),
    b = crs.latLngToPoint(latLng(to), 0);
  const dx = b.x - a.x,
    dy = b.y - a.y;
  const path: Coord[] = [from];
  for (let i = 1; i < 32; i++) {
    const t = i / 32,
      bend = 0.62 * t * (1 - t);
    const p = crs.pointToLatLng(point(a.x + t * dx + dy * bend, a.y + t * dy - dx * bend), 0);
    path.push([p.lat, p.lng]);
  }
  return [[...path, to]];
}
export type DrawnLeg = { leg: RouteLeg; paths: Coord[][]; transfer?: Coord[] };
type XY = { x: number; y: number };

// Airports used for a connection have no overnight pin. Give their labels
// a slot before the arrows, which can move along their own paths.
export function transferAirports(segments: DrawnLeg[]) {
  const ports = new Set<string>();
  for (const [i, { leg }] of segments.entries()) {
    const previous = segments[i - 1]?.leg;
    if (!previous || (leg.transferFrom !== previous.id && previous.to.id !== leg.from.id)) continue;
    for (const p of [previous.to, leg.from]) if (p.type === 'airport') ports.add(p.id);
  }
  return ports;
}

export function nodeLabel(
  p: XY,
  texts: string[],
  taken: AtlasBox[],
  width: number,
  height: number,
  connection = false
) {
  if (p.x < 0 || p.y < 0 || p.x > width || p.y > height) return;
  for (const text of texts) {
    const w = Math.min(
      128,
      Array.from(text).reduce((n, c) => n + (c.charCodeAt(0) > 255 ? 12 : 7), 14)
    );
    const side = w / 2 + 13;
    for (const [dx, dy] of [
      [0, -21],
      [0, 21],
      [side, 0],
      [-side, 0],
      [w / 2, -21],
      [-w / 2, -21],
      [w / 2, 21],
      [-w / 2, 21],
      // Adjacent transfer stations can be only a few pixels apart at
      // whole-trip zoom. Place the name just outside that cluster.
      ...(connection
        ? [
            [side + 12, 0],
            [-side - 12, 0],
            [0, 29],
            [0, -29],
            [w / 2, 29],
            [-w / 2, 29],
            [w / 2, -29],
            [-w / 2, -29],
            [0, 38],
            [0, -38],
          ]
        : []),
    ]) {
      const box = { x: p.x + dx, y: p.y + dy, w, h: 20 };
      if (
        box.x < w / 2 + 3 ||
        box.y < 12 ||
        box.x > width - w / 2 - 3 ||
        box.y > height - 12 ||
        taken.some((b) => overlap(b, box))
      )
        continue;
      taken.push(box);
      return { text, w, dx, dy };
    }
  }
}

// Find an unobstructed point along the path. In a tight cluster move
// the arrow off the line with a leader, keeping its tangent and target.
export function arrowLayout(
  paths: Coord[][],
  project: (p: Coord) => XY,
  taken: AtlasBox[],
  width: number,
  height: number
) {
  const parts = paths.map((path) => path.map(project));
  const choices = parts
    .flatMap((path) =>
      path.slice(1).flatMap((b, index) => {
        const a = path[index];
        const dx = b.x - a.x,
          dy = b.y - a.y;
        const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
        // Clip first, so panning into even a sliver of a long line
        // retains its direction and selectable target.
        let lo = 0,
          hi = 1;
        for (const [v, delta, max] of [
          [a.x, dx, width],
          [a.y, dy, height],
        ]) {
          if (!delta) {
            if (v < 0 || v > max) return [];
            continue;
          }
          const x = -v / delta,
            y = (max - v) / delta;
          lo = Math.max(lo, Math.min(x, y));
          hi = Math.min(hi, Math.max(x, y));
        }
        if (hi < lo) return [];
        return (path.length === 2 ? [0.5, 0.34, 0.66, 0.2, 0.8] : [0.5])
          .map((f) => lo + f * (hi - lo))
          .map((t) => ({
            x: a.x + t * dx,
            y: a.y + t * dy,
            angle,
            score: path.length === 2 ? 0 : Math.abs((index + t) / (path.length - 1) - 0.5),
          }));
      })
    )
    .filter((p) => p.x >= 0 && p.y >= 0 && p.x <= width && p.y <= height)
    .sort((a, b) => a.score - b.score);
  if (!choices.length) return;
  function fits(box: AtlasBox) {
    return (
      box.x >= box.w / 2 &&
      box.x <= width - box.w / 2 &&
      box.y >= box.h / 2 &&
      box.y <= height - box.h / 2 &&
      !taken.some((b) => overlap(b, box))
    );
  }
  for (const w of [58, 26]) {
    for (const p of choices) {
      const box = { ...p, w, h: 26 };
      if (fits(box)) {
        taken.push(box);
        return { ...box, origin: p };
      }
    }
  }
  const origin = choices[0];
  for (const r of [32, 58, 88, 118]) {
    for (let i = 0; i < 12; i++) {
      const t = (i * Math.PI) / 6;
      const box = { x: origin.x + Math.cos(t) * r, y: origin.y + Math.sin(t) * r, w: 26, h: 26 };
      if (fits(box)) {
        taken.push(box);
        return { ...box, angle: origin.angle, origin };
      }
    }
  }
  return { ...origin, origin, w: 26, h: 26 };
}
