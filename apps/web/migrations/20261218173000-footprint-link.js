// A map has its own revocable link. Existing shared badges and recaps remain intact.
export async function up(db) {
  await db
    .collection('users')
    .createIndex(
      { 'footprintShare.code': 1 },
      { unique: true, sparse: true, name: 'footprintShare.code_1' }
    );
}

export async function down(db) {
  try {
    await db.collection('users').dropIndex('footprintShare.code_1');
  } catch (error) {
    if (error.code !== 26 && error.code !== 27) throw error;
  }
}
