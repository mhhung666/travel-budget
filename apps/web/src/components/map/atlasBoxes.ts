import type { PlacePin } from '@travel-budget/companion';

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
