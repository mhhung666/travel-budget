/// <reference lib="webworker" />
/**
 * Serwist service worker (ROADMAP #5 Phase 1 — offline-first PWA).
 *
 * Strategy split:
 * - App shell + static assets (`_next/static`, fonts, images): handled by
 *   Serwist's `defaultCache` (CacheFirst / StaleWhileRevalidate presets).
 * - Document navigations: NetworkFirst, falling back to the precached
 *   `/offline.html` when both network and cache miss.
 * - Public and member map APIs: NetworkOnly. The Natural Earth overview ships with
 *   the app. Explicitly requested street tiles use CacheFirst.
 * - R2 avatars: CacheFirst. Signed files: NetworkOnly.
 *
 * Reads/writes go through Next.js server actions (POST RPC) which we
 * deliberately do NOT cache here — offline reads are served from the
 * persisted TanStack Query cache (see src/lib/queryPersister.ts), and offline
 * writes are out of scope for Phase 1.
 *
 * This same SW also hosts **Web Push** (ROADMAP #9 Phase 3): a `push` handler
 * shows a notification from the server-built payload, and `notificationclick`
 * focuses an existing tab or opens the deep link. The payload is built +
 * localized server-side (see src/lib/webpush.ts) — the SW only renders it.
 */
import { defaultCache } from '@serwist/next/worker';
import { ROUTES } from './constants/routes';
import { expensePushDisplayOptions } from './lib/expensePushDisplay';
import { sessionPageCaches } from './lib/sessionCaches';
import type { PrecacheEntry, RuntimeCaching, SerwistGlobalConfig } from 'serwist';
import {
  CacheableResponsePlugin,
  CacheFirst,
  ExpirationPlugin,
  NetworkOnly,
  NetworkFirst,
  Serwist,
} from 'serwist';

declare global {
  interface WorkerGlobalScope extends SerwistGlobalConfig {
    __SW_MANIFEST: (PrecacheEntry | string)[] | undefined;
  }
}

declare const self: ServiceWorkerGlobalScope;

// Both steps of a login redirect can carry the entire OAuth request or an invite.
function isLoginRedirect(url: URL) {
  return (
    (url.pathname === '/' || url.pathname === '/login' || url.pathname === '/login/') &&
    url.searchParams.has('redirect')
  );
}

const runtimeCaching: RuntimeCaching[] = [
  // Both Vercel SDKs may use a deployment-specific /<path>/script.js.
  // Bypass Serwist for those and their default scripts. Events use POST.
  {
    matcher: ({ sameOrigin, url }) =>
      sameOrigin &&
      (url.pathname.endsWith('/speed-insights/script.js') ||
        url.pathname.endsWith('/insights/script.js') ||
        /^\/[^/]+\/script\.js$/.test(url.pathname)),
    method: 'GET',
    handler: new NetworkOnly(),
  },
  {
    matcher: ({ sameOrigin, url }) =>
      sameOrigin &&
      (isLoginRedirect(url) ||
        url.pathname === ROUTES.EMAIL_CHANGE_REVIEW ||
        url.pathname.startsWith('/oauth/') ||
        url.pathname === ROUTES.SETTINGS_DELETE_ACCOUNT ||
        url.pathname.startsWith(ROUTES.SETTINGS_DELETE_ACCOUNT + '/') ||
        url.pathname === ROUTES.SETTINGS_SESSIONS ||
        url.pathname.startsWith(ROUTES.SETTINGS_SESSIONS + '/') ||
        url.pathname === '/settings/assistants' ||
        url.pathname.startsWith('/settings/assistants/') ||
        url.pathname.startsWith('/.well-known/oauth-')),
    method: 'GET',
    handler: new NetworkOnly(),
  },
  // An intermediary may change request.cache. Match location data by pathname as well
  // so an old link or a previous member response never falls through to the API cache.
  {
    matcher: ({ sameOrigin, url }) =>
      sameOrigin &&
      (url.pathname.startsWith('/api/public/map/') || url.pathname === '/api/v2/me/map'),
    method: 'GET',
    handler: new NetworkOnly(),
  },
  // Explicit fresh exports must never fall back to a previously authorized API response.
  {
    matcher: ({ request, sameOrigin, url }) =>
      sameOrigin &&
      /^\/api\/public\/(?:v2\/)?trips\//.test(url.pathname) &&
      request.cache === 'no-store',
    method: 'GET',
    handler: new NetworkOnly(),
  },
  {
    matcher: ({ sameOrigin, url }) => sameOrigin && url.pathname === '/api/exchange-rates',
    method: 'GET',
    handler: new NetworkFirst({
      cacheName: 'reference-rates',
      plugins: [
        new CacheableResponsePlugin({ statuses: [200] }),
        new ExpirationPlugin({ maxEntries: 1, maxAgeSeconds: 7 * 24 * 60 * 60 }),
      ],
    }),
  },
  // Leaflet raster basemap tiles — keep the basemap available offline.
  // Hosts must track src/components/map/basemaps.ts: Esri Gray Canvas (primary)
  // and the OpenStreetMap standard tiles used as the fallback source.
  {
    matcher: ({ url }) =>
      url.hostname === 'services.arcgisonline.com' ||
      /(^|\.)tile\.openstreetmap\.org$/.test(url.hostname),
    handler: new CacheFirst({
      cacheName: 'map-tiles',
      plugins: [
        // Tiles are requested with crossOrigin="anonymous" (both hosts send
        // Access-Control-Allow-Origin: *), so responses are CORS, not opaque.
        // Status 0 stays allowed so a tile that somehow loads opaquely is still
        // cached instead of silently skipping the offline basemap.
        new CacheableResponsePlugin({ statuses: [0, 200] }),
        new ExpirationPlugin({
          maxEntries: 256,
          maxAgeSeconds: 7 * 24 * 60 * 60,
          purgeOnQuotaError: true,
        }),
      ],
    }),
  },
  // Private files are opt-in, encrypted offline copies. Never put their bearer URLs in CacheStorage.
  {
    matcher: ({ request, url }) =>
      request.cache === 'no-store' || url.searchParams.has('X-Amz-Signature'),
    handler: new NetworkOnly(),
  },
  // Public avatars (stable URL).
  {
    matcher: ({ request, url }) =>
      request.destination === 'image' &&
      (/\.r2\.cloudflarestorage\.com$/.test(url.hostname) || /\.r2\.dev$/.test(url.hostname)),
    handler: new CacheFirst({
      cacheName: 'r2-images',
      plugins: [
        new ExpirationPlugin({
          maxEntries: 128,
          maxAgeSeconds: 7 * 24 * 60 * 60,
          purgeOnQuotaError: true,
        }),
      ],
    }),
  },
  ...defaultCache,
];

