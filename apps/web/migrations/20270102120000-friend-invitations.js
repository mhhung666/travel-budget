// Private, account-scoped preferences. No tokens on the User projection or trip documents.
const indexes = [
  ['friendpreferences', { 'link.code': 1 }, { name: 'friend_link', unique: true, sparse: true }],
  ['friendpreferences', { blocked: 1 }, { name: 'friend_blocked', sparse: true }],
  ['friendpreferences', { prompted: 1 }, { name: 'friend_prompted', sparse: true }],
  ['friendlimits', { expiresAt: 1 }, { name: 'friend_limits_expiry', expireAfterSeconds: 0 }],
];

export async function up(db) {
  for (const [collection, keys, options] of indexes)
    await db.collection(collection).createIndex(keys, options);
}

export async function down(db) {
  // Keep revocations and blocks. A rollback must not silently opt someone back in.
  for (const [collection, , { name }] of indexes) {
    try {
      await db.collection(collection).dropIndex(name);
    } catch (error) {
      if (error.code !== 26 && error.code !== 27) throw error;
    }
  }
}
