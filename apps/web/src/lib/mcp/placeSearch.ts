import { randomBytes } from 'node:crypto';
import type { mongo } from 'mongoose';
import { z } from 'zod';
import { idSchema } from '@travel-budget/contracts';
import { placeSearchInput } from '@/lib/places/placeSearch';
import { searchPlaces } from '@/lib/places/searchService';
import { isLegType } from '@/lib/places/transport';
import { resolveLocation } from '@/lib/places/resolve';
import { selectedAirport } from '@/lib/places/airportCatalogue';
import { placeLabel } from '@/lib/places/labels';
import { locationSchema } from '@/lib/validation';
import type { Location } from '@/types/common/location';
import type { OAuthGrant } from './access';
import { hash } from './oauth/config';
import { canReadItineraryDetails } from './oauth/grants';

const selectionId = z.string().regex(/^pick_[\w-]{24}$/);
export const activityPlace = z.strictObject({
  id: selectionId.describe(
    'Use the exact pick_ ID from search_itinerary_places for this trip and connection. Never use day.place IDs, addresses or coordinates.'
  ),
  branchConfirmed: z
    .literal(true)
    .optional()
    .describe(
      'Only after the user chose this branch among multiple matches. Otherwise use a draft.'
    ),
});
export const departurePlace = activityPlace.describe(
  'Departure pick_ ID for one flight or ground_transport leg. Also supply its arrival in place. Use separate activities for connections.'
);
type PlacePick = z.infer<typeof activityPlace>;
export function validPlacePair(activity: {
  type?: string;
  place?: PlacePick | null;
  fromPlace?: PlacePick;
  locationName?: string | null;
}) {
  const { place, fromPlace, locationName, type } = activity;
  if (place !== undefined && locationName !== undefined) return false;
  return (
    !fromPlace || (!!place && place.id !== fromPlace.id && (type === undefined || isLegType(type)))
  );
}

export const searchItineraryPlacesInput = placeSearchInput.extend({
  tripId: idSchema.toLowerCase(),
  userInitiated: z
    .literal(true)
    .describe(
      'The user explicitly requested this single venue search. Never call automatically, in bulk or while typing.'
    ),
});
const attribution = '© OpenStreetMap contributors · https://www.openstreetmap.org/copyright';
const candidate = z.strictObject({
  id: selectionId,
  name: z.string(),
  kind: z.string(),
  address: z.string(),
  city: z.string().optional(),
  region: z.string().optional(),
  countryCode: z.string(),
});
export const searchItineraryPlacesResult = z.strictObject({
  places: z.array(candidate).max(8),
  city: z.string().optional(),
  needsChoice: z.boolean(),
  expiresAt: z.iso.datetime().nullable(),
  attribution: z.string(),
});

export type SelectedPoint = { id: string; location: Location };
export type PointPreview = { name: string; city?: string; address: string };
export function pointPreviews(points: SelectedPoint[] = []): Record<string, PointPreview> {
  return Object.fromEntries(
    points.map(({ id, location }) => [
      id,
      {
        name: location.name,
        city: location.picker?.city ?? location.place?.city?.name,
        address: location.display_name,
      },
    ])
  );
}

export const pointIndex = (points: SelectedPoint[] = []) =>
  new Map(points.map(({ id, location }) => [id, location]));

type Choice = {
  _id: string;
  binding: string;
  expiresAt: Date;
  location: Location;
  needsChoice: boolean;
};
type Identity = Pick<OAuthGrant, 'actorId' | 'clientId' | 'grantId'> & { tripId: string };
const binding = ({ actorId, clientId, grantId, tripId }: Identity) =>
  hash(JSON.stringify([actorId, clientId, grantId, tripId]));
const choices = (db: mongo.Db) => db.collection<Choice>('placesearches');

export async function searchItineraryPlaces(
  db: mongo.Db,
  grant: OAuthGrant,
  input: z.infer<typeof searchItineraryPlacesInput>
) {
  const { tripId, query, city, locale } = input;
  const permitted = () => canReadItineraryDetails(db, grant, tripId, ['itinerary:places:write']);
  if (!(await permitted())) return { error: 'NOT_FOUND' } as const;
  const result = await searchPlaces(db, grant.actorId, { query, city, locale });
  if ('error' in result) return result;
  // Only the public venue query was shared. These opaque IDs are private to
  // one trip and OAuth grant and are never reused by the shared search cache.
  if (!(await permitted())) return { error: 'NOT_FOUND' } as const;
  const expiresAt = new Date(Date.now() + 15 * 60_000);
  const owner = binding({ ...grant, tripId });
  const needsChoice = result.places.length > 1;
  const records = result.places.map((location) => ({
    _id: 'pick_' + randomBytes(18).toString('base64url'),
    binding: owner,
    expiresAt,
    location,
    needsChoice,
  }));
  if (records.length) await choices(db).insertMany(records);
  return searchItineraryPlacesResult.parse({
    city: result.city,
    needsChoice,
    expiresAt: records.length ? expiresAt.toISOString() : null,
    attribution: result.source === 'airports' ? 'Travel Budget · Airport directory' : attribution,
    places: records.map(({ _id, location: p }) => {
      const place = resolveLocation(p)?.place;
      const corrected = place && place.countryCode !== p.country_code;
      return {
        id: _id,
        name: p.name,
        kind: place?.type === 'airport' ? 'airport' : p.picker?.kind,
        address: p.display_name,
        city: place?.city ? placeLabel(place.city, locale) : p.picker?.city,
        region: place?.admin1
          ? placeLabel(place.admin1, locale)
          : corrected
            ? undefined
            : p.picker?.region,
        countryCode: place?.countryCode ?? p.country_code,
      };
    }),
  });
}

// Snapshot only the selected public records, after the idempotency lookup.
// Reviews may outlive the search. They never re-query a provider or accept a
// replacement location from form data. Roles and grant are rechecked on apply.
export async function loadSelections(
  db: mongo.Db,
  ref: Identity,
  requested: z.infer<typeof activityPlace>[],
  direct: boolean
) {
  if (!requested.length) return { points: [] as SelectedPoint[] };
  const ids = [...new Set(requested.map((p) => p.id))];
  const found = await choices(db)
    .find(
      { _id: { $in: ids }, binding: binding(ref), expiresAt: { $gt: new Date() } },
      { projection: { location: 1, needsChoice: 1 } }
    )
    .toArray();
  if (found.length !== ids.length) return { error: 'PLACE_SELECTION_EXPIRED' } as const;
  const points: SelectedPoint[] = [];
  for (const record of found) {
    if (
      direct &&
      record.needsChoice &&
      requested.some((p) => p.id === record._id && !p.branchConfirmed)
    )
      return { error: 'PLACE_CHOICE_REQUIRED' } as const;
    const raw = locationSchema.safeParse(record.location);
    const location =
      raw.success && (raw.data.picker ? resolveLocation(raw.data) : selectedAirport(raw.data));
    if (!location || !location.place) return { error: 'PLACE_SELECTION_EXPIRED' } as const;
    points.push({ id: record._id, location });
  }
  return { points };
}
