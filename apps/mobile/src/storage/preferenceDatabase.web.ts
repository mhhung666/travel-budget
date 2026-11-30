import { ApiError } from '@/api/client';
import type { SqlDatabase } from './pendingExpenses';

export function openPreferencesDatabase(): Promise<SqlDatabase> {
  return Promise.reject(new ApiError('NATIVE_ONLY'));
}
