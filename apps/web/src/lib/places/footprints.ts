import { validCoordinate, type MapPlace } from '@travel-budget/companion';
import { dateFromLocalDateKey, isPlannedTrip } from '../tripStatus';
import { cityForArea } from './cityAreas';
import { matchesAirport } from './airportNames';
import { placeLabel as label, placeSearchKey, traditionalPlaceName } from './labels';
import { findArea, knownArea, pickedAreaId } from './areaSearch';
import type { VisitedPlace, VisitRecord } from '../memberFootprints';
import type { TripWithMembers } from '@/types';
import type {
  CanonicalPlace,
  PlaceRef,
  PlaceReview,
  PlaceReviewInfo,
  PlaceType,
} from '@/types/common/location';

export type SortPlaces = 'recent' | 'days' | 'name';
export type PlaceFilter = 'all' | 'cities' | 'towns' | 'airports' | 'sights';
export type FootprintOptions = {
  today: string;
  locale: string;
  countries: Intl.DisplayNames | null;
  sort: SortPlaces;
  search: string;
  tripId: string;
  region?: string;
  filter: PlaceFilter;
};
export type Observation = Pick<VisitRecord, 'passage' | 'areaId'> & {
  tripId: string;
  source: 'day' | 'activity' | 'destination';
  dayNumber?: number;
  lat: number;
  lon: number;
  place: CanonicalPlace;
};
export function passageOf(record: Observation) {
  return record.passage ?? (record.place.type === 'airport' ? 'flight' : undefined);
}

// A city used only as a return-flight endpoint remains on the route. An
// explicitly selected airport day still has its own itinerary-day weight.
export function isArrivalDay(record: Observation) {
  return record.source === 'day' && record.passage === 'flight' && record.place.type !== 'airport';
}

function isDatedDay(record: Observation): record is Observation & { dayNumber: number } {
  return record.source === 'day' && Number.isInteger(record.dayNumber) && record.dayNumber! > 0;
}

/** Count a trip once at the displayed level. A real visit takes precedence
 * over a connection, and a connection over other flight-only evidence. */
export function tripKinds(records: Observation[]) {
  const kinds = new Map<string, 'visit' | 'transfer' | 'flight'>();
  for (const record of records) {
    const kind = passageOf(record) ?? 'visit';
    const previous = kinds.get(record.tripId);
    if (!previous || kind === 'visit' || (kind === 'transfer' && previous === 'flight')) {
      kinds.set(record.tripId, kind);
    }
  }
  return kinds;
}

export function tripCounts(pins: FootprintPin[]) {
  const counts = { visit: 0, transfer: 0, flight: 0 };
  for (const kind of tripKinds(pins.flatMap((p) => p.records)).values()) counts[kind]++;
  return counts;
}

// Reconcile the country row's flight-only subtotal before the type filter.
// A trip may have several airports, a flight home to a city, and a real
// stay in another country. Subtracting global totals would count it wrong.
function airportGaps(records: Observation[]) {
  const countries = new Map<string, Observation[]>();
  for (const record of records) {
    const code = record.place.countryCode;
    const group = countries.get(code);
    if (group) group.push(record);
    else countries.set(code, [record]);
  }
  const gaps = [];
  for (const [code, group] of countries) {
    const airports = new Set(group.filter((r) => r.place.type === 'airport').map((r) => r.tripId));
    let total = 0;
    let missing = 0;
    for (const [tripId, kind] of tripKinds(group)) {
      if (kind !== 'flight') continue;
      total++;
      if (!airports.has(tripId)) missing++;
    }
    if (missing) gaps.push({ code, total, matched: total - missing, missing });
  }
  return gaps;
}

