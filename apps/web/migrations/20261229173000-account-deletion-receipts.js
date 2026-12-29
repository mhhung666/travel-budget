// Keep the deletion transaction bounded even on a large shared history.
// The only new data is a short-lived digest for lost response recovery.
const migration = '20261229173000-account-deletion-receipts';
const indexes = [
  ['accountdeletionreceipts', 'expiresAt', { expireAfterSeconds: 0 }],
  ['notifications', 'actor'],
  ['activitylogs', 'actor'],
  ['comments', 'author'],
  ['notes', 'createdBy'],
  ['photos', 'uploadedBy'],
  ['expenses', 'expenseDeliveryEvent.actorId', { sparse: true }],
  ['mutationrequests', 'payment.fromId', { sparse: true }],
  ['mutationrequests', 'payment.toId', { sparse: true }],
].map(([collection, field, options]) => {
  const name = 'deletion_' + field.replace('.', '_');
  return {
    collection,
    name,
    key: { [field]: 1 },
    options,
    id: migration + ':' + collection + ':' + name,
  };
});

async function findIndex(db, { collection, name }) {
  try {
    return (await db.collection(collection).listIndexes().toArray()).find((i) => i.name === name);
  } catch (error) {
    if (error.code !== 26) throw error;
  }
}

export async function up(db) {
  const ledger = db.collection('index_migration_ownership');
  for (const index of indexes) {
    const { collection, name, key, options, id } = index;
    const existing = await findIndex(db, index);
    // createIndex validates the existing definition on repeated runs.
    await db.collection(collection).createIndex(key, { name, ...options });
    await ledger.updateOne({ _id: id }, { $setOnInsert: { owned: !existing } }, { upsert: true });
  }
}

export async function down(db) {
  const ledger = db.collection('index_migration_ownership');
  for (const index of [...indexes].reverse()) {
    const { collection, name, id, key, options } = index;
    const owner = await ledger.findOne({ _id: id });
    if (!owner) continue;
    if (owner.owned && (await findIndex(db, index))) {
      // Check compatibility before dropping a name another migration could have reused.
      await db.collection(collection).createIndex(key, { name, ...options });
      await db.collection(collection).dropIndex(name);
    }
    await ledger.deleteOne({ _id: id });
  }
  // Never restore credentials or erase a live receipt during rollback.
}
