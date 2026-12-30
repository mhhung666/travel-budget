export interface MapCoordinate {
  lat: number;
  lon: number;
}
export interface MapStop extends MapCoordinate {
  name?: string;
  countryCode?: string;
  tripIds?: readonly string[];
  planned?: boolean;
}

export interface MapPlace extends MapCoordinate {
  key: string;
  name: string;
  countryCode?: string;
  tripIds: string[];
  planned: boolean;
}

export function validCoordinate(p: MapCoordinate) {
  return (
    Number.isFinite(p.lat) &&
    Number.isFinite(p.lon) &&
    Math.abs(p.lat) <= 90 &&
    Math.abs(p.lon) <= 180
  );
}

export function locationKey(p: MapCoordinate) {
  return Number(p.lat.toFixed(2)) + ',' + Number(p.lon.toFixed(2));
}

export function mapPlaceKey(p: MapStop) {
  return (p.planned ? 'plan/' : 'past/') + locationKey(p);
}

/** A place is stable across filters and zoom. Repeat days within one trip count only once. */
export function groupMapPlaces(stops: readonly MapStop[]): MapPlace[] {
  const groups = new Map<string, MapPlace>();
  for (const s of stops) {
    if (!validCoordinate(s)) continue;
    const key = mapPlaceKey(s);
    let row = groups.get(key);
    if (!row) {
      row = { key, lat: s.lat, lon: s.lon, name: '', planned: !!s.planned, tripIds: [] };
      groups.set(key, row);
    }
    if (!row.name && s.name?.trim()) row.name = s.name.trim();
    if (!row.countryCode && s.countryCode && /^[A-Z]{2}$/i.test(s.countryCode))
      row.countryCode = s.countryCode.toUpperCase();
    for (const id of s.tripIds ?? []) if (!row.tripIds.includes(id)) row.tripIds.push(id);
  }
  return [...groups.values()].sort((a, b) => b.tripIds.length - a.tripIds.length);
}

export type PinSide = 'above' | 'below' | 'none';
export interface ScreenPoint {
  x: number;
  y: number;
}
export interface PlacePin extends ScreenPoint {
  place: MapPlace;
  members: MapPlace[];
  side: PinSide;
  labelWidth: number;
}
interface Box extends ScreenPoint {
  w: number;
  h: number;
}

function intersects(a: Box, b: Box) {
  return Math.abs(a.x - b.x) * 2 < a.w + b.w && Math.abs(a.y - b.y) * 2 < a.h + b.h;
}

/** Layout groups have no effect on place or trip counts. Always give the selected label priority. */
export function layoutMapPins(
  places: readonly MapPlace[],
  project: (c: MapCoordinate) => ScreenPoint,
  width: number,
  height: number,
  selected?: string | null,
  reserved: Box[] = []
): PlacePin[] {
  const pins: PlacePin[] = [];
  const ordered = selected
    ? [...places].sort((a, b) => Number(b.key === selected) - Number(a.key === selected))
    : places;
  for (const place of ordered) {
    const { x, y } = project(place);
    if (x < -24 || x > width + 24 || y < -24 || y > height + 24) continue;
    const group = pins.find((p) => Math.abs(p.x - x) < 44 && Math.abs(p.y - y) < 44);
    if (group) {
      group.members.push(place);
      continue;
    }
    pins.push({ x, y, place, members: [place], side: 'none', labelWidth: 0 });
  }
  const taken: Box[] = [...reserved, ...pins.map((p) => ({ x: p.x, y: p.y, w: 30, h: 30 }))];
  for (const pin of pins) {
    if (!pin.place.name || (pin.members.length > 1 && pin.place.key !== selected)) continue;
    const size = Array.from(pin.place.name).reduce(
      (n, char) => n + (char.charCodeAt(0) < 128 ? 8 : 14),
      0
    );
    const w = Math.min(
      132,
      size + 20 + (pin.place.tripIds.length > 1 ? 28 : 0),
      2 * Math.min(pin.x, width - pin.x) - 6
    );
    if (w < 38) continue;
    for (const side of ['above', 'below'] as const) {
      const box = { x: pin.x, y: pin.y + (side === 'above' ? -31 : 31), w, h: 26 };
      if (box.y < 15 || box.y > height - 16 || taken.some((b) => intersects(b, box))) continue;
      pin.labelWidth = w;
      pin.side = side;
      taken.push(box);
      break;
    }
  }
  return pins;
}
