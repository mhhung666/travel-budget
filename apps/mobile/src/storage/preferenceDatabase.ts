import * as SQLite from 'expo-sqlite';
import { databaseTask } from './expenseDatabase';
import type { SqlDatabase } from './pendingExpenses';

export const PREFERENCES_DATABASE = 'travel-budget-preferences.db';

export async function configurePreferencesDatabase<T extends SqlDatabase>(db: T): Promise<T> {
  await databaseTask(db, () =>
    db.execAsync('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;')
  );
  return db;
}

let database: Promise<SqlDatabase> | undefined;

export function openPreferencesDatabase(): Promise<SqlDatabase> {
  database ??= SQLite.openDatabaseAsync(PREFERENCES_DATABASE)
    .then(configurePreferencesDatabase)
    .catch((error: unknown) => {
      database = undefined;
      throw error;
    });
  return database;
}
