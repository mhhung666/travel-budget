const MIGRATION = '20261130163000-p0-ledger-and-receipt-indexes';
const LEDGER = 'index_migration_ownership';

const COLLECTIONS = ['itinerarymutationrequests', 'avatarwrites', 'receiptwrites'];

export const P0_INDEXES = [
  {
    collection: 'expenses',
    key: { trip: 1, baseCurrency: 1 },
    name: 'trip_1_baseCurrency_1',
  },
  {
    collection: 'payments',
    key: { trip: 1, baseCurrency: 1 },
    name: 'trip_1_baseCurrency_1',
  },
  {
    collection: 'receiptwrites',
    key: { 'state.status': 1, expiresAt: 1 },
    name: 'receipt_write_pending_expiry',
  },
  {
    collection: 'receiptwrites',
    key: { trip: 1 },
    name: 'trip_1',
  },
  {
    collection: 'itinerarymutationrequests',
    key: { trip: 1 },
    name: 'trip_1',
  },
];

async function listIndexes(db, collection) {
  try {
    return await db.collection(collection).listIndexes().toArray();
  } catch (error) {
    if (error.code === 26) return [];
    throw error;
  }
}

function assertCompatible(existing, expected) {
  const collation = existing.collation;
  const simpleCollation = !collation || collation.locale === 'simple';
  if (
    JSON.stringify(existing.key) !== JSON.stringify(expected.key) ||
    Boolean(existing.unique) ||
    !simpleCollation ||
    existing.sparse ||
    existing.partialFilterExpression ||
    existing.hidden ||
    existing.expireAfterSeconds !== undefined
  ) {
    throw new Error(`Incompatible existing index: ${expected.collection}.${expected.name}`);
  }
}

export async function up(db) {
  for (const name of COLLECTIONS) {
    const exists = await db.listCollections({ name }).hasNext();
    if (!exists) await db.createCollection(name);
  }
  const plans = [];
  for (const index of P0_INDEXES) {
    const existing = (await listIndexes(db, index.collection)).find((i) => i.name === index.name);
    if (existing) assertCompatible(existing, index);
    plans.push({ index, existing });
  }
  for (const { index, existing } of plans) {
    const id = `${MIGRATION}:${index.collection}:${index.name}`;
    await db
      .collection(LEDGER)
      .updateOne({ _id: id }, { $setOnInsert: { owned: !existing } }, { upsert: true });
    if (!existing) {
      await db.collection(index.collection).createIndex(index.key, { name: index.name });
    }
  }
}

export async function down(db) {
  for (const index of [...P0_INDEXES].reverse()) {
    const id = `${MIGRATION}:${index.collection}:${index.name}`;
    const record = await db.collection(LEDGER).findOne({ _id: id });
    if (!record) continue;
    if (record.owned) {
      const existing = (await listIndexes(db, index.collection)).find((i) => i.name === index.name);
      if (existing) {
        assertCompatible(existing, index);
        try {
          await db.collection(index.collection).dropIndex(index.name);
        } catch (error) {
          if (error.code !== 26 && error.code !== 27) throw error;
        }
      }
    }
    await db.collection(LEDGER).deleteOne({ _id: id });
  }
  // Retain durable receipt/write collections on rollback so committed receipts are never lost.
}
