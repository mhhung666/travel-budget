import { mongo } from 'mongoose';
import {
  buildItineraryDayDateMap,
  itineraryCoordinates,
  type PhotoItineraryDay,
} from '@/lib/photoItinerary';

/** Recompute auto links in the caller's transaction; preserve manual choices and own GPS. */
export async function rebindAutoPhotosInTransaction(
  db: mongo.Db,
  session: mongo.ClientSession,
  trip: mongo.ObjectId,
  parent: { startDate?: Date | null; endDate?: Date | null },
  now: Date,
  options: () => mongo.FindOptions = () => ({ session })
): Promise<void> {
  const remaining = await db
    .collection('itinerarydays')
    .find({ trip }, { ...options(), projection: { dayNumber: 1, location: 1 } })
    .sort({ dayNumber: 1 })
    .toArray();
  const byDate = buildItineraryDayDateMap(
    parent.startDate,
    parent.endDate,
    remaining as unknown as PhotoItineraryDay[]
  );
  const photos = await db
    .collection('photos')
    .find(
      { trip, itineraryDaySource: 'auto' },
      { ...options(), projection: { takenLocalDate: 1, location: 1 } }
    )
    .toArray();
  const photoUpdates = photos.map((photo) => {
    const target = photo.takenLocalDate ? byDate.get(photo.takenLocalDate) : undefined;
    const set: Record<string, unknown> = { itineraryDay: target?._id ?? null };
    if (!photo.location || photo.location.source === 'itinerary') {
      set.location = itineraryCoordinates(target?.location);
    }
    return {
      updateOne: {
        filter: { _id: photo._id, trip, itineraryDaySource: 'auto' },
        update: { $set: set, $max: { updatedAt: now } },
      },
    };
  });
  if (photoUpdates.length)
    await db.collection('photos').bulkWrite(photoUpdates, { ...options(), ordered: true });
}

/** A day can supply missing coordinates but never replace EXIF or a manual pin. */
export function borrowedPhotoChange(source: PhotoItineraryDay['location']) {
  const location = itineraryCoordinates(source);
  const borrowed = { 'location.source': 'itinerary' as const };
  const match = location ? { $or: [borrowed, { location: null }] } : borrowed;
  return { match, location };
}

export async function syncDayPhotoLocations(
  db: mongo.Db,
  trip: mongo.ObjectId,
  itineraryDay: mongo.ObjectId,
  source: PhotoItineraryDay['location'],
  options: mongo.UpdateOptions
) {
  const { match, location } = borrowedPhotoChange(source);
  await db
    .collection('photos')
    .updateMany(
      { trip, itineraryDay, ...match },
      { $set: { location }, $max: { updatedAt: new Date() } },
      options
    );
}