export type ReviewItem = Pick<Observation, 'tripId' | 'dayNumber' | 'source' | 'areaId'> & {
  name: string;
  reason: PlaceReview;
  lat: number;
  lon: number;
  target?: string;
  info?: PlaceReviewInfo;
};
export type ReviewGroup = {
  key: string;
  tripId: string;
  name: string;
  items: ReviewItem[];
  recent: string;
  weight: number;
  pin?: MapPlace;
};
export type Stay = {
  tripId: string;
  place: CanonicalPlace;
  start: number;
  end: number;
  primary: boolean;
};
export type FootprintPin = MapPlace & {
  countryCode: string;
  city?: PlaceRef;
  admin1?: PlaceRef;
  level: CanonicalPlace['level'];
  records: Observation[];
  stays: Stay[];
  weight: number;
  recent: string;
};
export interface FootprintScope {
  places: FootprintPin[];
  airportGaps: ReturnType<typeof airportGaps>;
  trips: TripWithMembers[];
  missing: TripWithMembers[];
  review: ReviewItem[];
  reviewGroups: ReviewGroup[];
  cities: number;
  stays: number;
  days: number;
}
export type TripGroup = { planned: boolean; trips: TripWithMembers[]; matches: number };
export function regionLabel(code: string, names: Intl.DisplayNames | null) {
  if (!names || !/^[A-Z]{2}$/.test(code)) return code;
  const raw = names.of(code) ?? code;
  const traditional = traditionalPlaceName(raw);
  // ICU can return a simplified short name even for a Traditional Chinese
  // locale. Japanese and Simplified Chinese legitimately use 中国.
  const name =
    traditional !== raw && /^zh-(?:Hant|TW|HK|MO)(?:-|$)/i.test(names.resolvedOptions().locale)
      ? traditional
      : raw;
  // Some ICU versions return the long SAR form even with style: short.
  // Keep the country heading, the index and the reference labels identical.
  if (code === 'HK') {
    if (name.includes('香港')) return '香港';
    if (name.includes('Hong Kong')) return 'Hong Kong';
  }
  if (code === 'MO') {
    const title = name.match(/澳門|澳门|マカオ/)?.[0];
    if (title) return title;
    if (/Macao|Macau/.test(name)) return 'Macau';
  }
  // WebKit's zh-TW short form can differ from the city index and other engines.
  return code === 'CN' && name === '中國大陸' ? '中國' : name;
}
export { label };
export function kindFilter(type: PlaceType): PlaceFilter {
  if (type === 'airport') return 'airports';
  if (type === 'town' || type === 'district') return 'towns';
  if (type === 'water' || type === 'attraction' || type === 'poi') return 'sights';
  return 'cities';
}

/** Consecutive days per *trip and identity*. Destination and activity evidence
 * can annotate a stay but never create one or add heat. Coordinates only tell
 * which already-matched stay used the original destination pick. */
export function staySegments(records: Observation[]) {
  const stays: Stay[] = [];
  const primary = records.find((r) => r.source === 'destination');
  const days = records
    .filter(isDatedDay)
    .filter((r) => !isArrivalDay(r))
    .sort((a, b) => a.dayNumber - b.dayNumber);
  for (const day of days) {
    const n = day.dayNumber;
    const last = stays.at(-1);
    const matches = day.lat === primary?.lat && day.lon === primary.lon;
    if (last && n <= last.end + 1) {
      last.end = n;
      last.primary ||= matches;
    } else stays.push({ tripId: day.tripId, place: day.place, start: n, end: n, primary: matches });
  }
  if (primary && stays.length === 1) stays[0].primary = true;
  return stays;
}

function collect(trips: TripWithMembers[], rows: VisitedPlace[]) {
  const members = new Set(trips.map((t) => t.id));
  const records: Observation[] = [];
  const review: ReviewItem[] = [];
  for (const trip of trips) {
    const p = trip.destination_location;
    if (!p) continue;
    const areaId = pickedAreaId(p, p.place?.countryCode ?? p.reviewInfo?.countryCode);
    if (p.place && validCoordinate(p))
      records.push({
        tripId: trip.id,
        source: 'destination',
        areaId,
        lat: p.lat,
        lon: p.lon,
        place: p.place,
      });
    else
      review.push({
        tripId: trip.id,
        name: typeof p.name === 'string' ? p.name : '',
        source: 'destination',
        areaId,
        lat: p.lat,
        lon: p.lon,
        target: 'destination',
        info: p.reviewInfo,
        reason: p.placeReview ?? 'unresolved',
      });
  }
  for (const row of rows) {
    // A list refresh can remove membership before its layer refresh finishes.
    // A grouped label may have come from any member, so discard the entire stale row.
    if (!row.tripIds?.length || !row.tripIds.every((id) => members.has(id))) continue;
    for (const evidence of row.records) {
      if (!members.has(evidence.tripId)) continue;
      if (row.place && validCoordinate(evidence)) records.push({ ...evidence, place: row.place });
      else
        review.push({
          ...evidence,
          lat: row.lat,
          lon: row.lon,
          name: typeof row.name === 'string' ? row.name : '',
          target: row.reviewTarget,
          info: row.reviewInfo,
          reason: row.placeReview ?? 'unresolved',
        });
    }
  }
  // MongoDB groups do not preserve the itinerary order. Keep each trip's
  // daily stops in sequence, including the first anchor of a regional pin.
  const byDay = (a: Observation | ReviewItem, b: Observation | ReviewItem) =>
    a.tripId.localeCompare(b.tripId) ||
    (a.dayNumber ?? 0) - (b.dayNumber ?? 0) ||
    Number(a.source === 'activity') - Number(b.source === 'activity');
  records.sort((a, b) => byDay(a, b) || a.place.id.localeCompare(b.place.id));
  review.sort(byDay);
  return { records, review };
}

