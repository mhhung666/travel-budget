import { placeSearchKey } from './labels.ts';
import { landmarks } from './landmarks.ts';

// Only the small, curated aliases belong in the member map. Coordinates for
// new picks come from the server's airport directory, never these bounds.
const airportLandmarks = landmarks.filter((l) => l.type === 'airport');
type Airfield = (typeof airportLandmarks)[number];
const byName = new Map<string, Airfield | null>();
for (const port of airportLandmarks) {
  const code = port.id.slice(5).toLowerCase();
  for (const name of [...Object.values(port.names), ...port.aliases]) {
    const key = placeSearchKey(name);
    // Accept a redundant code only if it agrees with this exact airport.
    for (const term of key === code ? [key] : [key, key + code, code + key]) {
      byName.set(term, byName.has(term) && byName.get(term) !== port ? null : port);
    }
  }
}

const terminal =
  /(?:t[1-9]|terminal[1-9]|第?[1-9一二三四五六七八九](?:號|号)?(?:航廈|航站樓|ターミナル))$/u;

export function numberedTerminal(name: string) {
  return placeSearchKey(name).match(terminal)?.index === 0;
}

/** No substring or city-only match. A terminal suffix still needs a full
 * airfield name or code. Stations, restaurants and hotels stay independent. */
export function namedAirport(name: string) {
  const key = placeSearchKey(name);
  return byName.get(key.replace(terminal, '')) ?? undefined;
}

// Osaka without an airfield qualifier must never resolve to a single
// endpoint. Only a picker can present both options for the user to choose.
export function airportChoices(query: string) {
  const exact = namedAirport(query);
  if (exact) return [exact];
  if (['大阪機場', '大阪空港', 'osakaairport'].includes(placeSearchKey(query)))
    return [namedAirport('KIX')!, namedAirport('ITM')!];
}

/** Localized names supplement the English flight log directory. Partial
 * terms are for interactive filtering only, never for resolving a pick. */
export function matchingAirportCodes(query: string) {
  const key = placeSearchKey(query);
  const ports =
    airportChoices(query) ??
    (/\p{Script=Han}/u.test(key)
      ? airportLandmarks.filter((port) =>
          [...Object.values(port.names), ...port.aliases].some((name) =>
            placeSearchKey(name).includes(key)
          )
        )
      : []);
  return new Set(ports.map((p) => p.id.slice(5)));
}

export function matchesAirport(id: string, query: string) {
  return (
    id.startsWith('iata:') &&
    (id.slice(5).toLowerCase().includes(query) || namedAirport(query)?.id === id)
  );
}
