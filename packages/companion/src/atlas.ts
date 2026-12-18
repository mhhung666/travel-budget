export type AtlasPolygon = number[][][];
export function decodeAtlas(polygons: number[][][]): AtlasPolygon[] {
  return polygons.map((poly) =>
    poly.map((ring) => {
      let x = 0,
        y = 0;
      const points: number[][] = [];
      for (let i = 0; i < ring.length; i += 2) {
        x += ring[i];
        y += ring[i + 1];
        points.push([x / 1000, y / 1000]);
      }
      return points;
    })
  );
}
