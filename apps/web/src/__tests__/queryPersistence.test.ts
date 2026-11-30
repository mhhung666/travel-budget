import { QueryClient } from '@tanstack/react-query';
import type { Persister } from '@tanstack/react-query-persist-client';
import { describe, expect, it, vi } from 'vitest';
import { clearQueryState } from '@/components/providers/QueryProvider';
import { getQueryPersistKey } from '@/lib/queryPersister';

describe('query persistence isolation', () => {
  it('uses a different IndexedDB key for every authenticated user and guest', () => {
    expect(getQueryPersistKey('guest')).not.toBe(getQueryPersistKey('user:abc'));
    expect(getQueryPersistKey('user:abc')).not.toBe(getQueryPersistKey('user:def'));
    expect(getQueryPersistKey('user:abc')).toContain('user%3Aabc');
  });

  it('clears queries, queued mutations, persisted state and SW R2 image cache on logout', async () => {
    const client = new QueryClient();
    client.setQueryData(['trips'], [{ id: 'private-trip' }]);
    client.getMutationCache().build(client, {
      mutationKey: ['expenses', 'create'],
      mutationFn: vi.fn(),
    });
    const removeClient = vi.fn().mockResolvedValue(undefined);
    const persister = { removeClient } as unknown as Persister;
    const deleteCache = vi.fn().mockResolvedValue(true);
    vi.stubGlobal('caches', { delete: deleteCache });

    try {
      await clearQueryState(client, persister);
    } finally {
      vi.unstubAllGlobals();
    }

    expect(client.getQueryCache().getAll()).toHaveLength(0);
    expect(client.getMutationCache().getAll()).toHaveLength(0);
    expect(removeClient).toHaveBeenCalledOnce();
    expect(deleteCache).toHaveBeenCalledWith('r2-images');
  });
});
