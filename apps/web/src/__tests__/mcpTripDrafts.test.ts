// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { mongo } from 'mongoose';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { activityDetail, undoActivity } from '@/lib/mcp/activityDetail';
import { dbConnect } from '@/lib/mongodb';
import { callTool, listTools } from '@/lib/mcp/tools';
import { decideTrip, tripReview } from '@/lib/mcp/tripDrafts';
import { allTripAccess, tripScopes, type OAuthGrant, type TripScope } from '@/lib/mcp/access';

vi.mock('@/lib/mongodb', () => ({ dbConnect: vi.fn() }));
vi.mock('@/lib/env', () => ({ getEnv: () => ({ JWT_SECRET: 'trip-settings-test-only' }) }));

const actorId = new mongo.ObjectId().toHexString();
const grantId = randomUUID();
const clientId = 'muse';
const redirectUri = 'https://muse.ai/api/hatch/oauth/callback';
const issuer = 'https://budget.example';
const scopes: TripScope[] = [
  'trip-create:draft',
  'trip-create:write',
  'trip-settings:read',
  'trip-settings:draft',
  'trip-settings:write',
];
const creationScopes = scopes.slice(0, 2);
const grant: OAuthGrant = { actorId, grantId, clientId, trips: [], creationScopes };
const create = {
  requestId: randomUUID(),
  name: 'Ski',
  baseCurrency: 'JPY',
  startDate: '2027-01-12',
  endDate: '2027-01-18',
  destination: { name: 'Aizu', displayName: 'Aizu, Japan', lat: 37.5, lon: 139.9 },
};
const now = Date.now();
const drafts = new Map<string, mongo.Document>();
const trips = new Map<string, mongo.Document>();
const receipts = new Map<string, mongo.Document>();
let active: TripScope[];
let revoked: boolean;
const session = { withTransaction: (work: () => unknown) => work() };
const fence = vi.fn(() => ({ matchedCount: 1 }));
const db = {
  client: { withSession: (work: (s: typeof session) => unknown) => work(session) },
  collection(name: string) {
    if (name === 'users')
      return {
        findOne: () => ({ authVersion: 0 }),
        updateMany: (query: mongo.Document, update: mongo.Document, opts: mongo.Document) => {
          expect(opts.session).toBe(session);
          expect(query).toEqual({
            _id: { $in: [new mongo.ObjectId(actorId)] },
            isVirtual: { $ne: true },
          });
          expect(update).toEqual({ $inc: { expenseDeliveryFence: 1 } });
          return { matchedCount: 1 };
        },
      };
    if (name === 'mcpoauthlimits') return { findOneAndUpdate: () => ({ count: 1 }) };
    if (name === 'mcpoauthgrants')
      return {
        findOne: (q: mongo.Document) =>
          revoked || q._id !== grantId || q.clientId !== clientId
            ? null
            : {
                _id: grantId,
                actorId,
                clientId,
                redirectUri,
                generation: 1,
                authVersion: 0,
                scope: ['trips:read', ...active].join(' '),
                allTripScopes: active,
                expiresAt: new Date(now + 2 * 86400000),
              },
        updateOne: fence,
      };
    if (name === 'expenses' || name === 'payments') return { findOne: () => null };
    if (name === 'photos' || name === 'itinerarydays')
      return { find: () => ({ sort: () => ({ toArray: () => [] }), toArray: () => [] }) };
    if (name === 'trips')
      return {
        find: (q: mongo.Document) => ({
          sort: () => ({
            toArray: () =>
              [...trips.values()].filter((t) =>
                q._id.$in.some((id: mongo.ObjectId) => id.equals(t._id))
              ),
          }),
        }),
        insertOne: (v: mongo.Document) => trips.set(v._id.toString(), v),
        findOne: (q: mongo.Document) => trips.get(q._id.toString()),
        findOneAndUpdate: (q: mongo.Document) => trips.get(q._id.toString()),
        updateOne: (q: mongo.Document, u: mongo.Document) =>
          Object.assign(trips.get(q._id.toString())!, u.$set),
      };
    if (name !== 'mutationrequests' && name !== 'mcptripdrafts') throw new Error(name);
    const rows = name === 'mutationrequests' ? receipts : drafts;
    return {
      insertOne: (v: mongo.Document) => rows.set(v._id, { ...v }),
      findOne: (q: mongo.Document) => {
        const v = rows.get(q._id);
        return v &&
          Object.entries(q).every(([k, x]) =>
            k === 'purgeAt' ? v[k] > (x as { $gt: Date }).$gt : v[k] === x
          )
          ? { ...v }
          : null;
      },
      updateOne: (q: mongo.Document, u: mongo.Document, opts: mongo.Document) => {
        const row = rows.get(q._id)!;
        expect(opts.session).toBe(session);
        if (u.$set.restoredAt)
          expect(q).toMatchObject({
            actorId,
            status: 'applied',
            restoredAt: { $exists: false },
            'audit.undo.requestId': row.audit.undo.requestId,
          });
        else
          expect(q).toMatchObject({
            actorId,
            operationId: row.operationId,
            status: 'pending',
            expiresAt: { $gt: expect.any(Date) },
          });
        Object.assign(row, u.$set);
        return { matchedCount: 1 };
      },
    };
  },
} as unknown as mongo.Db;
beforeEach(() => {
  active = [...scopes];
  revoked = false;
  drafts.clear();
  trips.clear();
  receipts.clear();
  fence.mockClear();
  vi.stubEnv('APP_URL', issuer);
  vi.mocked(dbConnect).mockResolvedValue({ connection: { db } } as unknown as Awaited<
    ReturnType<typeof dbConnect>
  >);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});
