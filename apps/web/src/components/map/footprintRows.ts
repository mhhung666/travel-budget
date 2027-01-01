import {
  footprintOrder,
  label,
  regionLabel,
  type FootprintOptions,
  type FootprintPin,
} from '@/lib/places/footprints';

export interface FootprintRow {
  key: string;
  name: string;
  weight: number;
  recent: string;
  pins: FootprintPin[];
  region?: string;
  children?: FootprintRow[];
}

function grouped(places: FootprintPin[], key: (p: FootprintPin) => string) {
  const groups = new Map<string, FootprintPin[]>();
  for (const pin of places) {
    const id = key(pin);
    const group = groups.get(id);
    if (group) group.push(pin);
    else groups.set(id, [pin]);
  }
  return [...groups.entries()];
}

// Rank the rows a person actually sees. A province with just one place is
// displayed as the place, and ungrouped places compete with province totals.
export function footprintRows(
  places: FootprintPin[],
  options: Pick<FootprintOptions, 'countries' | 'locale' | 'sort'>,
  otherAreas: string
) {
  const compare = footprintOrder(options);
  function leaf(pin: FootprintPin, name: string, region?: string): FootprintRow {
    const { key, recent, weight } = pin;
    return { key, name, recent, weight, region, pins: [pin] };
  }
  function group(
    key: string,
    name: string,
    pins: FootprintPin[],
    children: FootprintRow[]
  ): FootprintRow {
    const visited = pins.filter((p) => p.tripIds.length);
    return {
      key,
      name,
      pins,
      weight: pins.reduce((sum, p) => sum + p.weight, 0),
      recent: (visited.length ? visited : pins).reduce(
        (latest, p) => (p.recent > latest ? p.recent : latest),
        ''
      ),
      children: children.sort(compare),
    };
  }
  return grouped(places, (p) => p.countryCode)
    .map(([code, pins]) => {
      const country = regionLabel(code, options.countries);
      if (pins.length === 1 && pins[0].name === country) return leaf(pins[0], country);
      const children = grouped(pins, (p) => p.admin1?.id ?? '').flatMap(([id, rows]) => {
        const admin = rows[0].admin1;
        const title = admin && label(admin, options.locale);
        if (!title || rows.length === 1)
          return rows.map((p) =>
            leaf(p, p.name === country ? otherAreas : p.name, title !== p.name ? title : undefined)
          );
        return group(
          id,
          title,
          rows,
          rows.map((p) => leaf(p, p.name === title ? otherAreas : p.name))
        );
      });
      return group(code, country, pins, children);
    })
    .sort(compare);
}
