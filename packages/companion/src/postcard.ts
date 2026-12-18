import { validCoordinate, type MapCoordinate } from './footprints.ts';
import { fitMap, atlasPath, projectPoint } from './viewport.ts';
import { land } from './land.ts';

export interface MapPostcard {
  year: number;
  trips: number;
  points: MapCoordinate[];
}

export function regionPoints(points: readonly MapCoordinate[]) {
  const regions = new Map<string, MapCoordinate>();
  for (const p of points) {
    if (!validCoordinate(p)) continue;
    const lat = Math.round(p.lat * 2) / 2,
      lon = Math.round(p.lon * 2) / 2;
    regions.set(lat + ',' + lon, { lat, lon });
  }
  return Array.from(regions.values());
}

function escapeText(text: string) {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

/** No embedded images, exact locations, trip identifiers or user-entered strings. */
export function souvenirMap(input: readonly MapCoordinate[], width: number, height: number) {
  const points = regionPoints(input);
  const frame = fitMap(
    points,
    width,
    height,
    Math.round(Math.min(width, height) * 0.12),
    width / 12
  );
  const d = atlasPath(land, frame);
  const locations = points.map((p) => projectPoint(p, frame));
  const radius = Math.round(width * 0.012);
  const grid = Array.from(
    { length: 10 },
    (_, i) => 'M' + (i * width) / 10 + ' 0v' + height + 'M0 ' + (i * height) / 10 + 'h' + width
  ).join('');
  return `<rect width="${width}" height="${height}" fill="#cfe6e2"/>
 <path d="${grid}" stroke="#9fc7bf" stroke-width="1" opacity="0.54" fill="none"/>
 <path d="${d}" fill="#fffaed" fill-rule="evenodd" stroke="#a1bdb3" stroke-width="1.25"/>
 <g fill="#0e5950" opacity=".17">${locations.map(({ x, y }) => `<circle cx="${Math.round(x)}" cy="${Math.round(y)}" r="${radius * 2.05}"/>`).join('')}</g>
 <g fill="#bb4c32" stroke="#fffaf1" stroke-width="${Math.round(radius / 3)}">${locations.map(({ x, y }) => `<circle cx="${Math.round(x)}" cy="${Math.round(y)}" r="${radius}"/>`).join('')}</g>`;
}

export function postcardSvg(
  card: MapPostcard,
  labels: { title: string; trips: string; regions: string }
) {
  if (
    !Number.isInteger(card.year) ||
    !Number.isInteger(card.trips) ||
    card.trips < 1 ||
    !card.points.some(validCoordinate)
  )
    throw new Error('Missing annual footprints');
  const ticks = Array.from(
    { length: 24 },
    (_, i) => `<path d="M0 -84v${i % 3 === 0 ? 14 : 7}" transform="rotate(${i * 15})"/>`
  ).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 1400" width="1200" height="1400">
 <rect width="1200" height="1400" fill="#fffaef"/>
 <g fill="#164c45" font-family="sans-serif">
 <text x="65" y="100" font-size="42" font-weight="600" letter-spacing="3">${escapeText(labels.title)}</text>
 <text x="54" y="266" font-size="184" font-family="serif" font-weight="700">${card.year}</text>
 <g transform="translate(1010 166) rotate(12)" stroke="#af533b" stroke-width="3" fill="none">
 <circle r="99"/><circle r="89"/>${ticks}
 <path d="M0 -68L17 -10L52 21L0 10L-52 21L-17 -10Z" fill="#af533b" stroke-linejoin="round"/>
 <path d="M0 -68L0 10L-52 21L-17 -10Z" fill="#fffaef" stroke-linejoin="round"/>
 <text y="56" font-size="34" font-weight="700" stroke="none" text-anchor="middle" fill="#af533b">TB</text>
 </g>
 <g stroke="#af533b" stroke-width="4" fill="none" opacity="0.74">
 ${[166, 185, 204].map((y) => `<path d="M674 ${y}q34 -18 68 0t68 0t68 0t68 0"/>`).join('')}
 </g>
 <g transform="translate(62 320)">${souvenirMap(card.points, 1076, 780)}</g>
 <g font-size="53" font-weight="600" text-anchor="middle">
 <text x="310" y="1212">${escapeText(labels.trips)}</text>
 <text x="890" y="1212">${escapeText(labels.regions)}</text>
 </g>
 <circle cx="600" cy="1193" r="7" fill="#b65741"/>
 <path d="M62 1274H1138" stroke="#9faf9f" stroke-width="2" stroke-dasharray="12 9"/>
 <text x="600" y="1353" font-size="34" text-anchor="middle" font-weight="600" letter-spacing="7">TRAVEL BUDGET</text>
 </g></svg>`;
}