const call = async (tool: string, args: object, auth = grant) =>
  (await callTool(auth, tool, args))!.structuredContent as mongo.Document;
const form = (data: Record<string, string>) => {
  const f = new FormData();
  for (const [key, value] of Object.entries(data)) f.set(key, value);
  return f;
};
const identity = (id: string) => ({ actorId, id, operationId: drafts.get(id)!.operationId });
async function setup() {
  const { tripId } = await call('create_trip', create);
  const auth = { ...grant, trips: allTripAccess(active, [{ id: tripId, isAdmin: true }]) };
  const settings = await call('get_trip_settings', { tripId }, auth);
  expect(settings).toMatchObject({
    tripId,
    name: 'Ski',
    baseCurrency: 'JPY',
    destination: create.destination,
    revision: expect.any(String),
  });
  expect(settings).not.toHaveProperty('hashCode');
  expect(settings).not.toHaveProperty('members');
  const update = {
    tripId,
    requestId: randomUUID(),
    expectedRevision: settings.revision,
    changes: { name: 'Aizu' },
  };
  return { auth, tripId, update };
}
it('supports creation without an existing trip, while keeping creation out of individual grants', async () => {
  expect(listTools(grant).map((t) => t.name)).toEqual([
    'list_trips',
    'propose_trip_create',
    'create_trip',
    'get_draft_status',
  ]);
  const full = {
    ...grant,
    trips: allTripAccess(
      [...tripScopes],
      [{ id: new mongo.ObjectId().toHexString(), isAdmin: true }]
    ),
  };
  expect(listTools(full)).toHaveLength(49);
  expect(listTools(full).filter((t) => t.annotations.destructiveHint)).toHaveLength(18);
  expect(full.trips[0].scopes).not.toContain('trip-create:write');
  expect(await call('create_trip', create, { ...full, creationScopes: undefined })).toMatchObject({
    error: 'NOT_FOUND',
  });
  for (const extra of [
    { baseCurrency: 'AAA' },
    { name: ' ' },
    { startDate: '2027-02-30' },
    { endDate: '2027-01-01' },
    { actorId },
    { members: [] },
    { destination: { ...create.destination, lon: 181 } },
  ])
    expect(await call('create_trip', { ...create, ...extra })).toMatchObject({
      error: 'INVALID_ARGUMENTS',
    });
  expect(trips.size).toBe(0);
});
it('binds a first-trip draft to the owner, lets them edit it, and resolves status without a trip ID', async () => {
  const pending = await call('propose_trip_create', create);
  const { draftId } = pending;
  expect(pending).toMatchObject({
    tripId: null,
    status: 'pending',
    reviewUrl: issuer + '/settings/assistants/trips/' + draftId,
  });
  expect(await call('propose_trip_create', create)).toEqual(pending);
  expect(await call('create_trip', create)).toMatchObject({ error: 'REQUEST_ID_REUSED' });
  expect(await call('get_draft_status', { draftId })).toEqual(pending);
  expect(
    await call('get_draft_status', { draftId }, { ...grant, grantId: randomUUID() })
  ).toMatchObject({ error: 'NOT_FOUND' });
  expect(await tripReview(db, new mongo.ObjectId().toHexString(), draftId)).toBeNull();
  expect(trips.size).toBe(0);
  const apply = form({
    decision: 'apply',
    name: 'Snow',
    description: 'Family',
    startDate: '2027-01-12',
    endDate: '2027-01-19',
    baseCurrency: 'USD',
  });
  const saved = await decideTrip(db, identity(draftId), apply);
  expect(saved).toEqual({ status: 'applied', tripId: [...trips.keys()][0] });
  expect(await decideTrip(db, identity(draftId), apply)).toEqual(saved);
  expect(await call('get_draft_status', { draftId })).toMatchObject({
    status: 'applied',
    tripId: [...trips.keys()][0],
  });
  expect([...trips.values()][0]).toMatchObject({
    name: 'Snow',
    description: 'Family',
    baseCurrency: 'JPY',
    members: [{ role: 'admin' }],
  });
  expect(trips.size).toBe(1);
  expect(receipts.size).toBe(1);
  expect(fence).toHaveBeenCalledWith(
    expect.anything(),
    { $inc: { draftFence: 1 } },
    { session, signal: expect.any(AbortSignal), maxTimeMS: expect.any(Number) }
  );
});
it('replays direct writes, guards partial dates, and preserves omitted settings', async () => {
  const { auth, tripId, update } = await setup();
  expect(await call('create_trip', create)).toMatchObject({ status: 'applied', tripId });
  expect(await call('create_trip', { ...create, name: 'Changed' })).toMatchObject({
    error: 'REQUEST_ID_REUSED',
  });
  for (const changes of [
    { startDate: '2027-01-19' },
    { baseCurrency: 'USD' },
    { archived: true },
    { members: [] },
    {},
  ])
    expect(await call('update_trip', { ...update, changes }, auth)).toMatchObject({
      error: 'INVALID_ARGUMENTS',
    });
  expect(await call('update_trip', { ...update, changes: { name: 'Ski' } }, auth)).toMatchObject({
    error: 'NO_CHANGES',
  });
  for (let i = 0; i < 2; i++)
    expect(await call('update_trip', update, auth)).toMatchObject({ status: 'applied', tripId });
  expect(trips.get(tripId)).toMatchObject({
    name: 'Aizu',
    destinationLocation: { name: 'Aizu' },
    baseCurrency: 'JPY',
  });
  expect(await call('update_trip', { ...update, requestId: randomUUID() }, auth)).toMatchObject({
    error: 'RESOURCE_CHANGED',
  });
  expect(await call('get_draft_status', { draftId: [...drafts.keys()][0] })).toMatchObject({
    error: 'NOT_FOUND',
  });
  expect(receipts.size).toBe(2);
});
it('rejects stale drafts and hides edits from non-admins, even with an old grant', async () => {
  const { auth, tripId, update } = await setup();
  const { draftId } = await call('propose_trip_update', update, auth);
  const apply = form({ decision: 'apply', name: 'Tokyo' });
  expect(await call('get_draft_status', { draftId }, auth)).toMatchObject({ error: 'NOT_FOUND' });
  trips.get(tripId)!.members[0].role = 'member';
  expect(await call('get_trip_settings', { tripId }, auth)).toMatchObject({ error: 'NOT_FOUND' });
  await expect(decideTrip(db, identity(draftId), apply)).rejects.toThrow('FORBIDDEN');
  trips.get(tripId)!.members[0].role = 'admin';
  trips.get(tripId)!.description = 'Edited by someone else';
  expect(await decideTrip(db, identity(draftId), apply)).toEqual({ status: 'conflict', tripId });
  expect(trips.get(tripId)!.name).toBe('Ski');
});
it('only edits reviewed keys and supports clearing the end date or map pin', async () => {
  const { auth, tripId, update } = await setup();
  const { draftId } = await call(
    'propose_trip_update',
    { ...update, changes: { endDate: null, destination: null } },
    auth
  );
  const decide = (endDate: string) =>
    decideTrip(db, identity(draftId), form({ decision: 'apply', endDate, name: 'Ignore me' }));
  expect(await decide('2027-01-10')).toBe('invalid');
  expect(await decide('')).toEqual({ status: 'applied', tripId });
  expect(trips.get(tripId)).toMatchObject({
    name: 'Ski',
    endDate: null,
    destinationLocation: null,
  });
});
it('does not write after downgrade, discard, expiration or revocation', async () => {
  const { draftId } = await call('propose_trip_create', create);
  const discard = () => decideTrip(db, identity(draftId), form({ decision: 'discard' }));
  active = [];
  await expect(discard()).rejects.toThrow('FORBIDDEN');
  active = [...scopes];
  expect(await discard()).toEqual({ status: 'discarded', tripId: null });
  const other = await call('propose_trip_create', { ...create, requestId: randomUUID() });
  revoked = true;
  expect(await tripReview(db, actorId, other.draftId)).toBeNull();
  revoked = false;
  vi.useFakeTimers();
  vi.advanceTimersByTime(86400001);
  expect(await decideTrip(db, identity(other.draftId), form({ decision: 'apply' }))).toMatchObject({
    status: 'expired',
  });
  expect(trips.size).toBe(0);
});