export function areaLabel(record: Observation, locale: string) {
  const area = knownArea(record.place.id) ?? knownArea(record.areaId);
  if (!area || area.id === record.place.id) return;
  const name = label(area, locale);
  if (!placeSearchKey(label(record.place, locale)).includes(placeSearchKey(name))) return name;
}

function matchesQuery(place: CanonicalPlace, query: string, areaQuery?: string, areaId?: string) {
  const area = knownArea(place.id) ?? knownArea(areaId);
  return (
    (!!areaQuery && area?.id === areaQuery) ||
    matchesAirport(place.id, query) ||
    [place, place.admin1, place.city, area].some(
      (ref) =>
        ref &&
        [ref.name, ...Object.values(ref.names)].some((n) => n && placeSearchKey(n).includes(query))
    )
  );
}
export function footprintOrder(options: Pick<FootprintOptions, 'sort' | 'locale'>) {
  const collator = new Intl.Collator(
    options.locale === 'jp' ? 'ja' : options.locale === 'zh' ? 'zh-TW' : options.locale,
    { numeric: true }
  );
  type Ranked = Pick<FootprintPin, 'key' | 'name' | 'weight' | 'recent'>;
  return (a: Ranked, b: Ranked) =>
    (options.sort === 'days'
      ? b.weight - a.weight
      : options.sort === 'recent'
        ? b.recent.localeCompare(a.recent) || b.weight - a.weight
        : 0) ||
    collator.compare(a.name, b.name) ||
    a.key.localeCompare(b.key);
}
// Repeated occurrences of the *same original pick* are one review decision
// per trip. A review marker is never a city, a stay, a heat weight or a route.
function reviewGroups(
  items: ReviewItem[],
  lookup: Map<string, TripWithMembers>,
  options: FootprintOptions,
  planned: boolean
) {
  const groups = new Map<string, ReviewGroup>();
  for (const [index, item] of items.entries()) {
    const key = 'review/' + item.tripId + '/' + (item.info?.fingerprint ?? String(index));
    let group = groups.get(key);
    if (!group) {
      const trip = lookup.get(item.tripId)!;
      const name = label(item, options.locale);
      group = {
        key,
        name,
        tripId: item.tripId,
        items: [],
        weight: 0,
        recent: trip.start_date || trip.end_date || '',
        ...(validCoordinate(item) && {
          pin: {
            key,
            name,
            tripIds: [item.tripId],
            planned,
            lat: item.lat,
            lon: item.lon,
            countryCode: item.info?.countryCode,
          },
        }),
      };
      groups.set(key, group);
    }
    group.items.push(item);
    if (item.source === 'day') group.weight++;
  }
  // With the same trip date retain source/day order within the trip.
  return [...groups.values()].sort(
    options.sort === 'recent'
      ? (a, b) => b.recent.localeCompare(a.recent) || a.tripId.localeCompare(b.tripId)
      : footprintOrder(options)
  );
}
function total(
  places: FootprintPin[],
  trips: TripWithMembers[],
  reviewGroups: ReviewGroup[],
  linked: Set<string>,
  gaps: FootprintScope['airportGaps']
): FootprintScope {
  return {
    places,
    airportGaps: gaps,
    trips,
    review: reviewGroups.flatMap((g) => g.items),
    reviewGroups,
    missing: trips.filter((t) => !linked.has(t.id)),
    cities: new Set(places.flatMap((p) => (p.tripIds.length && p.city ? [p.city.id] : []))).size,
    days: places.reduce((n, p) => n + p.weight, 0),
    stays: places.reduce((n, p) => n + p.stays.length, 0),
  };
}

