import { openPreferencesDatabase } from './preferenceDatabase';
import { createPreferenceStorage } from './preferenceSql';
import type { PreferenceStorage } from '@/features/preferences/store';

let opening: Promise<PreferenceStorage> | undefined;
function open() {
  opening ??= openPreferencesDatabase()
    .then(createPreferenceStorage)
    .catch((error: unknown) => {
      opening = undefined;
      throw error;
    });
  return opening;
}
export const preferenceStorage: PreferenceStorage = {
  read: async () => (await open()).read(),
  write: async (value) => (await open()).write(value),
};
