import { createHash, randomUUID } from 'node:crypto';
import type { mongo } from 'mongoose';
import type { z } from 'zod';
import { getEnv } from '@/lib/env';
import {
  airportResults,
  placeSearchInput,
  prepareSearch,
  searchResults,
  type SearchResults,
} from './placeSearch';

const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const publicEndpoint = 'https://nominatim.openstreetmap.org/search';
const timeoutMs = 6500;
// Cached places have already passed city filtering. Keep earlier false negatives
// out of new searches while the TTL index retires the old entries.
const resultCacheVersion = 3;
type SearchState = {
  _id: string;
  expiresAt: Date;
  owner?: string;
  count?: number;
  results?: SearchResults;
};
type Lookup = SearchResults | { error: 'RATE_LIMITED' | 'PLACE_SEARCH_FAILED' };

const state = (db: mongo.Db) => db.collection<SearchState>('placesearches');

// Lease a single provider request across all workers, Web and MCP. Use Mongo's
// clock, and keep the slot for a full second *after* the request completes.
// If the worker dies the lease outlasts the HTTP timeout.
async function reserve(db: mongo.Db) {
  const owner = randomUUID();
  const available = { $lte: [{ $ifNull: ['$expiresAt', new Date(0)] }, '$$NOW'] };
  const lock = await state(db).findOneAndUpdate(
    { _id: 'provider' },
    [
      {
        $set: {
          owner: { $cond: [available, owner, '$owner'] },
          expiresAt: { $cond: [available, { $add: ['$$NOW', timeoutMs + 5000] }, '$expiresAt'] },
        },
      },
    ],
    { upsert: true, returnDocument: 'after' }
  );
  if (lock?.owner !== owner) return;
  return async (cooldown: number) => {
    await state(db).updateOne({ _id: 'provider', owner }, [
      { $set: { expiresAt: { $add: ['$$NOW', cooldown] } } },
    ]);
  };
}

function endpoint() {
  const env = getEnv();
  const url = new URL(env.NOMINATIM_SEARCH_URL?.trim() || publicEndpoint);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (
    url.username ||
    url.password ||
    url.hash ||
    !(url.protocol === 'https:' || (local && url.protocol === 'http:'))
  )
    throw Error('Invalid place search endpoint');
  return url;
}

async function readResponse(response: Response) {
  const reader = response.body?.getReader();
  if (!reader) throw Error('Empty search response');
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 512_000) {
        await reader.cancel();
        throw Error('Search response too large');
      }
      chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
  } finally {
    reader.releaseLock();
  }
}

export async function searchPlaces(
  db: mongo.Db,
  actorId: string,
  input: z.infer<typeof placeSearchInput>
): Promise<Lookup> {
  try {
    const now = Date.now();
    const minute = Math.floor(now / 60000);
    const quota = await state(db).findOneAndUpdate(
      { _id: 'rate:' + digest(actorId) + ':' + minute },
      { $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date((minute + 2) * 60000) } },
      { upsert: true, returnDocument: 'after' }
    );
    if (!quota?.count || quota.count > 15) return { error: 'RATE_LIMITED' };
    const search = prepareSearch(input);
    const local = airportResults(input.query, search);
    if (local) return local;
    const url = endpoint();
    search.params.forEach((v, k) => url.searchParams.set(k, v));
    // Never store the caller's raw query or trip context. Include the effective
    // city restriction even if two queries produce the same upstream URL.
    const _id = 'results:' + digest(JSON.stringify([resultCacheVersion, url.href, search.city]));
    const cached = await state(db).findOne({ _id, expiresAt: { $gt: new Date(now) } });
    if (cached?.results) return cached.results;
    const release = await reserve(db);
    if (!release) return { error: 'RATE_LIMITED' };
    let cooldown = 1100;
    try {
      const response = await fetch(url, {
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          Accept: 'application/json',
          'User-Agent': `TravelBudget/${process.env.APP_VERSION ?? 'dev'} (travel itinerary search; https://budget.mhhung.com)`,
        },
      });
      if (response.status === 429 || response.status === 503) {
        const retry = response.headers.get('Retry-After');
        const seconds = retry ? Number(retry) : NaN;
        const delay = Number.isFinite(seconds)
          ? seconds * 1000
          : Date.parse(retry ?? '') - Date.now();
        cooldown = Math.max(60_000, Number.isFinite(delay) ? Math.min(delay, 86400000) : 0);
        return { error: 'RATE_LIMITED' };
      }
      if (!response.ok) return { error: 'PLACE_SEARCH_FAILED' };
      const results = searchResults(await readResponse(response), search);
      await state(db).updateOne(
        { _id },
        { $set: { results, expiresAt: new Date(Date.now() + 86400000) } },
        { upsert: true }
      );
      return results;
    } finally {
      await release(cooldown);
    }
  } catch {
    // Do not log user queries, provider replies or URLs containing a hosted key.
    return { error: 'PLACE_SEARCH_FAILED' };
  }
}
