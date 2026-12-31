// Keep the original coordinates, provider labels, and free text verbatim. Only
// attach an identity when there is evidence. Never geocode members' data online.
import { placeMetadata } from '../src/lib/places/resolve.ts';

async function migrate(db, rollback) {
  const stats = { resolved: 0, review: 0, reverted: 0 };
  for (const [collection, field] of [
    ['trips', 'destinationLocation'],
    ['itinerarydays', 'location'],
  ]) {
    const table = db.collection(collection);
    const days = collection === 'itinerarydays';
    const projection = { [field]: 1, ...(days ? { 'activities.location': 1 } : {}) };
    const cursor = table.find({}, { projection }).batchSize(200);
    let writes = [];
    async function flush() {
      if (!writes.length) return;
      const result = await table.bulkWrite(writes, { ordered: false });
      if (result.matchedCount !== writes.length) {
        throw new Error('Locations changed during the backfill. Run this migration again.');
      }
      writes = [];
    }
    for await (const row of cursor) {
      function visit(path, point) {
        if (!point || typeof point !== 'object' || Array.isArray(point)) return;
        const filter = { _id: row._id, [path]: { $eq: point } };
        if (rollback) {
          if (point.placeBackfill !== '20270101011000') return;
          const $unset = {
            [path + '.placeBackfill']: '',
            [path + '.place']: '',
            [path + '.placeReview']: '',
          };
          writes.push({ updateOne: { filter, update: { $unset } } });
          stats.reverted++;
        } else {
          if (point.place || point.placeReview) return;
          const metadata = placeMetadata(point);
          const $set = { [path + '.placeBackfill']: '20270101011000' };
          for (const [key, value] of Object.entries(metadata)) $set[path + '.' + key] = value;
          writes.push({ updateOne: { filter, update: { $set } } });
          stats[metadata.place ? 'resolved' : 'review']++;
        }
      }
      visit(field, row[field]);
      if (days && Array.isArray(row.activities)) {
        row.activities.forEach((item, index) =>
          visit('activities.' + index + '.location', item?.location)
        );
      }
      if (writes.length >= 200) await flush();
    }
    await flush();
  }
  process.stdout.write('[canonical-places] ' + JSON.stringify(stats) + '\n');
  return stats;
}
export async function up(db) {
  return migrate(db, false);
}
export async function down(db) {
  return migrate(db, true);
}
