// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { mongo } from 'mongoose';
import { it, expect } from 'vitest';
import { up, down } from '../../migrations/20270101011000-canonical-places.js';
import { resolveLocation } from '@/lib/places/resolve';

const uri = process.env.MONGODB_MEMBER_TEST_URI;
const optIn = process.env.MONGODB_MEMBER_TEST_ALLOW_WRITES === '1';
if ((uri || optIn) && !(uri && optIn)) throw Error('Owned test URI and opt-in required');
it.skipIf(!uri || !optIn)(
  'backfills exactly once, preserves raw records and only undoes untouched annotations',
  async () => {
    const connection = await mongo.MongoClient.connect(uri!);
    const db = connection.db('tb_place_' + randomUUID().replaceAll('-', ''));
    let owned = false;
    try {
      expect(await db.listCollections().toArray()).toHaveLength(0);
      owned = true;
      const destination = {
        name: '曼谷',
        display_name: '曼谷, 泰國',
        country_code: 'TH',
        lat: 13.71,
        lon: 100.5,
      };
      const location = { ...destination, name: 'Bangkok', lat: 13.78 };
      const bad = { ...location, lat: 40, lon: 10 };
      const trip = (await db.collection('trips').insertOne({ destinationLocation: destination }))
        .insertedId;
      const row = {
        trip,
        dayNumber: 2,
        revision: 14,
        location,
        activities: [
          { title: 'text', locationName: 'Bangkok' },
          { title: 'conflict', location: bad },
          {
            title: 'airport',
            location: { ...location, name: '素万那普国际机场', lat: 13.69, lon: 100.75 },
          },
        ],
      };
      const days = db.collection('itinerarydays');
      const { _id } = await days.insertOne(row).then(({ insertedId }) => ({ _id: insertedId }));
      await days.insertOne({ trip, dayNumber: 3, location: null, activities: [] });
      expect(await up(db)).toMatchObject({ resolved: 3, review: 1 });
      const annotated = await days.findOne({ _id });
      expect(annotated).toMatchObject({
        revision: 14,
        location: {
          ...location,
          place: {
            id: (await db.collection('trips').findOne({ _id: trip }))!.destinationLocation.place.id,
          },
        },
        activities: [
          row.activities[0],
          { location: { ...bad, placeReview: 'conflict' } },
          { location: { place: { type: 'airport', name: '素萬那普國際機場' } } },
        ],
      });
      expect(await up(db)).toMatchObject({ resolved: 0, review: 0 });
      expect(await days.findOne({ _id })).toEqual(annotated);
      expect(await down(db)).toMatchObject({ reverted: 4 });
      expect(await down(db)).toMatchObject({ reverted: 0 });
      expect(await days.findOne({ _id })).toEqual({ ...row, _id });
      expect((await db.collection('trips').findOne({ _id: trip }))?.destinationLocation).toEqual(
        destination
      );
      await up(db);
      const newer = resolveLocation({ ...location, lat: 13.752 });
      await days.updateOne({ _id }, { $set: { location: newer } });
      expect(await down(db)).toMatchObject({ reverted: 3 });
      expect((await days.findOne({ _id }))?.location).toEqual(newer);
    } finally {
      if (owned) await db.dropDatabase();
      await connection.close();
    }
  }
);
