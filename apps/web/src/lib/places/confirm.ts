import { mongo } from 'mongoose';
import type { Location } from '@/types';
import type { ConfirmMapPlacesInput } from '@/lib/validation';
import { TripWriteError, withTripWriteInDatabase } from '@/lib/tripWriteTransaction';
import { memberPlace } from './project';

type Selection = ConfirmMapPlacesInput['selections'][number];
type Day = {
  trip: mongo.ObjectId;
  revision?: number;
  updatedAt?: Date;
  location?: Location;
  activities?: { location?: Location }[];
};

function confirm(point: Location | undefined, selection: Selection) {
  if (!point) throw new TripWriteError('CONFLICT');
  const current = memberPlace(point);
  if (!current.placeReview || current.reviewInfo.fingerprint !== selection.fingerprint)
    throw new TripWriteError('CONFLICT');
  const place = current.reviewInfo.choices.find((p) => p.id === selection.placeId);
  if (!place) throw new TripWriteError('VALIDATION_ERROR');
  return place;
}

// Change annotations only: the original coordinates, photo links and full
// provider data stay intact. A later migration rollback must respect the edit.
function annotate(
  set: mongo.Document,
  unset: mongo.Document,
  path: string,
  point: Location | undefined,
  selection: Selection
) {
  set[path + '.place'] = confirm(point, selection);
  for (const field of ['placeReview', 'placeBackfill', 'placeReconciliation'])
    unset[path + '.' + field] = '';
}

export async function confirmTripPlaces(
  db: mongo.Db,
  actor: string,
  tripId: string,
  selections: Selection[]
) {
  const trip = new mongo.ObjectId(tripId);
  const destination = selections.find((s) => s.target === 'destination');
  const byDay = new Map<string, Selection[]>();
  for (const item of selections) {
    if (item === destination) continue;
    const [id] = item.target.split(':');
    const items = byDay.get(id) ?? [];
    items.push(item);
    byDay.set(id, items);
  }
  return withTripWriteInDatabase(
    db,
    tripId,
    actor,
    async (_, options) => {
      if (destination) {
        const trips = db.collection('trips');
        const parent = await trips.findOne(
          { _id: trip },
          {
            ...options(),
            projection: { destinationLocation: 1 },
          }
        );
        const $set = {},
          $unset = {};
        annotate($set, $unset, 'destinationLocation', parent?.destinationLocation, destination);
        await trips.updateOne({ _id: trip }, { $set, $unset }, options());
      }
      if (byDay.size) {
        const days = db.collection<Day>('itinerarydays');
        const rows = await days
          .find(
            {
              trip,
              _id: { $in: [...byDay.keys()].map((id) => new mongo.ObjectId(id)) },
            },
            {
              ...options(),
              projection: { location: 1, revision: 1, updatedAt: 1, 'activities.location': 1 },
            }
          )
          .toArray();
        if (rows.length !== byDay.size) throw new TripWriteError('CONFLICT');
        const writes = rows.map((day) => {
          const $set = {},
            $unset = {};
          const $inc: Record<string, number> = { revision: 1 };
          for (const selection of byDay.get(String(day._id))!) {
            // Array positions are usable only within the exact reviewed revision.
            const [, revision, position] = selection.target.split(':');
            const index = Number(position) - 1;
            if ((day.revision ?? 0) !== Number(revision)) throw new TripWriteError('CONFLICT');
            if (index < 0) annotate($set, $unset, 'location', day.location, selection);
            else {
              const path = 'activities.' + index;
              annotate(
                $set,
                $unset,
                path + '.location',
                day.activities?.[index]?.location,
                selection
              );
              $inc[path + '.revision'] = 1;
            }
          }
          const updatedAt = new Date(Math.max(Date.now(), (day.updatedAt?.getTime() ?? 0) + 1));
          return {
            updateOne: {
              filter: { _id: day._id, trip, revision: day.revision ?? { $exists: false } },
              update: { $set, $unset, $inc, $max: { updatedAt } },
            },
          };
        });
        const result = await days.bulkWrite(writes, options());
        if (result.matchedCount !== writes.length) throw new TripWriteError('CONFLICT');
      }
      return { confirmed: selections.length };
    },
    'admin'
  );
}
