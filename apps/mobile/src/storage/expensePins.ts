import { readPins, type ShortcutId } from '@travel-budget/companion';
import type { PendingScope, SqlDatabase } from './pendingExpenses';
import { databaseTask } from './expenseDatabase';
import { openPreferencesDatabase } from './preferenceDatabase';

export async function expensePins(db: SqlDatabase) {
  await databaseTask(db, () =>
    db.execAsync(`CREATE TABLE IF NOT EXISTS expense_pins (
      environment TEXT NOT NULL, account_id TEXT NOT NULL, pins TEXT NOT NULL,
      PRIMARY KEY (environment, account_id)
    )`)
  );
  return {
    read: (scope: PendingScope) =>
      databaseTask(db, async () => {
        const row = await db.getFirstAsync<{ pins: string }>(
          'SELECT pins FROM expense_pins WHERE environment = ? AND account_id = ?',
          scope.environment,
          scope.accountId
        );
        return readPins(row?.pins ?? null);
      }),
    write: (scope: PendingScope, pins: ShortcutId[]) =>
      databaseTask(db, () =>
        db.runAsync(
          `INSERT INTO expense_pins (environment, account_id, pins) VALUES (?, ?, ?)
       ON CONFLICT(environment, account_id) DO UPDATE SET pins = excluded.pins`,
          scope.environment,
          scope.accountId,
          readPins(pins.join(',')).join(',')
        )
      ),
  };
}

export function openExpensePins() {
  return openPreferencesDatabase().then(expensePins);
}
