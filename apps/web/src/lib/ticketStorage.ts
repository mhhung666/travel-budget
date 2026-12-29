import { createStore, keys, delMany, clear, get, update } from 'idb-keyval';
import type { TicketStorage } from '@travel-budget/companion';

let db: ReturnType<typeof createStore> | undefined;
const vault = () => (db ??= createStore('travel-budget-tickets', 'sealed'));
let generation = 0;
const deletedScopes = new Set<string>();

// Per-user non-extractable key. AAD binds encrypted bytes to account, trip,
// booking, expiry and file. This protects stored copies, not an unlocked session.
export function webTickets(scope: string, trip: string, code: string): TicketStorage {
  const prefix = [scope, trip, code, ''].join('|');
  const created = generation;
  const check = () => {
    if (
      !scope.startsWith('user:') ||
      deletedScopes.has(scope) ||
      created !== generation ||
      !crypto.subtle
    )
      throw new Error('UNAVAILABLE');
  };
  async function key(create: boolean) {
    check();
    let key = await get<CryptoKey>(scope, vault());
    if (!key && create) {
      const candidate = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
        'encrypt',
        'decrypt',
      ]);
      check();
      await update<CryptoKey>(
        scope,
        (existing) => {
          check();
          return existing ?? candidate;
        },
        vault()
      );
      key = await get<CryptoKey>(scope, vault());
    }
    check();
    if (!key) throw new Error('UNAVAILABLE');
    return key;
  }
  const params = (name: string, iv: Uint8Array<ArrayBuffer>) => ({
    name: 'AES-GCM',
    iv,
    additionalData: new TextEncoder().encode(prefix + name),
  });
  return {
    nonce: () => crypto.randomUUID(),
    async keys() {
      check();
      return (await keys(vault()))
        .map(String)
        .filter((name) => name.startsWith(prefix))
        .map((name) => name.slice(prefix.length));
    },
    async put(name, bytes) {
      const secret = await key(true);
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const data = await crypto.subtle.encrypt(params(name, iv), secret, bytes.slice());
      check();
      // If another tab logged out, do not recreate its key or revive its data.
      await update(
        prefix + name,
        () => {
          check();
          return { iv, data };
        },
        vault()
      );
    },
    async read(name) {
      const secret = await key(false);
      const sealed = await get<{ iv: Uint8Array<ArrayBuffer>; data: ArrayBuffer }>(
        prefix + name,
        vault()
      );
      if (!sealed) throw new Error('MISSING');
      const bytes = await crypto.subtle.decrypt(params(name, sealed.iv), secret, sealed.data);
      check();
      return new Uint8Array(bytes);
    },
    async remove(names) {
      if (names.length)
        await delMany(
          names.map((name) => prefix + name),
          vault()
        );
    },
  };
}

export async function forgetTripTickets(trip: string, scope?: string) {
  if (typeof indexedDB === 'undefined' || !trip) return;
  const all = await keys(vault());
  const entries = all.filter((name) => {
    const [owner, id, code] = String(name).split('|');
    return (!scope || owner === scope) && (trip === id || trip === code);
  });
  if (entries.length) await delMany(entries, vault());
}

export async function clearWebTickets() {
  generation++;
  if (typeof indexedDB !== 'undefined') await clear(vault());
}

/** Erase both the account key and its sealed files, including old trip codes. */
export async function forgetAccountTickets(scope: string) {
  deletedScopes.add(scope);
  const entries = (await keys(vault())).filter(
    (name) => name === scope || String(name).startsWith(scope + '|')
  );
  if (entries.length) await delMany(entries, vault());
}
