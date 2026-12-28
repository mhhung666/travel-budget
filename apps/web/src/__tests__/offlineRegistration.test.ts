import { afterEach, expect, it, vi } from 'vitest';
import { logger } from '@/lib/logger';

vi.mock('@/lib/logger', () => ({ logger: { warn: vi.fn() } }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  vi.resetModules();
});

it('starts the injected worker once per document using the default load timing', async () => {
  const register = vi.fn().mockResolvedValue({});
  vi.stubGlobal('serwist', { register });
  await import('@/instrumentation-client');
  await import('@/instrumentation-client');
  expect(register).toHaveBeenCalledExactlyOnceWith();
  expect(logger.warn).not.toHaveBeenCalled();
});

it('leaves pages without the worker entry alone', async () => {
  vi.stubGlobal('serwist', undefined);
  await import('@/instrumentation-client');
  expect(logger.warn).not.toHaveBeenCalled();
});

it('reports denied registration without logging the page URL or rejecting at startup', async () => {
  const denied = new DOMException('Denied on /login?redirect=private', 'SecurityError');
  const register = vi.fn().mockRejectedValue(denied);
  vi.stubGlobal('serwist', { register });
  await import('@/instrumentation-client');
  expect(register).toHaveBeenCalledOnce();
  expect(logger.warn).toHaveBeenCalledExactlyOnceWith('Service worker registration failed', {
    name: 'SecurityError',
  });
});
