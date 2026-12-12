export async function up(db) {
  await db.collection('mcpoauthgrants').createIndex({ actorId: 1, revokedAt: 1, createdAt: -1 });
  for (const name of ['mcpoauthgrants', 'mcpoauthlimits'])
    await db.collection(name).createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
}

export async function down(db) {
  // Retain expiry indexes and revocation records on rollback.
  await db
    .collection('mcpoauthgrants')
    .dropIndex('actorId_1_revokedAt_1_createdAt_-1')
    .catch((error) => {
      if (error.code !== 27 && error.code !== 26) throw error;
    });
}
