import { afterAll, beforeAll, expect, it, vi } from 'vitest';

type Rule = {
  matcher: (args: { request: Request; sameOrigin: boolean; url: URL }) => boolean;
  handler: object;
  method?: string;
};
const state = vi.hoisted(() => ({ rules: [] as Rule[], networkOnly: class NetworkOnly {} }));
vi.mock('@serwist/next/worker', () => ({
  defaultCache: [{ matcher: () => true, handler: 'default' }],
}));
vi.mock('serwist', () => ({
  NetworkOnly: state.networkOnly,
  CacheFirst: class {},
  NetworkFirst: class {},
  CacheableResponsePlugin: class {},
  ExpirationPlugin: class {},
  Serwist: class {
    constructor({ runtimeCaching }: { runtimeCaching: Rule[] }) {
      state.rules = runtimeCaching;
    }
    addEventListeners() {}
  },
}));
beforeAll(async () => {
  vi.stubGlobal('self', { addEventListener: vi.fn() });
  await import('@/sw');
});
afterAll(() => vi.unstubAllGlobals());

function handler(path: string) {
  const origin = 'https://example.invalid';
  const url = new URL(path, origin);
  const request = new Request(url, { cache: 'default' });
  return state.rules.find(
    (rule) =>
      (!rule.method || rule.method === 'GET') &&
      rule.matcher({ request, sameOrigin: url.origin === origin, url })
  )?.handler;
}

it.each([
  '/api/public/map/legacy88',
  '/api/public/map/footprint1?_fresh=stamp',
  '/api/v2/me/map?date=2026-12-18',
])('always uses network for %s even without a cache hint', (path) => {
  expect(handler(path)).toBeInstanceOf(state.networkOnly);
});
it('keeps unrelated routes and assets on their own strategies', () => {
  expect(handler('/map/share/legacy88')).toBe('default');
  expect(handler('https://example.net/api/public/map/legacy88')).toBe('default');
  expect(handler('/api/exchange-rates')).not.toBeInstanceOf(state.networkOnly);
});
