import type { PlacePin } from '@travel-budget/companion';

// Keep neighbouring cities and administrative boundaries in the same frame.
export const ATLAS_MAX_ZOOM = 7.5;

export interface AtlasBox {
  x: number;
  y: number;
  w: number;
  h: number;
}
type Point = Pick<AtlasBox, 'x' | 'y'>;
export function nearbyLabel(a: Point, b: Point) {
  return Math.abs(a.x - b.x) < 155 && Math.abs(a.y - b.y) < 110;
}

// layoutMapPins puts the focused pin first. A nearby unresolved pick may have
// the same name as that pin. Keep both hit targets, titles and records while
// drawing the name once. Separate verified homonyms remain distinct.
export function distinctPinLabels(pins: PlacePin[]): PlacePin[] {
  const shown = new Map<string, PlacePin[]>();
  return pins.map((pin) => {
    if (pin.side === 'none') return pin;
    const { name, countryCode, key } = pin.place;
    const matches = shown.get(name) ?? [];
    if (
      matches.some(
        (other) =>
          countryCode === other.place.countryCode &&
          (key.replace(/^(past|plan)\//, '') === other.place.key.replace(/^(past|plan)\//, '') ||
            ((key.startsWith('review/') || other.place.key.startsWith('review/')) &&
              nearbyLabel(pin, other)))
      )
    )
      return { ...pin, side: 'none' };
    matches.push(pin);
    shown.set(name, matches);
    return pin;
  });
}
export function overlap(a: AtlasBox, b: AtlasBox) {
  return Math.abs(a.x - b.x) < (a.w + b.w) / 2 + 3 && Math.abs(a.y - b.y) < (a.h + b.h) / 2 + 3;
}
export function controlBoxes(w: number, h: number): AtlasBox[] {
  return [
    // On a narrow map the fit button moves to the reserved top-right corner.
    w <= 440 ? { x: 34, y: 53, w: 68, h: 104 } : { x: 34, y: 80, w: 68, h: 154 },
    { x: w - 33, y: 34, w: 66, h: 68 },
    { x: w / 2, y: 28, w: Math.min(240, w - 128), h: 42 },
    { x: 59, y: h - 16, w: 118, h: 32 },
    { x: w - 106, y: h - 10, w: 212, h: 20 },
  ];
}

// At the atlas ceiling reveal neighbours of the focused point without zooming
// into a blank map. Keep true coordinates for selection and draw leader lines.
export function spreadFocusedPin(pins: PlacePin[], selected: string, w: number, h: number) {
  const focus = pins.find((p) => p.place.key === selected);
  if (!focus || focus.members.length < 2) return pins;
  const occupied = [
    ...controlBoxes(w, h),
    ...pins.flatMap((p) => [
      { x: p.x, y: p.y, w: 44, h: 44 },
      ...(p.side === 'none'
        ? []
        : [{ x: p.x, y: p.y + (p.side === 'above' ? -31 : 31), w: p.labelWidth, h: 26 }]),
    ]),
  ];
  const expanded: PlacePin[] = [];
  const remaining = focus.members.slice(1);
  for (const [dx, dy] of [
    [52, 0],
    [-52, 0],
    [52, 56],
    [-52, 56],
    [52, -56],
    [-52, -56],
    [0, 58],
    [0, -58],
  ]) {
    if (!remaining.length) break;
    const box = { x: focus.x + dx, y: focus.y + dy, w: 44, h: 44 };
    if (
      box.x < 22 ||
      box.x > w - 22 ||
      box.y < 22 ||
      box.y > h - 22 ||
      occupied.some((b) => overlap(b, box))
    )
      continue;
    const place = remaining.shift()!;
    expanded.push({ x: box.x, y: box.y, place, members: [place], side: 'none', labelWidth: 0 });
    occupied.push(box);
  }
  if (!expanded.length) return pins;
  // Keep overflow reachable from a cluster rather than dropping records.
  expanded[expanded.length - 1].members.push(...remaining);
  return [...pins.map((p) => (p === focus ? { ...p, members: [p.place] } : p)), ...expanded];
}
