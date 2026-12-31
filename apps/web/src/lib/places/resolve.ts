// Shared with the offline migration. Never import this catalogue into a form,
// public map, mobile projection or an MCP schema. All identity decisions happen here.
import cities from '../../../data/cities.json' with { type: 'json' };
import type {
  CanonicalPlace,
  Location,
  LocationPicker,
  PlaceRef,
  PlaceReview,
  PlaceType,
} from '../../types/common/location.ts';
import { landmarks } from './landmarks.ts';
import { regionAt, regionIndex } from './regions.ts';

type Candidate = PlaceRef & {
  region: string;
  type: PlaceType;
  cityId?: string;
  accepts: (p: Location) => boolean;
};
type Resolution =
  { place: CanonicalPlace; placeReview?: never } | { placeReview: PlaceReview; place?: never };
const review = (placeReview: PlaceReview): Resolution => ({ placeReview });
function normalize(text: string) {
  return text.normalize('NFKC').toLowerCase().replaceAll('台', '臺').trim().replace(/\s+/g, ' ');
}
const index = new Map<string, Candidate[]>();
const byId = new Map<string, Candidate>();
function add(item: Candidate, aliases: string[] = []) {
  byId.set(item.id, item);
  for (const term of new Set(
    [...Object.values(item.names), ...aliases].filter(Boolean).map(normalize)
  )) {
    const matches = index.get(term) ?? [];
    matches.push(item);
    index.set(term, matches);
  }
}
function localityType(name: string): PlaceType {
  if (/(鎮|町|村|镇)$/.test(name)) return 'town';
  if (/(區|縣|旗|街道)$/.test(name)) return 'district';
  return 'city';
}
for (const c of cities) {
  const region = regionAt(c.lat, c.lon)?.code;
  if (!region || !region.startsWith(c.code)) continue;
  const name = c.names.zh;
  const aliases = name.endsWith('市') ? [name.slice(0, -1)] : [];
  if (c.code === 'MO') aliases.push('Macao', '澳門特別行政區', '澳门特别行政区');
  if (c.code === 'HK') aliases.push('香港特別行政區', '香港特别行政区', 'Hong Kong SAR');
  if (region === 'TH-10')
    aliases.push('曼谷市', 'กรุงเทพมหานคร', 'Krung Thep Maha Nakhon', 'Bangkok Metropolis');
  add(
    {
      id: c.id,
      region,
      type: localityType(name),
      name,
      names: c.names,
      // An exact, typed alias in the same administrative area is required first.
      // Reject points implausibly far from that named city, even within one province.
      accepts: (p) => Math.abs(c.lat - p.lat) < 0.32 && Math.abs(c.lon - p.lon) < 0.4,
    },
    aliases
  );
}
for (const item of landmarks) {
  const [west, south, east, north] = item.bounds;
  add(
    { ...item, accepts: (p) => p.lon >= west && p.lon <= east && p.lat >= south && p.lat <= north },
    item.aliases
  );
}
function ref({ id, name, names }: PlaceRef): PlaceRef {
  return { id, name, names };
}
function adminRef(code: string) {
  const row = regionIndex.get(code);
  return row && code.length > 2
    ? { id: 'admin:' + code, name: row.names.zh, names: row.names }
    : undefined;
}
function level(type: PlaceType): CanonicalPlace['level'] {
  if (type === 'district' || type === 'town') return 'locality';
  if (type === 'airport' || type === 'water' || type === 'attraction') return 'poi';
  return type;
}
function pickedType(p: LocationPicker): PlaceType {
  switch (p.kind) {
    case 'country':
      return 'country';
    case 'state':
    case 'province':
    case 'prefecture':
    case 'region':
      return 'admin1';
    case 'city':
    case 'municipality':
      return 'city';
    case 'town':
    case 'village':
    case 'hamlet':
      return 'town';
    case 'suburb':
    case 'quarter':
    case 'district':
    case 'city_district':
    case 'county':
    case 'borough':
    case 'neighbourhood':
      return 'district';
    case 'aerodrome':
    case 'airport':
      return 'airport';
    case 'river':
    case 'lake':
    case 'bay':
    case 'sea':
    case 'water':
    case 'ocean':
      return 'water';
    case 'attraction':
    case 'museum':
    case 'theme_park':
    case 'viewpoint':
    case 'raceway':
      return 'attraction';
    default:
      return p.category === 'tourism' ? 'attraction' : 'poi';
  }
}

