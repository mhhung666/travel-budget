import { airportPoint } from '../airports';
import { haversineKm } from '../geo';
import { regionalCities, otherCities } from './gazetteer';
import { dayAreas, landmarks, railStations } from './landmarks';
import { placeSearchKey } from './labels';
import { namedAirport } from './airportNames';
import { localityType, storedPlaceMetadata } from './resolve';
import { taoyuan } from './cityAreas';
import type { Location } from '@/types/common/location';
import type { RoutePoint } from './routeTypes';

// Only exact station names identify these platforms. A city on its own
// stays approximate. Coordinate sources are listed in TRAVEL_MAP.md.
const stations: [string, string, number, number, string, string, string, string, ...string[]][] = [
  [
    'TW',
    'ne:1159150461',
    24.1117,
    120.6161,
    '高鐵臺中站',
    '高铁台中站',
    'Taichung HSR',
    '高鉄台中駅',
    '台中高鐵站',
    'THSR Taichung',
  ],
  [
    'TW',
    taoyuan.city,
    25.0132,
    121.2149,
    '高鐵桃園站',
    '高铁桃园站',
    'Taoyuan HSR',
    '高鉄桃園駅',
    '桃園高鐵站',
    'THSR Taoyuan',
  ],
  [
    'CN',
    'ne:1159150821',
    24.96056,
    110.56611,
    '陽朔站',
    '阳朔站',
    'Yangshuo Station',
    '陽朔駅',
    '陽朔高鐵站',
  ],
  [
    'CN',
    'ne:1159151331',
    22.987472,
    113.268586,
    '廣州南站',
    '广州南站',
    'Guangzhou South',
    '広州南駅',
    '廣州南',
    '廣州南車站',
  ],
  [
    'CN',
    'ne:1159148325',
    22.21833,
    113.545,
    '珠海站',
    '珠海站',
    'Zhuhai Station',
    '珠海駅',
    '珠海高鐵站',
  ],
  [
    'JP',
    'ne:1159149959',
    35.17077,
    136.8816,
    '名古屋站',
    '名古屋站',
    'Nagoya Station',
    '名古屋駅',
    '名古屋車站',
  ],
  [
    'JP',
    'jp:20212',
    36.5,
    137.86136,
    '信濃大町站',
    '信浓大町站',
    'Shinano-Ōmachi Station',
    '信濃大町駅',
    '信濃大町',
    'Shinano Omachi Station',
  ],
  [
    'JP',
    'jp:20485',
    36.69575,
    137.86354,
    '白馬站',
    '白马站',
    'Hakuba Station',
    '白馬駅',
    '白馬車站',
  ],
  [
    'JP',
    'ne:1159141263',
    36.2305,
    137.9639,
    '松本站',
    '松本站',
    'Matsumoto Station',
    '松本駅',
    '松本車站',
  ],
];

const airports: Record<string, [string, string, string, string, string, ...string[]]> = {
  NGO: [
    'ne:1159149959',
    '名古屋中部國際機場',
    '名古屋中部国际机场',
    'Chubu Centrair International Airport',
    '中部国際空港',
  ],
  MFM: [
    'ne:1159149085',
    '澳門國際機場',
    '澳门国际机场',
    'Macau International Airport',
    'マカオ国際空港',
    '澳門機場',
    'Macao International Airport',
  ],
  RMQ: [
    'ne:1159150461',
    '臺中國際機場',
    '台中国际机场',
    'Taichung International Airport',
    '台中国際空港',
    '臺中機場',
    '清泉崗機場',
    '臺中清泉崗機場',
  ],
  TPE: [
    taoyuan.city,
    '臺灣桃園國際機場',
    '台湾桃园国际机场',
    'Taiwan Taoyuan International Airport',
    '台湾桃園国際空港',
  ],
  BKK: [
    'ne:1159151509',
    '素萬那普國際機場',
    '素万那普国际机场',
    'Suvarnabhumi Airport',
    'スワンナプーム国際空港',
  ],
};

const localized = ([zh, cn, en, jp]: string[]) => ({ zh, 'zh-CN': cn, en, jp });
function airport(code: string): RoutePoint | undefined {
  const port = airportPoint(code);
  if (!port?.countryCode) return;
  const extra = airports[port.iata];
  const known = landmarks.find((l) => l.id === 'iata:' + port.iata);
  const names: RoutePoint['names'] = extra
    ? localized(extra.slice(1))
    : (known?.names ?? { en: port.city || port.iata });
  return {
    id: 'iata:' + port.iata,
    type: 'airport',
    name: names.zh || names.en,
    names,
    lat: port.lat,
    lon: port.lon,
    countryCode: port.countryCode,
    cityId: extra?.[0] ?? known?.cityId ?? airportCity(port.city, port.countryCode),
  };
}

