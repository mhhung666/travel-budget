import * as SecureStore from 'expo-secure-store';
import type { ChoiceStore } from '@/features/reminders/controller';

const key = 'travelbudget.day.selection';
const options = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
export const reminderChoice: ChoiceStore = {
  read: () => SecureStore.getItemAsync(key, options),
  save: (value) => SecureStore.setItemAsync(key, value, options),
  remove: () => SecureStore.deleteItemAsync(key, options),
};