function make(
  point: Location,
  identity: PlaceRef,
  type: PlaceType,
  code: string,
  admin?: PlaceRef,
  parentCity?: PlaceRef
): Resolution {
  const countryCode = code.slice(0, 2);
  const city = parentCity ? ref(parentCity) : undefined;
  const admin1 = type === 'admin1' || type === 'country' ? undefined : admin;
  return {
    place: {
      ...ref(identity),
      originalName: point.picker?.original || point.name,
      level: level(type),
      type,
      countryCode,
      lat: point.lat,
      lon: point.lon,
      parentId: type === 'country' ? null : (city?.id ?? admin1?.id ?? 'country:' + countryCode),
      ...(admin1 ? { admin1 } : {}),
      ...(city ? { city } : {}),
    },
  };
}
const matches = (names: string[]) => new Set(names.flatMap((name) => index.get(name) ?? []));

function terms(point: Location) {
  const name = normalize(point.name);
  const translations = Object.values(point.names ?? {})
    .filter(Boolean)
    .map(normalize);
  if (point.picker) {
    return [
      name,
      ...translations,
      ...(point.picker.original ? [normalize(point.picker.original)] : []),
    ];
  }
  // The old picker stored address.city as the short name, but namedetails
  // described the actual feature. Only prefer that feature when it has one
  // unambiguous identity and the short name denotes its documented parent.
  const translated = matches(translations);
  const [subject] = translated;
  if (
    translated.size === 1 &&
    subject?.cityId &&
    index.get(name)?.some((parent) => parent.id === subject.cityId)
  )
    return translations;
  return [name, ...translations];
}
function regionMatches(candidate: Candidate, region?: string) {
  return (
    !region ||
    region === candidate.region ||
    (candidate.region.length === 2 && region.startsWith(candidate.region))
  );
}

