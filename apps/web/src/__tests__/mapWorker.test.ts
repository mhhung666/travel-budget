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
const origin = 'https://example.invalid';
const listen = vi.fn();
beforeAll(async () => {
  vi.stubGlobal('self', { addEventListener: listen, location: { origin } });
  await import('@/sw');
});
afterAll(() => vi.unstubAllGlobals());

function handler(path: string) {
  const url = new URL(path, origin);
  const request = new Request(url, { cache: 'default' });
  return state.rules.find(
    (rule) =>
      (!rule.method || rule.method === 'GET') &&
      rule.matcher({ request, sameOrigin: url.origin === origin, url })
  )?.handler;
}

it.each([
  '/_vercel/speed-insights/script.js',
  '/_vercel/insights/script.js',
  '/custom/speed-insights/script.js?v=2',
  '/ded50bb4357d28b4/script.js',
  '/email-change',
  '/oauth/authorize?state=abc',
  '/login?redirect=%2Foauth%2Fauthorize%3Fstate%3Dabc',
  '/?redirect=%2Fjoin%2Finvite&_rsc=prefetch',
  '/api/public/map/legacy88',
  '/api/public/map/footprint1?_fresh=stamp',
  '/api/v2/me/map?date=2026-12-18',
])('always uses network for %s even without a cache hint', (path) => {
  expect(handler(path)).toBeInstanceOf(state.networkOnly);
});
it('keeps unrelated routes and assets on their own strategies', () => {
  expect(handler('/')).toBe('default');
  expect(handler('/login')).toBe('default');
  expect(handler('/trips?redirect=other')).toBe('default');
  expect(handler('https://example.net/login?redirect=other')).toBe('default');
  expect(handler('/_next/static/chunks/script.js')).toBe('default');
  expect(handler('/ded50bb4357d28b4/other.js')).toBe('default');
  expect(handler('https://example.net/speed-insights/script.js')).toBe('default');
  expect(handler('/map/share/legacy88')).toBe('default');
  expect(handler('https://example.net/api/public/map/legacy88')).toBe('default');
  expect(handler('/api/exchange-rates')).not.toBeInstanceOf(state.networkOnly);
});

it('removes old login redirects on activation without evicting offline pages or tiles', async () => {
  const requests = [
    '/login?redirect=%2Foauth%2Fauthorize%3Fstate%3Dabc',
    '/?redirect=%2Fjoin%2Finvite',
    '/',
    '/trips/active',
    'https://example.net/login?redirect=other',
  ].map((path) => new Request(new URL(path, origin)));
  const remove = vi.fn();
  const open = vi.fn(async () => ({ keys: async () => requests, delete: remove }));
  vi.stubGlobal('caches', { keys: async () => ['map-tiles', 'others', 'pages-rsc'], open });
  const activate = listen.mock.calls.find(([event]) => event === 'activate')?.[1];
  const waitUntil = vi.fn();
  activate({ waitUntil });
  await waitUntil.mock.calls[0][0];
  expect(open.mock.calls).toEqual([['others'], ['pages-rsc']]);
  expect(remove.mock.calls.map(([request]) => request)).toEqual([
    requests[0],
    requests[1],
    requests[0],
    requests[1],
  ]);
});
