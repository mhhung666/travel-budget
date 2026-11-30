import { createLastExpenseTripStore, type LastExpenseTripStore } from './lastExpenseTrip';
import { openPreferencesDatabase } from './preferenceDatabase';

let opening: Promise<LastExpenseTripStore> | undefined;
export function openLastExpenseTripStore() {
  opening ??= openPreferencesDatabase()
    .then(createLastExpenseTripStore)
    .catch((error: unknown) => {
      opening = undefined;
      throw error;
    });
  return opening;
}