/** Single member aggregation for the rail, pins, heat, country layer and title.
 * Never derive an identity from a label, a date, a trip or a bucketed position. */
export function footprints(
  trips: TripWithMembers[],
  rows: VisitedPlace[],
  options: FootprintOptions
) {
  const today = dateFromLocalDateKey(options.today) ?? undefined;
  const lookup = new Map(trips.map((t) => [t.id, t]));
  const planned = new Set(
    trips.filter((t) => isPlannedTrip(t.start_date, t.end_date, today)).map((t) => t.id)
  );
  const { records, review } = collect(trips, rows);
  const linked = new Set([...records, ...review].map((r) => r.tripId));
  const query = placeSearchKey(options.search.trim());
  const areaQuery = findArea(query)?.id;
  const regionMatches = (code?: string) =>
    !!code && placeSearchKey(regionLabel(code, options.countries)).includes(query);
  const matchTrip = (id: string) => !options.tripId || id === options.tripId;
  const named = (id: string) => !query || placeSearchKey(lookup.get(id)!.name).includes(query);
  const conditions = options.filter !== 'all' || !!options.region || !!query;
  const matching = records.filter(
    (r) =>
      matchTrip(r.tripId) &&
      (!options.region || options.region === r.place.countryCode) &&
      (named(r.tripId) ||
        matchesQuery(r.place, query, areaQuery, r.areaId) ||
        regionMatches(r.place.countryCode))
  );
  const chosen =
    options.filter === 'all'
      ? matching
      : matching.filter((r) => kindFilter(r.place.type) === options.filter);
  const pending = review.filter(
    (r) =>
      matchTrip(r.tripId) &&
      (!options.region || options.region === r.info?.countryCode) &&
      (options.filter === 'all' || (r.info?.type && kindFilter(r.info.type) === options.filter)) &&
      (named(r.tripId) ||
        placeSearchKey(r.name).includes(query) ||
        (!!areaQuery && r.areaId === areaQuery) ||
        r.info?.choices.some((choice) => matchesQuery(choice, query, areaQuery)) ||
        regionMatches(r.info?.countryCode))
  );
  const hits = new Set([...chosen, ...pending].map((r) => r.tripId));
  const scope = trips.filter(
    (t) =>
      matchTrip(t.id) &&
      (!conditions ||
        hits.has(t.id) ||
        (!options.region && options.filter === 'all' && named(t.id)))
  );
  // A transfer or attraction on its own is not evidence of a city stay.
  // When the city itself is present, nest the POI under that same pin.
  const cities = new Map<string, PlaceRef>();
  for (const record of chosen) {
    if (passageOf(record)) continue;
    const { place, tripId } = record;
    const city =
      place.level === 'city' ? place : place.level === 'locality' ? place.city : undefined;
    if (city) cities.set(String(planned.has(tripId)) + city.id, city);
  }
  const groups = new Map<string, FootprintPin>();
  const visits = new Map<FootprintPin, Map<string, Observation[]>>();
  for (const r of chosen) {
    const { place, tripId } = r;
    const future = planned.has(tripId);
    const country = place.countryCode;
    const admin1 = place.level === 'admin1' ? place : place.admin1;
    // A confirmed pin may have an administrative parent only. Roll it
    // into an existing city solely for a known city/area equivalence.
    const areaCity = cityForArea.get(admin1?.id ?? 'country:' + country);
    const parent = place.level === 'city' ? place.id : (place.city?.id ?? areaCity);
    const city = parent ? cities.get(String(future) + parent) : undefined;
    // Locations with no verified city roll up to their province/region. No
    // fictional nearest city and no stand-alone per-day or airport pin by default.
    // A named cross-province water body has no single provincial parent.
    // Keep its own identity under the country instead of naming it "Japan".
    const anchor =
      options.filter !== 'all'
        ? place
        : (city ??
          (place.level === 'city' && place.id !== areaCity ? place : undefined) ??
          admin1 ??
          (place.type === 'water' ? place : undefined));
    const key = (future ? 'plan/' : 'past/') + (anchor?.id ?? 'country:' + country);
    let group = groups.get(key);
    if (!group) {
      group = {
        key,
        planned: future,
        lat: r.lat,
        lon: r.lon,
        countryCode: country,
        name: anchor ? label(anchor, options.locale) : regionLabel(country, options.countries),
        level: anchor === place ? place.level : city ? 'city' : admin1 ? 'admin1' : 'country',
        admin1,
        city,
        weight: 0,
        recent: '',
        tripIds: [],
        records: [],
        stays: [],
      };
      groups.set(key, group);
      visits.set(group, new Map());
    }
    group.records.push(r);
    const bucket = visits.get(group)!;
    const visit = tripId + '/' + place.id;
    const list = bucket.get(visit) ?? [];
    list.push(r);
    bucket.set(visit, list);
  }
  for (const [group, byVisit] of visits) {
    // tripIds drives the marker multiplier. Keep all links in records, but
    // don't move a visit's anchor or last-visited date to a later flight.
    const actual = group.records.filter((r) => !passageOf(r));
    group.tripIds = [...new Set(actual.map((r) => r.tripId))];
    const ranked = actual.length ? actual : group.records;
    const direct = ranked.filter((r) => group.key.endsWith('/' + r.place.id));
    const anchor = direct.find((r) => r.source === 'destination') ?? direct[0] ?? ranked[0];
    group.lat = anchor.lat;
    group.lon = anchor.lon;
    for (const record of ranked) {
      const trip = lookup.get(record.tripId)!;
      const date = trip.start_date || trip.end_date || '';
      if (date > group.recent) group.recent = date;
    }
    group.stays = [...byVisit.values()].flatMap(staySegments);
    group.weight = group.stays.reduce((n, s) => n + s.end - s.start + 1, 0);
  }
  const all = [...groups.values()].sort(footprintOrder(options));
  const forStatus = (future: boolean) =>
    total(
      all.filter((p) => p.planned === future),
      scope.filter((tr) => planned.has(tr.id) === future),
      reviewGroups(
        pending.filter((p) => planned.has(p.tripId) === future),
        lookup,
        options,
        future
      ),
      linked,
      options.filter === 'airports'
        ? airportGaps(matching.filter((r) => planned.has(r.tripId) === future))
        : []
    );
  const past = forStatus(false),
    plans = forStatus(true);
  // Keep the selector available across both tabs, but reconcile counts only
  // against trips that match the current search, region, type and selection.
  const tripGroups: TripGroup[] = [
    { planned: false, trips: trips.filter((t) => !planned.has(t.id)), matches: past.trips.length },
    { planned: true, trips: trips.filter((t) => planned.has(t.id)), matches: plans.trips.length },
  ];
  const countryPins = all.filter((p) => p.tripIds.length);
  const visitedCountries = new Set(countryPins.filter((p) => !p.planned).map((p) => p.countryCode));
  const plannedCountries = new Set(
    countryPins
      .filter((p) => p.planned && !visitedCountries.has(p.countryCode))
      .map((p) => p.countryCode)
  );
  const countries = [...visitedCountries, ...plannedCountries]
    .map((code) => {
      const planned = plannedCountries.has(code);
      const pins = (planned ? plans : past).places.filter((p) => p.countryCode === code);
      // A return plan is selectable, but must not light up the same country twice.
      const returns = planned ? [] : countryPins.filter((p) => p.planned && p.countryCode === code);
      return {
        code,
        planned,
        returnKeys: returns.map((pin) => pin.key),
        returnTrips: new Set(returns.flatMap((pin) => pin.tripIds)).size,
        keys: pins.filter((p) => p.tripIds.length).map((p) => p.key),
        visits: planned ? 0 : pins.reduce((sum, p) => sum + p.weight, 0),
      };
    })
    .sort((a, b) => Number(a.planned) - Number(b.planned) || b.visits - a.visits);
  const regions = [
    ...new Set([
      ...records.map((r) => r.place.countryCode),
      ...review.flatMap((r) => (r.info?.countryCode ? [r.info.countryCode] : [])),
    ]),
  ];
  return {
    past,
    plans,
    tripGroups,
    all,
    countryPins,
    visitedCountries,
    plannedCountries,
    countries,
    records,
    regions,
  };
}
