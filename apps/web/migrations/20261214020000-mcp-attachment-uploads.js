export async function up(db) {
  await db.collection('mcpattachmentuploads').createIndex({ status: 1, expiresAt: 1 });
  await db.collection('mcpattachmentuploads').createIndex({ actorId: 1, createdAt: -1 });
  await db
    .collection('mcpattachmentuploads')
    .createIndex({ purgeAt: 1 }, { expireAfterSeconds: 0 });
}
export async function down(db) {
  for (const name of ['status_1_expiresAt_1', 'actorId_1_createdAt_-1']) {
    await db
      .collection('mcpattachmentuploads')
      .dropIndex(name)
      .catch((error) => {
        if (error.code !== 27 && error.code !== 26) throw error;
      });
  }
  // Keep automatic deletion of expired upload metadata on rollback.
}