it('undoes only a reviewed trip name with its committed version and a live admin role', async () => {
  const { auth, tripId, update } = await setup();
  const { draftId } = await call('propose_trip_update', update, auth);
  await decideTrip(db, identity(draftId), form({ decision: 'apply', name: 'Tokyo' }));
  const target = { source: 'trip', id: draftId };
  expect(await activityDetail(db, actorId, target)).toMatchObject({
    canUndo: true,
    changes: [{ field: 'name', before: 'Ski', after: 'Tokyo' }],
  });
  trips.get(tripId)!.members[0].role = 'member';
  await expect(undoActivity(db, actorId, target)).rejects.toThrow('FORBIDDEN');
  trips.get(tripId)!.members[0].role = 'admin';
  await undoActivity(db, actorId, target);
  await undoActivity(db, actorId, target);
  expect(trips.get(tripId)!.name).toBe('Ski');
  expect(receipts.size).toBe(3);
});
it('refuses to undo a trip change if another admin has edited the trip', async () => {
  const { auth, tripId, update } = await setup();
  const { draftId } = await call('propose_trip_update', update, auth);
  await decideTrip(db, identity(draftId), form({ decision: 'apply', name: 'Tokyo' }));
  trips.get(tripId)!.name = 'Later name';
  await expect(undoActivity(db, actorId, { source: 'trip', id: draftId })).rejects.toThrow(
    'CONFLICT'
  );
  expect(trips.get(tripId)!.name).toBe('Later name');
});
