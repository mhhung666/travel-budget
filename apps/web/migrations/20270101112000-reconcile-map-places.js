// Revisit both unannotated picker results and the first backfill's review queue.
// No writes on map reads, remote geocoding, or changes to original picker fields.
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { storedPlaceMetadata } from '../src/lib/places/resolve.ts';

const marker = 'placeReconciliation';
const version = '20270101112000';
const digest = (point) => createHash('sha256').update(JSON.stringify(point)).digest('hex');

function reconcile(point, rollback, stats) {
  if (!point || typeof point !== 'object' || Array.isArray(point)) return;
  const { [marker]: receipt, ...current } = point;
  if (rollback) {
    if (receipt?.version !== version || digest(current) !== receipt.after) return;
    stats.reverted++;
    const { place, placeReview, ...original } = current;
    return { ...original, ...receipt.before };
  }
  if (receipt) return;
  const { place, placeReview, ...source } = current;
  const before = {};
  if ('place' in current) before.place = place;
  if ('placeReview' in current) before.placeReview = placeReview;
  const result = storedPlaceMetadata(point);
  if (isDeepStrictEqual(before, result)) return;
  const next = { ...source, ...result };
  stats[result.place ? 'resolved' : 'review']++;
  return { ...next, [marker]: { version, before, after: digest(next) } };
}

async function run(db, rollback) {
  const stats = { resolved: 0, review: 0, reverted: 0 };
  for (const [collection, field] of [
    ['trips', 'destinationLocation'],
    ['itinerarydays', 'location'],
  ]) {
    const table = db.collection(collection);
    const days = collection === 'itinerarydays';
    const projection = { [field]: 1, ...(days && { 'activities.location': 1 }) };
    const writes = [];
    async function flush() {
      if (!writes.length) return;
      const { matchedCount } = await table.bulkWrite(writes, { ordered: false });
      if (matchedCount !== writes.length)
        throw Error('Locations changed during reconciliation. Run the migration again.');
      writes.length = 0;
    }
    for await (const row of table.find({}, { projection }).batchSize(200)) {
      const filter = { _id: row._id };
      const $set = {};
      function visit(path, point) {
        const next = reconcile(point, rollback, stats);
        if (!next) return;
        filter[path] = { $eq: point };
        $set[path] = next;
      }
      visit(field, row[field]);
      if (days && Array.isArray(row.activities))
        row.activities.forEach((a, i) => visit('activities.' + i + '.location', a?.location));
      if (Object.keys($set).length) writes.push({ updateOne: { filter, update: { $set } } });
      if (writes.length >= 200) await flush();
    }
    await flush();
  }
  process.stdout.write('[reconcile-map-places] ' + JSON.stringify(stats) + '\n');
  return stats;
}

export const up = (db) => run(db, false);
export const down = (db) => run(db, true);