export function placeMetadata(point: Location): Resolution {
  if (
    !Number.isFinite(point.lat) ||
    !Number.isFinite(point.lon) ||
    Math.abs(point.lat) > 90 ||
    Math.abs(point.lon) > 180 ||
    typeof point.name !== 'string' ||
    !point.name.trim()
  )
    return review('invalid');
  const picker = point.picker;
  if (
    (point.names != null &&
      (typeof point.names !== 'object' ||
        Array.isArray(point.names) ||
        Object.values(point.names).some((n) => typeof n !== 'string'))) ||
    (picker != null &&
      (typeof picker !== 'object' ||
        typeof picker.osm !== 'string' ||
        !/^(node|way|relation):[1-9]\d{0,17}$/.test(picker.osm) ||
        typeof picker.kind !== 'string' ||
        !picker.kind.trim() ||
        Object.values(picker).some((s) => s != null && typeof s !== 'string')))
  )
    return review('invalid');
  const located = regionAt(point.lat, point.lon);
  const provided = typeof point.country_code === 'string' ? point.country_code.toUpperCase() : '';
  const names = terms(point);
  const choices = [...matches(names)];
  // Older Nominatim results used CN for both SARs. Only a confirmed SAR
  // object in its own footprint can override this historic country field.
  const sar = (code: string) => code === 'HK' || code === 'MO';
  const agrees = (code: string) =>
    !provided || provided === code || (provided === 'CN' && sar(code));
  const region = located?.code;
  if (region && !agrees(region.slice(0, 2))) return review('conflict');
  if (
    picker?.regionCode &&
    region &&
    regionIndex.has(picker.regionCode) &&
    region !== picker.regionCode
  )
    return review('conflict');
  const kind = picker && pickedType(picker);
  const picks = choices.filter(
    (c) =>
      agrees(c.region.slice(0, 2)) &&
      regionMatches(c, region) &&
      c.accepts(point) &&
      // A single typed catalogue entity plus administrative/spatial evidence.
      (region ||
        c.region === provided ||
        c.region.startsWith(provided + '-') ||
        (provided === 'CN' && sar(c.region))) &&
      (!kind ||
        kind === c.type ||
        ((kind === 'town' || kind === 'district') && c.type === 'town') ||
        (kind === 'poi' && level(c.type) === 'poi') ||
        (kind === 'country' && sar(c.region)))
  );
  if (picks.length > 1) return review('ambiguous');
  if (picks.length === 1) {
    const selected = picks[0];
    // If a legacy result stored the enclosing city's name but the feature's
    // translations, never silently turn a landmark into its parent city.
    if (
      !picker &&
      (choices.some(
        (c) => c.id !== selected.id && !names.every((n) => index.get(n)?.includes(selected))
      ) ||
        (selected.type === 'city' &&
          point.names &&
          !Object.values(point.names).some(
            (n) => typeof n === 'string' && index.get(normalize(n))?.includes(selected)
          ) &&
          Object.values(point.names).some(Boolean)))
    )
      return review('ambiguous');
    return make(
      point,
      selected,
      selected.type,
      selected.region,
      adminRef(selected.region),
      selected.cityId ? byId.get(selected.cityId) : undefined
    );
  }
  const country = region?.slice(0, 2) || provided;
  if (!/^[A-Z]{2}$/.test(country)) return review('unresolved');
  const knownAdmin = region && adminRef(region);
  if (
    knownAdmin &&
    (kind === 'admin1' ||
      (!picker &&
        names.some((n) =>
          [knownAdmin.name, knownAdmin.names['zh-CN']].some(
            (v) => v && normalize(v) === n && /[府縣省県市州區县区都道]$/.test(n)
          )
        )))
  ) {
    return make(point, knownAdmin, 'admin1', country);
  }
  if (!picker) return review(choices.length ? 'conflict' : 'unresolved');
  // An explicit new pick outside the gazetteer stays its own OSM object.
  // Never accept a client-supplied canonical id, parent id, or hierarchy.
  if (!kind) return review('invalid');
  const identity = {
    id: 'osm:' + picker.osm,
    name: point.names?.zh || point.name,
    names: { ...point.names },
  };
  if (kind === 'country')
    return make(point, { ...identity, id: 'country:' + country }, kind, country);
  const code = picker.regionCode;
  const admin =
    knownAdmin ||
    (code?.startsWith(country + '-') && picker.region
      ? { id: 'admin:' + code, name: picker.region, names: {} }
      : undefined);
  if (kind === 'admin1') return make(point, admin || identity, kind, country);
  const parents = [
    ...matches([
      normalize(sar(country) ? (country === 'HK' ? '香港' : '澳門') : picker.city || ''),
    ]),
  ].filter(
    (c) =>
      c.type === 'city' &&
      c.region.startsWith(country) &&
      regionMatches(c, region) &&
      c.accepts(point)
  );
  return make(
    point,
    identity,
    kind,
    country,
    admin,
    kind !== 'city' && parents.length === 1 ? parents[0] : undefined
  );
}

/** Called after input validation. Do not persist derived fields from the client. */
export function resolveLocation(input: unknown): Location | null {
  if (!input) return null;
  const p = input as Location;
  const { name, names, display_name, lat, lon, country, country_code, picker } = p;
  const source: Location = {
    name,
    display_name,
    lat,
    lon,
    ...(names ? { names } : {}),
    ...(country ? { country } : {}),
    ...(country_code ? { country_code } : {}),
    ...(picker ? { picker } : {}),
  };
  return { ...source, ...placeMetadata(source) };
}
