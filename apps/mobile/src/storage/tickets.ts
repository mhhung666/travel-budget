import { Directory, File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import {
  AESEncryptionKey,
  AESSealedData,
  aesEncryptAsync,
  aesDecryptAsync,
  randomUUID,
  CryptoDigestAlgorithm,
  digestStringAsync,
} from 'expo-crypto';
import type { TicketStorage } from '@travel-budget/companion';
import type { PendingScope } from './pendingExpenses';

const digest = (value: string) => digestStringAsync(CryptoDigestAlgorithm.SHA256, value);
const options = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
const root = (environment: string) =>
  new Directory(Paths.document, 'ticket-wallet-v1', environment);
const keyName = (environment: string) => 'travel.ticket.v1.' + environment;
let generation = 0;
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(work: () => Promise<T>) {
  const result = queue.then(work, work);
  queue = result.catch(() => {});
  return result;
}

export function deviceTickets(scope: PendingScope, tripId: string): TicketStorage {
  const created = generation;
  function check() {
    if (
      Platform.OS === 'web' ||
      generation !== created ||
      !scope.environment ||
      !scope.accountId ||
      !tripId
    )
      throw new Error('UNAVAILABLE');
  }
  const location = async () => {
    check();
    const environment = await digest(scope.environment);
    const bucket = await digest(JSON.stringify([scope.environment, scope.accountId, tripId]));
    return {
      directory: new Directory(root(environment), bucket),
      bucket,
      key: keyName(environment),
    };
  };
  const secret = async (key: string, create = false) => {
    const encoded = await SecureStore.getItemAsync(key, options);
    if (encoded) return AESEncryptionKey.import(encoded, 'base64');
    if (!create) throw new Error('UNAVAILABLE');
    const fresh = await AESEncryptionKey.generate();
    check();
    await SecureStore.setItemAsync(key, await fresh.encoded('base64'), options);
    return fresh;
  };
  const aad = (bucket: string, name: string) => new TextEncoder().encode(bucket + '/' + name);
  return {
    nonce: randomUUID,
    keys: () =>
      serial(async () => {
        const { directory } = await location();
        return directory.exists
          ? directory
              .list()
              .filter((entry) => entry instanceof File)
              .map((entry) => entry.name)
          : [];
      }),
    read: (name) =>
      serial(async () => {
        const { directory, bucket, key } = await location();
        const bytes = await new File(directory, name).bytes();
        const raw = await aesDecryptAsync(AESSealedData.fromCombined(bytes), await secret(key), {
          additionalData: aad(bucket, name),
        });
        check();
        return raw;
      }),
    put: (name, raw) =>
      serial(async () => {
        const { directory, bucket, key } = await location();
        const encrypted = await aesEncryptAsync(raw, await secret(key, true), {
          additionalData: aad(bucket, name),
        });
        const bytes = await encrypted.combined();
        check();
        if (!directory.exists) directory.create({ intermediates: true, idempotent: true });
        new File(directory, name).write(bytes);
      }),
    remove: (names) =>
      serial(async () => {
        const { directory } = await location();
        for (const name of names) {
          const file = new File(directory, name);
          if (file.exists) file.delete();
        }
      }),
  };
}

export async function removeTripTickets(scope: PendingScope, tripId: string) {
  if (Platform.OS === 'web') return;
  const store = deviceTickets(scope, tripId);
  await store.remove(await store.keys());
}
export async function clearDeviceTickets(environment: string) {
  generation++;
  if (Platform.OS === 'web' || !environment) return;
  await serial(async () => {
    const env = await digest(environment);
    const folder = root(env);
    try {
      if (folder.exists) folder.delete();
    } finally {
      await SecureStore.deleteItemAsync(keyName(env), options);
    }
  });
}