const directoryCities = [...regionalCities, ...otherCities];
const railPoints = new Map<string, RoutePoint>(
  railStations.map(({ id, name, names, lat, lon, type, region, cityId }) => [
    id,
    { id, name, names, lat, lon, type, cityId, countryCode: region.slice(0, 2) },
  ])
);

// Only a unique, same-country airport city is evidence for a stay.
function airportCity(city: string | undefined, country: string) {
  const key = city?.split(' (')[0].toLowerCase();
  if (!key) return;
  const matches = directoryCities.filter(
    (c) => c.code === country && c.names.en.toLowerCase().replace(/ city$/, '') === key
  );
  return matches.length === 1 ? matches[0].id : undefined;
}

export function pickedRoutePoint(point?: Location | null): RoutePoint | undefined {
  if (!point) return;
  const place = storedPlaceMetadata(point).place;
  if (!place) return;
  const { id, name, names, type, countryCode, city } = place;
  // Draw one terminal for both a ticket and a verified pick. Keep the original
  // coordinates and the administrative parent on the stored location itself.
  if (type === 'airport' && id.startsWith('iata:')) {
    const terminal = airport(id.slice(5));
    if (terminal?.countryCode === countryCode) return terminal;
  }
  const station = railPoints.get(id);
  if (station?.countryCode === countryCode && type === station.type) return station;
  return {
    id,
    name,
    names,
    type,
    countryCode,
    lat: point.lat,
    lon: point.lon,
    cityId: id === taoyuan.district ? taoyuan.city : city?.id,
    approximate: type === 'city' || type === 'town' || type === 'admin1',
  };
}

type Lookup = Map<string, RoutePoint | null>;
type Ambiguous = Map<string, Lookup>;
function register(index: Lookup, point: RoutePoint, aliases: string[] = [], ambiguous?: Ambiguous) {
  for (const alias of [...Object.values(point.names), ...aliases]) {
    if (!alias) continue;
    const key = placeSearchKey(alias);
    const prior = index.get(key);
    if (prior === undefined) index.set(key, point);
    else if (prior?.id !== point.id) {
      index.set(key, null);
      if (!ambiguous) continue;
      const countries = ambiguous.get(key) ?? new Map<string, RoutePoint | null>();
      if (prior) countries.set(prior.countryCode, prior);
      const previous = countries.get(point.countryCode);
      countries.set(
        point.countryCode,
        previous === undefined || previous?.id === point.id ? point : null
      );
      ambiguous.set(key, countries);
    }
  }
}

function buildDirectory() {
  const cities: Lookup = new Map(),
    terminals: Lookup = new Map();
  const ambiguous: Ambiguous = new Map();
  for (const { code, id, lat, lon, names } of directoryCities) {
    const short =
      id !== taoyuan.district && ['TW', 'CN', 'JP'].includes(code)
        ? names.zh.replace(/[市區]$/u, '')
        : names.zh;
    register(
      cities,
      {
        id,
        name: names.zh,
        names,
        lat,
        lon,
        countryCode: code,
        type: localityType(names.zh),
        ...(id === taoyuan.district && { cityId: taoyuan.city }),
        approximate: true,
      },
      short.length >= 2 ? [short] : [],
      ambiguous
    );
  }
  for (const { id, name, names, aliases, lat, lon, type, region, cityId } of dayAreas) {
    register(
      cities,
      {
        id,
        name,
        names,
        lat,
        lon,
        type,
        countryCode: region.slice(0, 2),
        cityId,
        approximate: true,
      },
      [...aliases, name.replace(/[市村鎮縣]$/u, '')],
      ambiguous
    );
  }
  for (const { id, aliases, routeAliases } of railStations)
    register(terminals, railPoints.get(id)!, [...aliases, ...routeAliases]);
  for (const [countryCode, cityId, lat, lon, zh, cn, en, jp, ...aliases] of stations) {
    register(
      terminals,
      {
        id: 'station:' + countryCode + ':' + placeSearchKey(en),
        name: zh,
        names: localized([zh, cn, en, jp]),
        countryCode,
        cityId,
        lat,
        lon,
        type: 'poi',
      },
      [...aliases, ...(en.endsWith(' Station') ? [] : [en + ' Station'])]
    );
  }
  for (const code of new Set([
    ...Object.keys(airports),
    ...landmarks.filter((l) => l.id.startsWith('iata:')).map((l) => l.id.slice(5)),
  ])) {
    const point = airport(code);
    const known = landmarks.find((l) => l.id === point?.id);
    if (point)
      register(terminals, point, [
        code,
        ...(airports[code]?.slice(5) ?? []),
        ...(known?.aliases ?? []),
        ...Object.values(known?.names ?? {}),
      ]);
  }
  return { cities, terminals, ambiguous };
}

