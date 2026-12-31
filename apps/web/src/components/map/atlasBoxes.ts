export interface AtlasBox {
  x: number;
  y: number;
  w: number;
  h: number;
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
