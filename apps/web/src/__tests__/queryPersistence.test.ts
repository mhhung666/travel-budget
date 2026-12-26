import { QueryClient } from '@tanstack/react-query';
import type { Persister } from '@tanstack/react-query-persist-client';
import { describe, expect, it, vi } from 'vitest';
import { clearQueryState } from '@/components/providers/QueryProvider';
import { getQueryPersistKey } from '@/lib/queryPersister';
import { clearSessionResponseCaches } from '@/lib/sessionCaches';

describe('query persistence isolation', () => {
  it('uses a different IndexedDB key for every authenticated user and guest', () => {
    expect(getQueryPersistKey('guest')).not.toBe(getQueryPersistKey('user:abc'));
    expect(getQueryPersistKey('user:abc')).not.toBe(getQueryPersistKey('user:def'));
    expect(getQueryPersistKey('user:abc')).toContain('user%3Aabc');
  });

  it('clears private data and shared page caches on logout while retaining offline assets', async () => {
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
    expect(deleteCache).toHaveBeenCalledWith('others');
    expect(deleteCache).toHaveBeenCalledWith('pages');
    expect(deleteCache).toHaveBeenCalledWith('pages-rsc');
    expect(deleteCache).toHaveBeenCalledWith('pages-rsc-prefetch');
    expect(deleteCache).toHaveBeenCalledWith('apis');
    expect(deleteCache).not.toHaveBeenCalledWith('map-tiles');
    expect(deleteCache).not.toHaveBeenCalledWith('reference-rates');
    expect(deleteCache).not.toHaveBeenCalledWith('next-static-js-assets');
  });

  it('still removes private pages when IndexedDB cleanup fails', async () => {
    const removeClient = vi.fn().mockRejectedValue(new Error('IndexedDB unavailable'));
    const deleteCache = vi.fn().mockResolvedValue(true);
    vi.stubGlobal('caches', { delete: deleteCache });
    try {
      await expect(
        clearQueryState(new QueryClient(), { removeClient } as unknown as Persister)
      ).rejects.toThrow('IndexedDB unavailable');
      expect(deleteCache).toHaveBeenCalledWith('others');
      expect(deleteCache).toHaveBeenCalledWith('pages-rsc');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('attempts every session cache and reports partial storage failures without blocking login', async () => {
    const remove = vi.fn(async (name: string) => {
      if (name === 'others') throw new Error('blocked');
      return false;
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubGlobal('caches', { delete: remove });
    try {
      await clearSessionResponseCaches();
      expect(remove).toHaveBeenCalledWith('pages-rsc-prefetch');
      expect(remove).toHaveBeenCalledWith('next-data');
      expect(remove).toHaveBeenCalledWith('r2-images');
      expect(warn).toHaveBeenCalledWith('Could not clear all cached session responses');
    } finally {
      warn.mockRestore();
      vi.unstubAllGlobals();
    }
  });
});
