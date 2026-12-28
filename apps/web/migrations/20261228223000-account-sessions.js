// Session state and revocations expire only after the matching cookie does.
const owners = { user: 1, revokedAt: 1, expiresAt: 1 };
const indexes = [
  ['websessions', { expiresAt: 1 }, { name: 'web_session_expiry', expireAfterSeconds: 0 }],
  ['websessions', owners, { name: 'web_session_owner' }],
  ['mobilesessions', owners, { name: 'mobile_session_owner' }],
];

export async function up(db) {
  for (const [collection, spec, options] of indexes) {
    await db.collection(collection).createIndex(spec, options);
  }
}

export async function down(db) {
  // Do not delete any live sessions or reactivate revoked cookies on rollback.
  for (const [collection, , { name }] of indexes) {
    try {
      await db.collection(collection).dropIndex(name);
    } catch (error) {
      if (error.code !== 26 && error.code !== 27) throw error;
    }
  }
}
