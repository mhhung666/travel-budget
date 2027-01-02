import { airportPoint } from '../airports';
import { regionalCities, otherCities } from './gazetteer';
import { dayAreas, landmarks } from './landmarks';
import { placeSearchKey } from './labels';
import { localityType, storedPlaceMetadata } from './resolve';
import { regionIndex } from './regions';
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
    'admin:TW-TAO',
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
    'HK',
    'ne:1159151629',
    22.30361,
    114.165,
    '香港西九龍站',
    '香港西九龙站',
    'Hong Kong West Kowloon',
    '香港西九龍駅',
    '香港西九龍',
    '西九龍站',
    '西九龍',
  ],
  [
    'CN',
    'ne:1159151215',
    22.61194,
    114.02389,
    '深圳北站',
    '深圳北站',
    'Shenzhen North',
    '深圳北駅',
    '深圳北',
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
    '名古屋中部機場',
    '中部機場',
    '名古屋機場（NGO）',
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
    'admin:TW-TAO',
    '臺灣桃園國際機場',
    '台湾桃园国际机场',
    'Taiwan Taoyuan International Airport',
    '台湾桃園国際空港',
    '桃機',
    '臺灣桃園機場',
  ],
  HKG: [
    'ne:1159151629',
    '香港國際機場',
    '香港国际机场',
    'Hong Kong International Airport',
    '香港国際空港',
    '香港機場',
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
  return {
    id,
    name,
    names,
    type,
    countryCode,
    lat: point.lat,
    lon: point.lon,
    cityId:
      id === 'ne:1159122805'
        ? 'admin:TW-TAO'
        : ((id.startsWith('iata:') ? airports[id.slice(5)]?.[0] : undefined) ?? city?.id),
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
  // The gazetteer has Taoyuan District. Use the existing municipality
  // anchor for the unqualified name, retaining an explicit district pick.
  const tao = regionIndex.get('TW-TAO')!;
  register(
    cities,
    {
      id: 'admin:TW-TAO',
      name: tao.names.zh,
      names: tao.names,
      lat: tao.lat,
      lon: tao.lon,
      countryCode: 'TW',
      type: 'city',
      approximate: true,
    },
    ['桃園'],
    ambiguous
  );
  for (const { code, id, lat, lon, names } of directoryCities) {
    if (id === 'ne:1159122805') {
      register(
        cities,
        {
          id,
          name: names.zh,
          names: { ...names, en: 'Taoyuan District' },
          lat,
          lon,
          countryCode: code,
          type: 'district',
          cityId: 'admin:TW-TAO',
          approximate: true,
        },
        [],
        ambiguous
      );
      continue;
    }
    const short = ['TW', 'CN', 'JP'].includes(code) ? names.zh.replace(/[市區]$/u, '') : names.zh;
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
  if (a.id === b.id) return true;
  if (a.countryCode !== b.countryCode) return false;
  return a.cityId === b.id || b.cityId === a.id || (!!a.cityId && a.cityId === b.cityId);
}

export function routeLookup(points: RoutePoint[]) {
  const local: Lookup = new Map();
  for (const point of points) register(local, point);
  return (input: string, flight: boolean, country?: string): RoutePoint | undefined => {
    const value = input.normalize('NFKC').trim();
    if (!value) return;
    const { terminals, cities, ambiguous } = (directory ??= buildDirectory());
    const key = placeSearchKey(value);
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