const serwist = new Serwist({
  precacheEntries: self.__SW_MANIFEST,
  // 更新流程改為使用者主導（UI/UX 重設計 Phase 4）：新 SW 安裝後停在 waiting，
  // 由 SwUpdateToast 顯示「有新版本」並在點擊時送 SKIP_WAITING（見下方 message
  // handler）→ controllerchange 後 reload。避免舊分頁在使用中被新資產默默接管。
  skipWaiting: false,
  clientsClaim: true,
  navigationPreload: true,
  runtimeCaching,
  fallbacks: {
    entries: [
      {
        url: '/offline.html',
        matcher: ({ request }) => request.destination === 'document',
      },
    ],
  },
});

serwist.addEventListeners();

// Previous workers cached login redirects under Next's page and catch-all strategies.
// Delete only the matching requests, preserving offline pages and pending work.
async function removeCachedLoginRedirects() {
  for (const name of await caches.keys()) {
    if (!sessionPageCaches.includes(name)) continue;
    const cache = await caches.open(name);
    for (const request of await cache.keys()) {
      const url = new URL(request.url);
      if (url.origin === self.location.origin && isLoginRedirect(url)) {
        await cache.delete(request, { ignoreVary: true });
      }
    }
  }
}

self.addEventListener('activate', (event) => {
  event.waitUntil(
    removeCachedLoginRedirects().catch(() => {
      // Storage can be unavailable. Still activate the worker that stops caching these URLs.
      console.warn('Could not clear cached login redirects');
    })
  );
});

self.addEventListener('message', (event) => {
  const type = (event.data as { type?: string } | undefined)?.type;
  if (type === 'GET_OFFLINE_BUILD') {
    // Reply only to the requesting page's port. Never read from the network
    // or a cache that another deployment might have already updated.
    event.ports[0]?.postMessage({
      version: process.env.APP_VERSION,
      build: process.env.APP_BUILD_ID,
    });
  } else if (type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

// --- Web Push (ROADMAP #9 Phase 3) -----------------------------------------
// Payload shape produced by src/lib/webpush.ts `buildPushPayload`.
interface PushPayload {
  title: string;
  body: string;
  url: string;
  tag?: string;
}

self.addEventListener('push', (event) => {
  let payload: PushPayload | undefined;
  try {
    payload = event.data?.json() as PushPayload | undefined;
  } catch {
    // Non-JSON / empty push — fall back to a generic notification below.
  }

  const title = payload?.title || 'Travel Budget';
  event.waitUntil(
    (async () => {
      await self.registration.showNotification(title, {
        body: payload?.body ?? '',
        icon: '/icon-192.png',
        badge: '/icon-192.png',
        // Stable expense event tags replace a still-visible retry without re-alerting.
        ...expensePushDisplayOptions(payload?.tag),
        // Carried to `notificationclick` for deep-linking.
        data: { url: payload?.url || '/' },
      });
      // Nudge any open tab to refresh the in-app bell badge immediately,
      // instead of waiting for the 60s poll (ROADMAP #9 Phase 3).
      const clients = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });
      for (const client of clients) {
        client.postMessage({ type: 'notification-received' });
      }
    })()
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data as { url?: string } | undefined)?.url || '/';

  event.waitUntil(
    (async () => {
      const clientList = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });
      // Reuse an already-open tab when possible, otherwise open a new window.
      for (const client of clientList) {
        await client.focus();
        try {
          await client.navigate(url);
        } catch {
          // Cross-origin / unsupported navigate — focusing the tab is enough.
        }
        return;
      }
      await self.clients.openWindow(url);
    })()
  );
});
