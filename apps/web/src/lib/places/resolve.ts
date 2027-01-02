// Shared with the offline migration. Never import this catalogue into a form,
// public map, mobile projection or an MCP schema. All identity decisions happen here.
import { createHash } from 'node:crypto';
import { regionalCities, otherCities } from './gazetteer.ts';
import { placeTypes } from '../../types/common/location.ts';
import type {
  CanonicalPlace,
  Location,
  LocationPicker,
  PlaceRef,
  PlaceReview,
  PlaceReviewInfo,
  PlaceType,
} from '../../types/common/location.ts';
import { bangkok, cityForArea, closeToCity, taoyuan } from './cityAreas.ts';
import { pickerFields } from './labels.ts';
import { namedAirport, numberedTerminal } from './airportNames.ts';
import { dayAreas, landmarks } from './landmarks.ts';
import { regionAt, regionIndex } from './regions.ts';

type Candidate = PlaceRef & {
  region: string;
  type: PlaceType;
  cityId?: string;
  admin1?: PlaceRef;
  accepts: (p: Location) => boolean;
};
type Resolution =
  { place: CanonicalPlace; placeReview?: never } | { placeReview: PlaceReview; place?: never };
const review = (placeReview: PlaceReview): Resolution => ({ placeReview });
function normalize(text: string) {
  return text.normalize('NFKC').toLowerCase().replaceAll('台', '臺').trim().replace(/\s+/g, ' ');
}
type PlaceIndex = Map<string, Candidate[]>;
const regional: PlaceIndex = new Map();
const perCountry = new Map<string, PlaceIndex>();
const supplementary = Map.groupBy(otherCities, (c) => c.code);
// Outside polygon coverage require an explicit country, a matching label
// and a tighter coordinate check. Never use a city's nearest neighbour.
// Build each country index only on demand, keeping other aliases isolated.
function indexFor(point: Location) {
  const code = typeof point.country_code === 'string' ? point.country_code.toUpperCase() : '';
  const cities = supplementary.get(code);
  if (!cities) return regional;
  let index = perCountry.get(code);
  if (!index) {
    index = new Map();
    for (const c of cities) {
      const name = c.names.zh;
      add(
        {
          id: c.id,
          region: code,
          admin1: c.admin1,
          type: localityType(name),
          name,
          names: c.names,
          accepts: closeToCity(c),
        },
        name.endsWith('市') ? [name.slice(0, -1)] : [],
        index
      );
    }
    perCountry.set(code, index);
  }
  return index;
}
const byId = new Map<string, Candidate>();
function add(item: Candidate, aliases: string[] = [], index = regional) {
  byId.set(item.id, item);
  for (const term of new Set(
    [...Object.values(item.names), ...aliases].filter(Boolean).map(normalize)
  )) {
    const matches = index.get(term) ?? [];
    matches.push(item);
    index.set(term, matches);
  }
}
export function localityType(name: string): PlaceType {
  if (/(鎮|町|村|镇)$/.test(name)) return 'town';
  if (/(區|縣|旗|街道)$/.test(name)) return 'district';
  return 'city';
}
for (const c of regionalCities) {
  const region = regionAt(c.lat, c.lon)?.code;
  // Island/coastal anchors can fall just off a simplified outline. Retain
  // the gazetteer's country and require a tight match, as outside coverage.
  // Never overrule a polygon that belongs to a different country.
  if (region && !region.startsWith(c.code)) continue;
  const name = c.names.zh;
  const aliases = name.endsWith('市') ? [name.slice(0, -1)] : [];
  if (c.code === 'MO') aliases.push('Macao', '澳門特別行政區', '澳门特别行政区');
  if (c.code === 'HK') aliases.push('香港特別行政區', '香港特别行政区', 'Hong Kong SAR');
  if (c.id === bangkok.city)
    aliases.push(
      '曼谷市',
      'กรุงเทพฯ',
      'กรุงเทพมหานคร',
      'Krung Thep Maha Nakhon',
      'Bangkok Metropolis'
    );
  add(
    {
      id: c.id,
      region: region ?? c.code,
      type: localityType(name),
      ...(c.id === taoyuan.district && { cityId: taoyuan.city }),
      name,
      names: c.names,
      // An exact, typed alias in the same administrative area is required first.
      // Reject points implausibly far from that named city, even within one province.
      accepts: region
        ? (p) => Math.abs(c.lat - p.lat) < 0.32 && Math.abs(c.lon - p.lon) < 0.4
        : closeToCity(c),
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
    // OSM groups accommodation under tourism, but a lodging pin is not a sight.
    case 'hotel':
    case 'hostel':
    case 'guest_house':
    case 'motel':
    case 'apartment':
    case 'resort':
      return 'poi';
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
): { place: CanonicalPlace } {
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
const matches = (names: string[], index: PlaceIndex) =>
  new Set(names.flatMap((name) => index.get(name) ?? []));

// Old Nominatim picks put address.city/town/state in "name". The subject
// instead appears in namedetails and/or the leading display_name component.
// Address components can corroborate hierarchy, never a fuzzy name match.
function addressParts(point: Location) {
  return typeof point.display_name === 'string'
    ? point.display_name
        .split(/[,，]/)
        .map((s) => s.trim())
        .filter(Boolean)
    : [];
}

function terms(point: Location, index: PlaceIndex) {
  const term = (s: string) => normalize(namedAirport(s)?.name ?? s);
  const name = term(point.name);
  const translations = Object.values(point.names ?? {})
    .filter(Boolean)
    .map(term);
  if (point.picker) {
    const labels = [
      name,
      ...translations,
      ...(point.picker.original ? [term(point.picker.original)] : []),
    ];
    if (terminalPicker(point.picker) && labels.some(numberedTerminal)) {
      for (const component of addressParts(point).slice(1)) {
        const port = namedAirport(component);
        if (port) labels.push(normalize(port.name));
      }
    }
    return labels;
  }
  const [head, ...rest] = addressParts(point).map(term);
  const features = [...translations];
  const components = new Set(rest);
  const addressed =
    head &&
    index
      .get(head)
      ?.some(
        (item) =>
          (item.cityId && index.get(name)?.some((p) => p.id === item.cityId)) ||
          components.has(name) ||
          (item.type === 'airport' && rest.length > 0)
      );
  if (addressed) features.push(head);
  const translated = matches(features, index);
  const [subject] = translated;
  if (translated.size === 1 && subject) {
    const parent = subject.cityId && index.get(name)?.some((p) => p.id === subject.cityId);
    const admin = regionIndex.get(subject.region);
    const inAdmin = admin && Object.values(admin.names).some((n) => normalize(n) === name);
    // The municipality enclosing an airport may not be indexed (e.g. Sisa
    // Chorakhe Yai). An explicit airport label AND its own bounds are required.
    if (parent || inAdmin || components.has(name) || subject.type === 'airport') return features;
  }
  return [name, ...features];
}

function terminalPicker(p: LocationPicker) {
  return (
    p.kind === 'terminal' ||
    p.kind === 'airport_terminal' ||
    (p.kind === 'building' && p.category === 'aeroway')
  );
}

function featureType(name: string): PlaceType | undefined {
  if (/(?:機場|机场|空港|\bairport|\baerodrome)$/iu.test(name)) return 'airport';
  if (/(?:湖|灣|湾|河|海|\blake|\bbay|\briver)$/iu.test(name)) return 'water';
  if (/(?:村|町|鎮|镇|\bvillage|\btown)$/iu.test(name)) return 'town';
  if (/(?:區|区|鄉|乡|街道|\bdistrict)$/iu.test(name)) return 'district';
  if (/(?:博物館|博物馆|公園|公园|馬場|马场|\bmuseum|\bpark)$/iu.test(name)) return 'attraction';
}

// A previously geocoded feature outside the catalogue can retain its own
// identity when the stored address actually names a verified enclosing city
// or region. Never guess the nearest city, infer a visit from a street
// address, or merge distinct picks merely because their coordinates match.
function addressedFeature(
  point: Location,
  region: string,
  index: PlaceIndex
): Resolution | undefined {
  const [head, ...parts] = addressParts(point);
  if (!head || !parts.length || head.length > 300 || /^\d+$/.test(head)) return;
  const name = normalize(point.name);
  const subject = normalize(head);
  const translations = Object.values(point.names ?? {})
    .filter(Boolean)
    .map(normalize);
  // Without namedetails the address must repeat the picked parent or
  // start with the actual feature name. An indexed city alone is insufficient.
  if (translations.length && !translations.includes(subject)) return;
  if (index.has(subject) || namedAirport(subject) || matches(translations, index).size) return;
  const parents = parts.map(normalize);
  const cities = [...matches(parents, index)].filter(
    (c) => regionMatches(c, region) && c.type === 'city' && c.accepts(point)
  );
  if (cities.length > 1) return;
  const city = cities[0];
  const admin = adminRef(region);
  const hasAdmin = admin && Object.values(admin.names).some((n) => parents.includes(normalize(n)));
  const type = featureType(head) ?? (city ? 'poi' : undefined);
  if (!type || (!city && !hasAdmin)) return;
  // A numbered building or street address is not a named feature.
  if (name !== subject && !translations.length && (/^\d/.test(head) || !city)) return;
  if (name !== subject && !parents.includes(name) && !translations.includes(name)) return;
  const names = point.names ?? {};
  return make(
    point,
    {
      id: savedPlaceId(point, 'geo', city?.id ?? region),
      name: names.zh || head,
      names,
    },
    type,
    region,
    admin,
    city
  );
}

// Opaque IDs keep address text and precise positions out of MCP place IDs.
function savedPlaceId(point: Location, prefix: string, parent: string) {
  const evidence = [
    parent,
    normalize(point.name),
    ...addressParts(point).map(normalize),
    Object.entries(point.names ?? {}).sort(),
    point.lat,
    point.lon,
  ];
  return prefix + ':' + createHash('sha256').update(JSON.stringify(evidence)).digest('hex');
}

function regionMatches(candidate: Candidate, region?: string) {
  return (
    !region ||
    region === candidate.region ||
    (candidate.region.length === 2 && region.startsWith(candidate.region))
  );
}

const nearHongKongTerminal = (p: Location) =>
  byId.get('iata:HKG')!.accepts(p) || byId.get('station:HK:hongkongwestkowloon')!.accepts(p);
const hongKong = byId.get(cityForArea.get('country:HK')!)!;
// Simplified coastlines omit parts of Chek Lap Kok and West Kowloon. Only
// recover the parent from an exact component inside the terminal bounds. Keep
// the identity of the actual hotel, shop or terminal at the original pin.
function pickRegion(point: Location) {
  const region = regionAt(point.lat, point.lon)?.code;
  if (region || !nearHongKongTerminal(point)) return region;
  const { picker } = point;
  const parents = [picker?.region, picker?.city, ...addressParts(point).slice(1)];
  if (
    picker?.regionCode === 'CN-HK' ||
    parents.some((p) => p && regional.get(normalize(p))?.includes(hongKong))
  )
    return 'HK';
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
  const region = pickRegion(point);
  const provided = typeof point.country_code === 'string' ? point.country_code.toUpperCase() : '';
  const index = indexFor(point);
  const names = terms(point, index);
  const choices = [...matches(names, index)];
  // Older Nominatim results used CN for both SARs. Only a confirmed SAR
  // object in its own footprint can override this historic country field.
  const sar = (code: string) => code === 'HK' || code === 'MO';
  const agrees = (code: string) =>
    !provided || provided === code || (provided === 'CN' && sar(code));
  if (region && !agrees(region.slice(0, 2))) return review('conflict');
  if (
    picker?.regionCode &&
    region &&
    regionIndex.has(picker.regionCode) &&
    region !== picker.regionCode
  )
    return review('conflict');
  const kind = picker && pickedType(picker);
  const area = region || (index !== regional && provided);
  const feature = !picker && area && addressedFeature(point, area, index);
  if (feature) return feature;
  let picks = choices.filter(
    (c) =>
      agrees(c.region.slice(0, 2)) &&
      regionMatches(c, region) &&
      c.accepts(point) &&
      (!c.id.startsWith('station:') ||
        !picker ||
        ['poi', 'station', 'train_station', 'railway_station'].includes(picker.kind)) &&
      // A single typed catalogue entity plus administrative/spatial evidence.
      (region ||
        c.region === provided ||
        c.region.startsWith(provided + '-') ||
        (provided === 'CN' && sar(c.region))) &&
      (!kind ||
        kind === c.type ||
        ((kind === 'town' || kind === 'district') && c.type === 'town') ||
        // "poi" as a level also covers hotels and restaurants. Only an
        // unspecified picker kind can inherit the landmark's narrower type.
        (picker?.kind === 'poi' && level(c.type) === 'poi') ||
        (c.type === 'airport' && picker && terminalPicker(picker)) ||
        (kind === 'country' && sar(c.region)) ||
        ((c.id === bangkok.city || c.id === taoyuan.city) && kind === 'admin1') ||
        (sar(c.region) && c.type === 'city' && kind === 'admin1') ||
        (c.type === 'district' && kind === 'town'))
  );
  // With two adjacent cities of the same name, country and coordinates
  // alone cannot identify the city. Only an explicit parent can break a tie.
  if (picks.some((c) => c.admin1)) {
    const parents = new Set(addressParts(point).slice(1).map(normalize));
    if (picker?.region) parents.add(normalize(picker.region));
    const matching = picks.filter(
      (c) => c.admin1 && Object.values(c.admin1.names).some((n) => parents.has(normalize(n)))
    );
    if (matching.length) picks = matching;
    if (picker?.regionCode)
      picks = picks.filter((c) => c.admin1?.id === 'admin:' + picker.regionCode);
    if (!picks.length) return review('conflict');
  }
  if (picks.length > 1) return review('ambiguous');
  if (picks.length === 1) {
    const selected = picks[0];
    // A house number at the start of an old address is evidence of a
    // different pick, even if its short name is the surrounding city.
    if (!picker && selected.type === 'city' && !Object.values(point.names ?? {}).some(Boolean)) {
      const [head, ...parts] = addressParts(point).map(normalize);
      if (head && /^\d/.test(head) && parts.some((n) => index.get(n)?.includes(selected)))
        return review('ambiguous');
    }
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
      selected.admin1 ?? adminRef(selected.type === 'city' && region ? region : selected.region),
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
    ...matches(
      [normalize(sar(country) ? (country === 'HK' ? '香港' : '澳門') : picker.city || '')],
      index
    ),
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

function validReference(ref: PlaceRef) {
  return (
    typeof ref?.id === 'string' &&
    !!ref.id &&
    typeof ref.name === 'string' &&
    !!ref.name &&
    ref.names &&
    typeof ref.names === 'object' &&
    !Array.isArray(ref.names) &&
    Object.values(ref.names).every((n) => typeof n === 'string')
  );
}

/**
 * Derive a member's current identity from the saved picker evidence. Canonical
 * metadata is a materialized result, not a prerequisite for reading the map.
 * Use this same operation for the migration, pending rows and member reads;
 * never accept saved identities from a form or an assistant.
 */
export function storedPlaceMetadata(point: Location): Resolution {
  const saved = point.place;
  if (
    saved &&
    validReference(saved) &&
    placeTypes.includes(saved.type) &&
    level(saved.type) === saved.level &&
    (saved.parentId === null || typeof saved.parentId === 'string') &&
    (!saved.admin1 || validReference(saved.admin1)) &&
    (!saved.city || validReference(saved.city)) &&
    Number.isFinite(saved.lat) &&
    Math.abs(saved.lat) <= 90 &&
    Number.isFinite(saved.lon) &&
    Math.abs(saved.lon) <= 180 &&
    saved.lat === point.lat &&
    saved.lon === point.lon &&
    typeof saved.countryCode === 'string' &&
    /^[A-Z]{2}$/.test(saved.countryCode)
  ) {
    // The original automatic pass could assign a city to all its districts.
    // Only recheck those automatic results. A manual choice clears both markers.
    if ('placeBackfill' in point && point.placeBackfill && !('placeReconciliation' in point))
      return placeMetadata(point);
    // Early confirmations around these terminals could only offer CN as a parent.
    // Correct that specific error without replacing an unrelated manual pick.
    if (saved.countryCode === 'CN' && nearHongKongTerminal(point)) {
      const next = placeMetadata(point).place;
      if (
        saved.id.startsWith('saved:') &&
        saved.level === 'poi' &&
        (next?.countryCode === 'HK' ||
          (!point.picker &&
            (!point.country_code || /^(CN|HK)$/i.test(point.country_code)) &&
            pickRegion(point) === 'HK'))
      )
        return make(point, saved, saved.type, 'HK', undefined, hongKong);
      if (
        next?.countryCode === 'HK' &&
        (next.type === saved.type ||
          (saved.id.startsWith('geo:') && saved.type === 'poi' && next.type === 'airport'))
      )
        return { place: next };
    }
    // Legacy addresses generated different geo IDs for different entrances.
    // Promote only verified automatic matches. Some named terminals were
    // previously generic POIs. Keep explicit manual identities.
    if (
      saved.id.startsWith('geo:') &&
      ['airport', 'poi', 'town', 'district', 'water'].includes(saved.type)
    ) {
      const updated = placeMetadata(point);
      const next = updated.place;
      if (
        next &&
        (next.type === saved.type || (saved.type === 'poi' && next.type === 'airport')) &&
        next.countryCode === saved.countryCode &&
        (next.id.startsWith('iata:') ||
          next.id.startsWith('station:') ||
          dayAreas.some((area) => area.id === next.id))
      )
        return updated;
    }
    // Keep explicit confirmations and stable catalogue identities. Older OSM
    // objects and Bangkok's province-only selection may now match a landmark.
    if (!saved.id.startsWith('osm:') && saved.id !== bangkok.area && saved.id !== 'country:CN')
      return { place: saved };
    const updated = placeMetadata(point);
    if (updated.place) return updated;
    return { place: saved };
  }
  return placeMetadata(point);
}

function fingerprint(p: Location) {
  const source = pickerFields(p);
  return createHash('sha256')
    .update(
      JSON.stringify([
        source.name,
        source.display_name,
        source.lat,
        source.lon,
        source.country,
        source.country_code,
        Object.entries(source.names ?? {}).sort(),
        Object.entries(source.picker ?? {}).sort(),
      ])
    )
    .digest('hex');
}

// Native and older editors send the public picker fields without OSM
// metadata. Only an unchanged location can inherit its saved evidence.
export function unchangedPick(point?: Location | null, previous?: Location | null) {
  return (
    !!point &&
    !!previous &&
    fingerprint(point) === fingerprint(point.picker ? previous : { ...previous, picker: undefined })
  );
}

/** Recompute these options from the trusted pick in the write transaction.
 * A conflict is not a suggestion. It must be corrected at the source. */
export function placeReviewInfo(point: Location, reason: PlaceReview): PlaceReviewInfo {
  const info: PlaceReviewInfo = { fingerprint: fingerprint(point), choices: [] };
  if (reason === 'invalid') return info;
  const region = pickRegion(point);
  const index = indexFor(point);
  const labels = terms(point, index);
  const candidates = [...matches(labels, index)];
  const provided = typeof point.country_code === 'string' && point.country_code.toUpperCase();
  // Simplified coastlines may omit the harbour. Use the same exact, bounded
  // SAR candidates as the matcher when an old picker returned CN.
  const countries = new Set(
    candidates.filter((c) => c.accepts(point)).map((c) => c.region.slice(0, 2))
  );
  const [only] = countries;
  const sar = countries.size === 1 && (only === 'HK' || only === 'MO') && provided === 'CN';
  const code = region?.slice(0, 2) || (sar ? only : provided);
  const hints = new Set([
    ...candidates.map((c) => c.type),
    ...labels.map(featureType).filter((type) => type !== undefined),
  ]);
  if (point.picker) info.type = pickedType(point.picker);
  else if (hints.size === 1) info.type = [...hints][0];
  if (reason === 'conflict' || !code || !/^[A-Z]{2}$/.test(code)) return info;
  info.countryCode = code;
  for (const c of candidates) {
    if (c.region.slice(0, 2) !== code || !regionMatches(c, region) || !c.accepts(point)) continue;
    const admin = c.admin1 ?? adminRef(c.type === 'city' && region ? region : c.region);
    info.choices.push(
      make(point, c, c.type, code, admin, c.cityId ? byId.get(c.cityId) : undefined).place
    );
  }
  // Only a person can confirm a non-catalogued pin. Preserve its own identity,
  // distinct from nearby cities and from other names at the same position.
  if (reason === 'unresolved' || info.choices.length < 2) {
    const type = reason === 'unresolved' ? (info.type ?? 'poi') : 'poi';
    const identity = {
      id: savedPlaceId(point, 'saved', region ?? code),
      name: point.names?.zh || point.name,
      names: { ...point.names },
    };
    info.choices.push(
      make(point, identity, type, code, region ? adminRef(region) : undefined).place
    );
  }
  return info;
}

/** Keep an already confirmed identity when an edit resubmits the same raw fields.
 * Never persist confirmation metadata or IDs supplied by a client. */
export function resolveLocation(input: unknown, previous?: Location | null): Location | null {
  if (!input) return null;
  const source = pickerFields(input as Location);
  const metadata =
    previous?.place && fingerprint(previous) === fingerprint(source)
      ? storedPlaceMetadata(previous)
      : placeMetadata(source);
  return { ...source, ...metadata };
}
