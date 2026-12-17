// A shared reference quote is immutable. Rolling back the index preserves the quotes
// so a redeploy can reproduce the same historical reports.
export async function up(db) {
  await db
    .collection('fxDailyRates')
    .createIndex(
      { source: 1, currency: 1, quoteDate: -1 },
      { name: 'source_currency_day', unique: true }
    );
}

export async function down(db) {
  try {
    await db.collection('fxDailyRates').dropIndex('source_currency_day');
  } catch (error) {
    if (error.code !== 26 && error.code !== 27) throw error;
  }
}
