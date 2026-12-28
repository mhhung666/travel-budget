import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { usePushNotifications } from '@/hooks/usePushNotifications';

const remove = vi.hoisted(() => vi.fn());
vi.mock('@/components/providers/PrivateScope', () => ({ useExpectedAccount: () => 'a' }));
vi.mock('@/actions', () => ({ deletePushSubscription: remove, savePushSubscription: vi.fn() }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it.each([
  { device: false, server: true, success: false },
  { device: true, server: false, success: false },
  { device: true, server: true, success: true },
])(
  'reports both browser and server unsubscribe results for $device / $server',
  async ({ device, server, success }) => {
    const endpoint = 'https://example.invalid/push';
    const unsub = vi.fn(async () => device);
    const ready = Promise.resolve({
      pushManager: { getSubscription: async () => ({ endpoint, unsubscribe: unsub }) },
    });
    vi.stubGlobal('navigator', { userAgent: 'test', serviceWorker: { ready } });
    vi.stubGlobal('PushManager', {});
    vi.stubGlobal('Notification', { permission: 'granted' });
    remove.mockResolvedValue({ success: server });
    const { result } = renderHook(usePushNotifications);
    await waitFor(() => expect(result.current.subscribed).toBe(true));
    await act(async () => expect(await result.current.unsubscribe()).toBe(success));
    expect(result.current.subscribed).toBe(!device);
    expect(result.current.currentEndpoint).toBe(device ? null : endpoint);
    expect(unsub).toHaveBeenCalledOnce();
    if (device) expect(remove).toHaveBeenCalledWith(endpoint, 'a');
    else expect(remove).not.toHaveBeenCalled();
  }
);
