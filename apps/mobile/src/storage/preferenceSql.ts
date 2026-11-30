import { databaseTask } from './expenseDatabase';
import type { SqlDatabase } from './pendingExpenses';
import type { PreferenceStorage } from '@/features/preferences/store';

export async function createPreferenceStorage(db: SqlDatabase): Promise<PreferenceStorage> {
  await databaseTask(db, () =>
    db.execAsync(
      'CREATE TABLE IF NOT EXISTS device_preferences (id INTEGER PRIMARY KEY CHECK (id = 1), value TEXT NOT NULL)'
    )
  );
  return {
    read: () =>
      databaseTask(
        db,
        async () =>
          (
            await db.getFirstAsync<{ value: string }>(
              'SELECT value FROM device_preferences WHERE id = 1'
            )
          )?.value ?? null
      ),
    write: (value) =>
      databaseTask(db, async () => {
        await db.runAsync(
          'INSERT INTO device_preferences (id, value) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET value = excluded.value',
          value
        );
      }),
  };
}
