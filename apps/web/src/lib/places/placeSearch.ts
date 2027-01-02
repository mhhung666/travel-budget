import { z } from 'zod';
import { defaultLocale, locales, type Locale } from '@/i18n/routing';
import type { Location } from '@/types/common/location';
import { regionalCities, otherCities, type GazetteerCity } from './gazetteer';
import { regionAt } from './regions';
import { placeMetadata } from './resolve';
import { searchAirports } from './airportCatalogue';
import { airportPoint } from '../airports';
import { locationSchema } from '../validation';

// Both callers submit a single, intentional query. Neither accepts an upstream
// URL, a bounding box, an arbitrary address record or coordinates from an assistant.
const text = z
  .string()
  .trim()
  .min(1)
  .regex(/^[^\p{Cc}]+$/u);
// Public searches never need links, emails or labelled booking secrets.
const keyword = text.refine(
  (s) =>
    !/(?:https?:\/\/|\S+@\S+\.\S+|(?:\bPNR\b|confirmation (?:code|number)|booking (?:reference|code)|redemption code|訂位代碼|訂位編號|確認碼|兌換碼|订位代码|订位编号|订票代码|确认码|兑换码|予約番号|引換コード)\s*[:：=#]?\s*[a-z0-9][a-z0-9-]{2,})/iu.test(
      s.normalize('NFKC')
    )
);
export const placeSearchInput = z.strictObject({
  query: keyword.min(2).max(160),
  city: keyword
    .max(80)
    .optional()
    .describe('Restrict results to this city. Use a separate city when known.'),
  locale: z.enum(locales).default(defaultLocale),
});
type Search = z.infer<typeof placeSearchInput>;
export type SearchResults = { city?: string; places: Location[]; source?: 'airports' };
const languages: Record<Locale, string> = {
  zh: 'zh-Hant,zh-TW,zh,en',
  'zh-CN': 'zh-Hans,zh-CN,zh,en',
  jp: 'ja,en',
  en: 'en',
};

const normalize = (s: string) => s.normalize('NFKC').trim().replace(/\s+/gu, ' ');
const cityKey = (s: string) =>
  normalize(s)
    .toLowerCase()
    .replaceAll('台', '臺')
    .replace(/(?:市|都|\s+city)$/iu, (suffix, offset) => (offset >= 2 ? '' : suffix));
const cityIndex = new Map<string, GazetteerCity[]>();
for (const city of [...regionalCities, ...otherCities]) {
  for (const key of new Set(Object.values(city.names).map(cityKey))) {
    if (key.length < 2) continue;
    const matches = cityIndex.get(key) ?? [];
    matches.push(city);
    cityIndex.set(key, matches);
  }
}

// Use an exact city expression, not a word anywhere in a hotel name or address.
// Prefer the explicit field. A query for a city alone remains an ordinary search.
function splitCity(query: string) {
  const words = query.split(/[\s,、()【】[\]・·|]+/u).filter(Boolean);
  for (let n = Math.min(words.length - 1, 4); n >= 1; n--) {
    for (const end of [true, false]) {
      const city = (end ? words.slice(-n) : words.slice(0, n)).join(' ');
      if (!cityIndex.has(cityKey(city))) continue;
      return { city, subject: (end ? words.slice(0, -n) : words.slice(n)).join(' ') };
    }
  }
  // CJK searches often omit the separator between the city and business.
  for (let n = Math.min(8, query.length - 2); n >= 2; n--) {
    for (const end of [false, true]) {
      const city = end ? query.slice(-n) : query.slice(0, n);
      if (!/^[\p{Script=Han}]+$/u.test(city) || !cityIndex.has(cityKey(city))) continue;
      // Keep the brand's full original name when the city is part of it.
      return { city, subject: query, embedded: true };
    }
  }
}
export function prepareSearch(input: Search) {
  const q = normalize(input.query);
  const inline = cityIndex.has(cityKey(q)) ? undefined : splitCity(q);
  const city = input.city ? normalize(input.city) : inline?.city;
  const targets = city ? (cityIndex.get(cityKey(city)) ?? []) : [];
  const aliases = new Set([
    ...(city ? [cityKey(city)] : []),
    ...targets.flatMap((t) => Object.values(t.names).map(cityKey)),
  ]);
  const matched = inline && aliases.has(cityKey(inline.city)) ? inline : undefined;
  const subject = matched?.subject ?? q;
  const appendCity = city && !matched?.embedded && !aliases.has(cityKey(subject));
  const params = new URLSearchParams({
    q: appendCity ? [subject, city].join(', ') : subject,
    format: 'jsonv2',
    addressdetails: '1',
    namedetails: '1',
    limit: '8',
    'accept-language': languages[input.locale],
  });
  // Bias the provider towards the requested municipality, then independently
  // check the response. Never trust the provider's ordering or the POI name.
  if (targets.length === 1) {
    const { lat, lon, code } = targets[0];
    // Some provider records for the SAR still carry CN. Verify the
    // resolved parent independently below, including for those results.
    params.set('countrycodes', code === 'HK' ? 'hk,cn' : code.toLowerCase());
    if (Math.abs(lon) < 179 && Math.abs(lat) < 89) {
      params.set(
        'viewbox',
        [lon - 1, lat + 1, lon + 1, lat - 1].map((n) => n.toFixed(4)).join(',')
      );
      params.set('bounded', '1');
    }
  }
  return { params, city, targets, aliases, locale: input.locale, subject };
}
type Prepared = ReturnType<typeof prepareSearch>;

export function airportResults(query: string, search: Prepared): SearchResults | undefined {
  const { city, aliases, subject, locale } = search;
  const found =
    searchAirports(query, locale) ??
    (query === subject ? undefined : searchAirports(subject, locale)) ??
    (city && /^(?:機場|机场|空港|airport)$/iu.test(subject)
      ? searchAirports(city + ' ' + subject, locale)
      : undefined);
  if (!found) return;
  const places = found.filter(({ place }) => {
    if (!city) return true;
    const serviceCity = airportPoint(place.id.slice(5))?.city;
    return [
      serviceCity,
      ...Object.values(place.city?.names ?? {}),
      ...Object.values(place.admin1?.names ?? {}),
      ...(place.countryCode === 'HK'
        ? ['HK', '香港特別行政區', '香港特别行政区', 'Hong Kong SAR']
        : []),
    ].some((name) => name && aliases.has(cityKey(name)));
  });
  return { source: 'airports', ...(city && { city }), places };
}

const position = z.union([
  z.number(),
  z
    .string()
    .regex(/^-?\d+(?:\.\d+)?$/)
    .transform(Number),
]);
const label = text.max(240).optional();
const providerPlace = z.object({
  osm_type: z.enum(['node', 'way', 'relation']),
  osm_id: z.union([
    z.number().int().positive().transform(String),
    z.string().regex(/^[1-9]\d{0,17}$/),
  ]),
  name: text.max(500).optional(),
  display_name: text.max(1500),
  lat: position,
  lon: position,
  category: label,
  type: label,
  addresstype: label,
  address: z.object({
    city: label,
    town: label,
    village: label,
    municipality: label,
    state: label,
    country: label,
    country_code: z.string().regex(/^[a-z]{2}$/i),
    'ISO3166-2-lvl4': label,
  }),
  namedetails: z.record(z.string(), z.unknown()).nullish(),
});
function translatedNames(details: z.infer<typeof providerPlace>['namedetails']) {
  const names: Record<string, string> = {};
  for (const [key, tag] of [
    ['en', 'name:en'],
    ['jp', 'name:ja'],
    ['zh', 'name:zh-Hant'],
    ['zh-CN', 'name:zh-Hans'],
  ]) {
    const value = details?.[tag] ?? (key.startsWith('zh') ? details?.['name:zh'] : undefined);
    const parsed = text.max(500).safeParse(value);
    if (parsed.success) names[key] = parsed.data;
  }
  return names;
}

function inCityBounds(p: Pick<Location, 'lat' | 'lon'>, target: GazetteerCity, region?: string) {
  if (Math.abs(target.lat - p.lat) > 1 || Math.abs(target.lon - p.lon) > 1) return false;
  const home = regionAt(target.lat, target.lon)?.code;
  return !home || !region || home === region;
}

// In China JSONv2 sometimes flattens two city levels into address.city
// (e.g. 青羊區). Only recover an enclosing city from the exact hierarchy
// after the feature name. Never scan the name, street or other free text.
function parentCity(p: z.infer<typeof providerPlace>) {
  const { city, state, country_code } = p.address;
  if (!city || !state || country_code.toLowerCase() !== 'cn') return;
  const isCity = (c: GazetteerCity) => c.code === 'CN' && c.names.zh.endsWith('市');
  if (cityIndex.get(cityKey(city))?.some(isCity)) return;

  const parts = p.display_name.normalize('NFKC').split(',').slice(1).map(normalize);
  const i = parts.lastIndexOf(normalize(city));
  if (i < 0) return;
  const parent = parts[i + 1];
  // A directly administered municipality is itself the province-level unit.
  if (!parent || (parent !== normalize(state) && parts[i + 2] !== normalize(state))) return;
  const region = regionAt(p.lat, p.lon);
  if (!region || !Object.values(region.names).some((n) => cityKey(n) === cityKey(state))) return;
  if (cityIndex.get(cityKey(parent))?.some((c) => isCity(c) && inCityBounds(p, c, region.code)))
    return parent;
}

function matchesCity(p: Location, search: Prepared, addressCity?: string) {
  if (!search.city) return true;
  if (p.place?.countryCode === 'HK' && search.targets.some((t) => t.id === p.place?.city?.id))
    return true;
  const locality = p.picker?.city;
  const region = p.picker?.region;
  const matches = (value?: string) => !!value && search.aliases.has(cityKey(value));
  if (!matches(locality) && !matches(addressCity) && (locality || !matches(region))) return false;
  if (!search.targets.length) return true;
  const code = regionAt(p.lat, p.lon)?.code;
  return search.targets.some((t) => t.code === p.place?.countryCode && inCityBounds(p, t, code));
}

export function searchResults(raw: unknown, search: Prepared): SearchResults {
  if (!Array.isArray(raw) || raw.length > 32) throw Error('Invalid search response');
  const unique = new Map<string, Location>();
  let valid = 0;
  for (const item of raw) {
    const parsed = providerPlace.safeParse(item);
    if (!parsed.success) continue;
    const p = parsed.data,
      a = p.address;
    const names = translatedNames(p.namedetails);
    const original = text.max(500).safeParse(p.namedetails?.name).data ?? p.name;
    const name = names[search.locale] || p.name || original || p.display_name.split(',')[0].trim();
    const kind = p.type && p.type !== 'administrative' ? p.type : p.addresstype || 'poi';
    const city =
      parentCity(p) ||
      a.city ||
      a.town ||
      a.municipality ||
      a.village ||
      (['city', 'town', 'village', 'municipality'].includes(kind) ? name : undefined);
    const code = a['ISO3166-2-lvl4'];
    const osm = p.osm_type + ':' + p.osm_id;
    const point = locationSchema.safeParse({
      name,
      ...(Object.keys(names).length && { names }),
      display_name: p.display_name,
      lat: p.lat,
      lon: p.lon,
      ...(a.country && { country: a.country }),
      country_code: a.country_code.toUpperCase(),
      picker: {
        osm,
        kind,
        ...(p.category && { category: p.category }),
        ...(original && { original }),
        ...(city && { city }),
        ...(a.state && { region: a.state }),
        ...(code && /^[A-Z]{2}-[A-Z0-9]{1,5}$/.test(code) && { regionCode: code }),
      },
    });
    if (!point.success || !point.data.name) continue;
    valid++;
    if (unique.has(osm)) continue;
    // Neither picker should offer a branch whose coordinates contradict its
    // administrative metadata or would fail validation when the pick is saved.
    const { place } = placeMetadata(point.data);
    if (place && matchesCity({ ...point.data, place }, search, a.city)) unique.set(osm, point.data);
  }
  if (raw.length && !valid) throw Error('Invalid search results');
  return { ...(search.city && { city: search.city }), places: [...unique.values()].slice(0, 8) };
}
