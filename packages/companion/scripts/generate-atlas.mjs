// Run manually when changing the upstream pin. Builds only consume checked-in local data.
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const root = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/';
const sources = {
  land: 'e874b27a51d146452be360cafb3cc50c86001074a67d534113e6534682f9826b',
  admin_0_countries: '3e458fc036ad0a66411f2c1e6cac49c5d7bfb81cb1123bc513b22511a2b7fdeb',
};
async function polygons(name) {
  const bytes = process.argv[2]
    ? await readFile(join(process.argv[2], name + '.geojson'))
    : Buffer.from(await (await fetch(root + 'ne_50m_' + name + '.geojson')).arrayBuffer());
  if (createHash('sha256').update(bytes).digest('hex') !== sources[name])
    throw Error('Unexpected data for ' + name);
  return JSON.parse(bytes).features;
}

// Millidegree deltas, retaining polygon rings, holes and small islands. Avoid a runtime GeoJSON parser.
function encode(geometry) {
  const parts = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
  return parts.map((poly) =>
    poly.map((ring) => {
      let x = 0,
        y = 0;
      return ring.flatMap(([lon, lat]) => {
        const nx = Math.round(lon * 1000),
          ny = Math.round(lat * 1000);
        const step = [nx - x, ny - y];
        x = nx;
        y = ny;
        return step;
      });
    })
  );
}
async function save(name, data) {
  await writeFile(
    new URL('../atlas/' + name + '.json', import.meta.url),
    JSON.stringify(data) + '\n'
  );
}
await save(
  'land',
  (await polygons('land')).flatMap(({ geometry }) => encode(geometry))
);
const regions = {};
for (const { geometry, properties } of await polygons('admin_0_countries')) {
  const code = properties.ISO_A2_EH;
  if (/^[A-Z]{2}$/.test(code)) (regions[code] ??= []).push(...encode(geometry));
}
await save('regions', regions);
