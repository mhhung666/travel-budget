import { it, expect, vi } from 'vitest';
import { memoryDatabase } from '@/test/sqlite';
import { expensePins } from './expensePins';

vi.mock('expo-sqlite', () => ({ openDatabaseAsync: vi.fn() }));

it('stores known keys only and isolates devices’ preferences by server and user', async () => {
  const db = memoryDatabase();
  const scope = { environment: 'dev', accountId: 'a' };
  try {
    const store = await expensePins(db);
    await store.write(scope, ['subway', 'gift', 'gift']);
    const reopened = await expensePins(db);
    expect(await reopened.read(scope)).toEqual(['subway', 'gift']);
    expect(await reopened.read({ ...scope, accountId: 'b' })).toEqual([]);
    expect(await reopened.read({ ...scope, environment: 'staging' })).toEqual([]);
    await store.write(scope, []);
    expect(await reopened.read(scope)).toEqual([]);
  } finally {
    db.close();
  }
});
