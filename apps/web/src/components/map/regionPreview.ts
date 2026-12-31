import type { PublicFootprints } from '@/lib/publicFootprints';
import { regionPoints, souvenirMap } from '@travel-budget/companion/postcard';

/** Only take footprint data from the server's already reduced, departure-limited preview. */
export function regionPreview(source: PublicFootprints, year: number | null) {
  if (!source.regional) throw new Error('Use a reduced map preview');
  const stops = source.destinations
    .filter((p) => year === null || p.years.includes(year))
    .map((p) => p.point);
  const days = year === null ? source.totals : source.heat.filter((p) => p.year === year);
  return {
    trips: year === null ? source.tripCounts.total : (source.tripCounts.byYear[year] ?? 0),
    points: regionPoints([...stops, ...days]),
  };
}

// Strings are fixed translations and aggregate counts. Keep user-supplied
// text, itinerary geometry and individual coordinates out of the exported SVG.
export function atlasPosterSvg(
  points: ReturnType<typeof regionPreview>['points'],
  captions: {
    title: string;
    period: string;
    trips: string;
    regions: string;
  }
) {
  const esc = (s: string) =>
    s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1400" viewBox="0 0 1200 1400">
  <defs>
    <clipPath id="frame"><rect width="1080" height="785" rx="28"/></clipPath>
  </defs>
  <rect width="1200" height="1400" fill="#143f3d"/>
  <g fill="#fffaed" font-family="sans-serif">
    <text x="64" y="91" font-size="32" letter-spacing="7" font-weight="600">TRAVEL BUDGET</text>
    <text x="58" y="203" font-size="80" font-weight="700">${esc(captions.title)}</text>
    <text x="64" y="270" font-size="39" fill="#bfe4da">${esc(captions.period)}</text>
    <g transform="translate(1030 166) rotate(20)">
      <circle r="105" fill="#194b46" stroke="#9bcdc3" stroke-width="3"/>
      <circle r="91" fill="none" stroke="#9bcdc3" stroke-width="10" stroke-dasharray="2 12.294"/>
      <path d="M0 -81L16 -15 72 0 14 15 0 81 -15 15 -72 0 -15 -15Z" fill="#f4dcad"/>
      <path d="M0 -81L16 -15 0 0 -15 -15Z" fill="#fa8d62"/>
      <path d="M0 81L14 15 0 0 -15 15Z" fill="#fff9ee"/>
      <circle r="10" fill="#173f3d"/>
    </g>
    <g transform="translate(60 323)" clip-path="url(#frame)">${souvenirMap(points, 1080, 785)}</g>
    <g text-anchor="middle" font-size="52" font-weight="600">
      <text x="317" y="1241">${esc(captions.trips)}</text>
      <text x="880" y="1241">${esc(captions.regions)}</text>
    </g>
    <path stroke="#99c6bc" stroke-width="2" d="M600 1177v91"/>
    <path stroke="#99c6bc" stroke-width="2" stroke-dasharray="5 10" d="M60 1312h1080"/>
    <g fill="#faa784"><circle cx="572" cy="1356" r="5"/><circle cx="600" cy="1356" r="8"/><circle cx="628" cy="1356" r="5"/></g>
  </g>
</svg>`;
}
