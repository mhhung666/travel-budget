// Public search results and short-lived, connection-bound selection IDs.
// Documents are also checked for expiry on every read, independently of the TTL sweep.
export async function up(db) {
  await db.collection('placesearches').createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
}
export async function down(db) {
  // This collection contains only disposable search state. Never touch saved pins.
  await db
    .collection('placesearches')
    .drop()
    .catch((error) => {
      if (error.code !== 26) throw error;
    });
}
