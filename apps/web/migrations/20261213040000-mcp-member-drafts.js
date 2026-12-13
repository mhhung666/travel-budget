export async function up(db) {
  await db.collection('mcpmemberdrafts').createIndex({ actorId: 1, createdAt: -1 });
  await db.collection('mcpmemberdrafts').createIndex({ purgeAt: 1 }, { expireAfterSeconds: 0 });
}
export async function down(db) {
  await db
    .collection('mcpmemberdrafts')
    .dropIndex('actorId_1_createdAt_-1')
    .catch((error) => {
      if (error.code !== 27 && error.code !== 26) throw error;
    });
  // Keep automatic deletion of expired proposals on rollback.
}