let directory: ReturnType<typeof buildDirectory> | undefined;

export function sameArea(a: RoutePoint, b: RoutePoint) {
  if (a.countryCode !== b.countryCode) return false;
  if (a.id === b.id) return true;
  if (a.type === 'airport' && b.type === 'airport') {
    // A city can serve multiple airports. A provider-only airport pin may
    // refer to the terminal rather than the airfield's reference point.
    if (a.id.startsWith('iata:') && b.id.startsWith('iata:')) return false;
    return haversineKm([a.lat, a.lon], [b.lat, b.lon]) <= 2;
  }
  if (a.cityId === b.id || b.cityId === a.id || (a.cityId && a.cityId === b.cityId)) return true;
  // A terminal can serve one city and be physically inside another (NGO).
  const port = a.type === 'airport' ? a : b.type === 'airport' ? b : undefined;
  if (port) {
    const municipality = landmarks.find((l) => l.id === port.id)?.cityId;
    const other = port === a ? b : a;
    return !!municipality && (municipality === other.id || municipality === other.cityId);
  }
  // A provider pin at a station entrance can lack a city. Proximity is
  // evidence for a connection only, never for merging the saved places.
  return (
    a.type === 'poi' &&
    b.type === 'poi' &&
    (!a.cityId || !b.cityId) &&
    a.id.startsWith('station:') !== b.id.startsWith('station:') &&
    haversineKm([a.lat, a.lon], [b.lat, b.lon]) <= 0.15
  );
}

// A marketed flight city can differ from the municipality around the runway.
// It corroborates the ticket only, never a stay, transfer or airport identity.
export function sameFlightEndpoint(a: RoutePoint, b: RoutePoint) {
  // Interchanges can share a city. A hotel or station in that city is
  // still not evidence for the endpoint of a flight.
  if (a.type === 'airport' || b.type === 'airport') {
    const other = a.type === 'airport' ? b : a;
    if (other.type !== 'airport' && !other.approximate) return false;
  }
  if (sameArea(a, b)) return true;
  const [airport, city] = a.type === 'airport' ? [a, b] : [b, a];
  if (airport.countryCode !== city.countryCode || city.type !== 'city') return false;
  return (
    (airport.id === 'iata:TPE' && city.id === 'ne:1159151567') ||
    (airport.id === 'iata:NRT' && city.id === 'ne:1159151609')
  );
}

/** Only distinguish known, separate interchange points, not two pins at the same entrance. */
export function differentTerminals(a: RoutePoint, b: RoutePoint) {
  const terminal = (p: RoutePoint) => p.type === 'airport' || p.id.startsWith('station:');
  return (
    a.id !== b.id &&
    !a.approximate &&
    !b.approximate &&
    (terminal(a) || terminal(b)) &&
    haversineKm([a.lat, a.lon], [b.lat, b.lon]) > 0.3
  );
}

export function routeLookup(points: RoutePoint[]) {
  const local: Lookup = new Map();
  for (const point of points) register(local, point);
  return (input: string, flight: boolean, country?: string): RoutePoint | undefined => {
    const value = input.normalize('NFKC').trim();
    if (!value) return;
    const { terminals, cities, ambiguous } = (directory ??= buildDirectory());
    const key = placeSearchKey(namedAirport(value)?.name ?? value);
    const direct = terminals.get(key);
    if (direct) return flight && direct.type !== 'airport' ? undefined : direct;
    // Standalone IATA or a code alongside a name. Do not treat every
    // three-letter word in prose as an airport.
    if (/^[A-Z]{3}$/.test(value) || (flight && /^[a-z]{3}$/.test(value))) {
      const port = airport(value);
      if (port) return port;
    }
    const codes = [...value.matchAll(/(?:^|[\s(【\[])([A-Z]{3})(?=[\s)】\]]|$)/g)].flatMap(
      (m) => airport(m[1]) ?? []
    );
    if (codes.length === 1 && (flight || /[()【】\[\]]/.test(value))) return codes[0];
    if (codes.length > 1) return;
    const point = local.has(key) ? local.get(key) : cities.get(key);
    if (!point) {
      // Only disambiguate an actual exact-name collision. The other
      // endpoint cannot turn an unknown label into a route point.
      if (!flight && country && !local.has(key))
        return ambiguous.get(key)?.get(country) ?? undefined;
      return;
    }
    if (flight && point.type !== 'airport' && point.type !== 'city' && point.type !== 'town')
      return;
    return point;
  };
}
