import data from '../atlas/regions.json' with { type: 'json' };
import { decodeAtlas, type AtlasPolygon } from './atlas.ts';

const cache = new Map<string, AtlasPolygon[]>();
export function regionPolygons(code: string) {
  if (!cache.has(code)) {
    const raw = Object.hasOwn(data, code) ? data[code as keyof typeof data] : [];
    cache.set(code, decodeAtlas(raw));
  }
  return cache.get(code)!;
}
