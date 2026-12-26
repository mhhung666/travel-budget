// Serwist's default page caches include the server-rendered AppShell and its
// user, even though the separate TanStack Query store is keyed by account.
export const sessionPageCaches: readonly string[] = [
  'others',
  'pages',
  'pages-rsc',
  'pages-rsc-prefetch',
];

/** Drop shared responses on a change of identity. Never delete another account's outbox. */
export async function clearSessionResponseCaches() {
  if (!('caches' in globalThis)) return;
  const names = [...sessionPageCaches, 'apis', 'next-data', 'r2-images'];
  const results = await Promise.allSettled(names.map(async (name) => caches.delete(name)));
  // Storage restrictions must not trap the user in a session or prevent reauthentication.
  if (results.some((result) => result.status === 'rejected')) {
    console.warn('Could not clear all cached session responses');
  }
}
