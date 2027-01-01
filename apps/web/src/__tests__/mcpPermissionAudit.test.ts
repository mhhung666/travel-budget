// @vitest-environment node
import bcrypt from 'bcryptjs';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { mongo } from 'mongoose';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST as mcp } from '@/app/api/mcp/route';
import { POST as token } from '@/app/oauth/token/route';
import { dbConnect } from '@/lib/mongodb';
import {
  prerequisites,
  requiresAcknowledgement,
  scopeLabels,
  tripScopes,
  validScopes,
  type OAuthGrant,
  type TripScope,
} from '@/lib/mcp/access';
import { activityFeatures } from '@/lib/mcp/activity';
import type { ActivityChange } from '@/lib/mcp/activityChanges';
import { checklistReview, decideChecklist } from '@/lib/mcp/checklistDrafts';
import { features } from '@/lib/mcp/permissions';
import { listTools } from '@/lib/mcp/tools';
import { authorizationRequest, hash, oauthConfig } from '@/lib/mcp/oauth/config';
import {
  approve,
  approveUpgrade,
  editPermissions,
  memberTrips,
  pendingUpgrade,
  revokeGrant,
  selection,
} from '@/lib/mcp/oauth/grants';

const mocks = vi.hoisted(() => ({
  db: null as unknown as mongo.Db,
}));

vi.mock('@/lib/mongodb', () => ({
  dbConnect: vi.fn(async () => ({ connection: { db: mocks.db } })),
}));

function cloneDoc<T>(value: T): T {
  if (value === null || typeof value !== 'object') return value;
  if (value instanceof Date) return new Date(value.getTime()) as T;
  if (value instanceof mongo.ObjectId) return new mongo.ObjectId(value.toHexString()) as T;
  if (Array.isArray(value)) return value.map((item) => cloneDoc(item)) as T;
  const copy: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) copy[key] = cloneDoc(entry);
  return copy as T;
}

function getPathValues(doc: unknown, parts: string[]): unknown[] {
  if (parts.length === 0) return [doc];
  if (doc === null || doc === undefined || typeof doc !== 'object') return [];
  if (Array.isArray(doc)) return doc.flatMap((item) => getPathValues(item, parts));
  const [head, ...rest] = parts;
  const next = (doc as Record<string, unknown>)[head];
  if (rest.length === 0) return next === undefined ? [] : [next];
  return getPathValues(next, rest);
}

function setPath(doc: Record<string, unknown>, path: string, value: unknown) {
  const parts = path.split('.');
  let cur = doc;
  for (let i = 0; i < parts.length - 1; i++) {
    const key = parts[i];
    if (!cur[key] || typeof cur[key] !== 'object') cur[key] = {};
    cur = cur[key] as Record<string, unknown>;
  }
  cur[parts[parts.length - 1]] = value;
}

function sameValue(a: unknown, b: unknown): boolean {
  if (a instanceof mongo.ObjectId && b instanceof mongo.ObjectId) return a.equals(b);
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
  return a === b;
}

function matches(doc: Record<string, unknown>, filter: Record<string, unknown>): boolean {
  for (const [key, expected] of Object.entries(filter)) {
    if (key === '$or') {
      if (!(expected as Record<string, unknown>[]).some((sub) => matches(doc, sub))) return false;
      continue;
    }
    if (key === '$and') {
      if (!(expected as Record<string, unknown>[]).every((sub) => matches(doc, sub))) return false;
      continue;
    }
    const values = getPathValues(doc, key.split('.'));
    const actual = values.length <= 1 ? values[0] : values;
    if (
      expected &&
      typeof expected === 'object' &&
      !(expected instanceof Date) &&
      !(expected instanceof mongo.ObjectId)
    ) {
      const ops = expected as Record<string, unknown>;
      if ('$elemMatch' in ops) {
        const sub = ops.$elemMatch as Record<string, unknown>;
        const arr = Array.isArray(actual) ? actual : [];
        if (
          !arr.some(
            (item) =>
              item && typeof item === 'object' && matches(item as Record<string, unknown>, sub)
          )
        )
          return false;
        continue;
      }
      if ('$in' in ops) {
        const list = ops.$in as unknown[];
        const flat = values.flatMap((v) => (Array.isArray(v) ? v : [v]));
        if (!flat.some((a) => list.some((b) => sameValue(a, b)))) return false;
        continue;
      }
      if ('$gt' in ops) {
        const rhs = ops.$gt as Date | number;
        const lhs = actual instanceof Date ? actual.getTime() : (actual as number);
        const cmp = rhs instanceof Date ? rhs.getTime() : rhs;
        if (!(lhs > cmp)) return false;
        continue;
      }
      if ('$ne' in ops) {
        const flat = values.flatMap((v) => (Array.isArray(v) ? v : [v]));
        if (flat.some((v) => sameValue(v, ops.$ne))) return false;
        continue;
      }
      if ('$exists' in ops) {
        const exists = values.length > 0;
        if (exists !== ops.$exists) return false;
        continue;
      }
    }
    const flat = values.flatMap((v) => (Array.isArray(v) ? v : [v]));
    if (
      !flat.some((v) => sameValue(v, expected)) &&
      !(values.length === 0 && expected === undefined)
    )
      return false;
  }
  return true;
}

function applyUpdate(doc: Record<string, unknown>, update: Record<string, unknown>) {
  if (update.$set) {
    for (const [k, v] of Object.entries(update.$set as Record<string, unknown>))
      setPath(doc, k, cloneDoc(v));
  }
  if (update.$inc) {
    for (const [k, v] of Object.entries(update.$inc as Record<string, number>))
      setPath(doc, k, ((getPathValues(doc, k.split('.'))[0] as number | undefined) ?? 0) + v);
  }
}

function createMemoryDb() {
  const tables = new Map<string, Record<string, unknown>[]>();
  const rowsOf = (name: string) => {
    let rows = tables.get(name);
    if (!rows) {
      rows = [];
      tables.set(name, rows);
    }
    return rows;
  };
  const session = {
    commitTransaction: async () => {},
    abortTransaction: async () => {},
    withTransaction: async <T>(work: () => Promise<T>) => {
      const snapshot = new Map<string, Record<string, unknown>[]>();
      for (const [k, v] of tables)
        snapshot.set(
          k,
          v.map((doc) => cloneDoc(doc))
        );
      try {
        return await work();
      } catch (err) {
        tables.clear();
        for (const [k, v] of snapshot) tables.set(k, v);
        throw err;
      }
    },
  };

  const makeCollection = (name: string) => ({
    findOne: async (filter: Record<string, unknown> = {}) => {
      const hit = rowsOf(name).find((doc) => matches(doc, filter));
      return hit ? cloneDoc(hit) : null;
    },
    findOneAndUpdate: async (
      filter: Record<string, unknown>,
      update: Record<string, unknown>,
      options?: { upsert?: boolean; returnDocument?: string }
    ) => {
      const rows = rowsOf(name);
      const idx = rows.findIndex((doc) => matches(doc, filter));
      if (idx === -1) {
        if (!options?.upsert) return null;
        const next: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(filter)) {
          if (
            v === null ||
            typeof v !== 'object' ||
            v instanceof Date ||
            v instanceof mongo.ObjectId
          )
            next[k] = cloneDoc(v);
        }
        if (update.$setOnInsert)
          Object.assign(next, cloneDoc(update.$setOnInsert as Record<string, unknown>));
        applyUpdate(next, update);
        rows.push(next);
        return cloneDoc(next);
      }
      const doc = rows[idx];
      applyUpdate(doc, update);
      return cloneDoc(doc);
    },
    find: (
      filter: Record<string, unknown> = {},
      options?: { projection?: { members?: { $elemMatch?: Record<string, unknown> } } }
    ) => {
      // memberTrips uses MongoDB's $elemMatch projection to read only the actor's role.
      const memberFilter = options?.projection?.members?.$elemMatch;
      let result = rowsOf(name)
        .filter((doc) => matches(doc, filter))
        .map((doc) => {
          const row = cloneDoc(doc);
          if (memberFilter && Array.isArray(row.members)) {
            const member = row.members.find((entry) => matches(entry, memberFilter));
            if (member) row.members = [member];
            else delete row.members;
          }
          return row;
        });
      const cursor = {
        sort: (spec: Record<string, number>) => {
          const entries = Object.entries(spec);
          result = [...result].sort((a, b) => {
            for (const [field, dir] of entries) {
              const av = getPathValues(a, field.split('.'))[0];
              const bv = getPathValues(b, field.split('.'))[0];
              const an =
                typeof av === 'boolean'
                  ? av
                    ? 1
                    : 0
                  : av instanceof Date
                    ? av.getTime()
                    : av instanceof mongo.ObjectId
                      ? av.toHexString()
                      : ((av as number | string) ?? '');
              const bn =
                typeof bv === 'boolean'
                  ? bv
                    ? 1
                    : 0
                  : bv instanceof Date
                    ? bv.getTime()
                    : bv instanceof mongo.ObjectId
                      ? bv.toHexString()
                      : ((bv as number | string) ?? '');
              if (an < bn) return -dir;
              if (an > bn) return dir;
            }
            return 0;
          });
          return cursor;
        },
        limit: (n: number) => {
          result = result.slice(0, n);
          return cursor;
        },
        toArray: async () => result,
      };
      return cursor;
    },
    insertOne: async (doc: Record<string, unknown>) => {
      const rows = rowsOf(name);
      const copy = cloneDoc(doc);
      if (copy._id === undefined) copy._id = new mongo.ObjectId();
      if (rows.some((r) => sameValue(r._id, copy._id))) {
        const err = new Error('E11000 duplicate key') as Error & { code: number };
        err.code = 11000;
        throw err;
      }
      rows.push(copy);
      return { insertedId: copy._id };
    },
    updateOne: async (filter: Record<string, unknown>, update: Record<string, unknown>) => {
      const doc = rowsOf(name).find((d) => matches(d, filter));
      if (!doc) return { matchedCount: 0, modifiedCount: 0 };
      applyUpdate(doc, update);
      return { matchedCount: 1, modifiedCount: 1 };
    },
  });

  const db = {
    client: { withSession: async <T>(fn: (s: typeof session) => Promise<T>) => fn(session) },
    collection: (name: string) => makeCollection(name),
  } as unknown as mongo.Db;

  return { db };
}

describe('P21 MCP feature & permission audit', () => {
  const secret = 'p21-audit-test-secret-01234567890123456789';
  const issuer = 'https://budget.example';
  const resource = issuer + '/api/mcp';
  const redirectUri = 'https://muse.ai/api/hatch/oauth/callback';
  const clientId = 'muse';
  const password = 'AuditPassword123!';
  const passwordHash = bcrypt.hashSync(password, 4);

  const actorObj = new mongo.ObjectId();
  const peerObj = new mongo.ObjectId();
  const tripObj = new mongo.ObjectId();
  const actorId = actorObj.toString();
  const peerId = peerObj.toString();
  const tripId = tripObj.toString();
  const actor = { userId: actorId, authVersion: 1 };

  let db: mongo.Db;

  const origSecret = process.env.JWT_SECRET;
  const origMongo = process.env.MONGODB_URI;
  const origAppUrl = process.env.APP_URL;

  beforeEach(async () => {
    process.env.JWT_SECRET = secret;
    process.env.MONGODB_URI = 'mongodb://localhost/test';
    process.env.APP_URL = issuer;
    db = createMemoryDb().db;
    mocks.db = db;
    vi.mocked(dbConnect).mockResolvedValue({ connection: { db } } as unknown as Awaited<
      ReturnType<typeof dbConnect>
    >);

    await db.collection('users').insertOne({
      _id: actorObj,
      displayName: 'Alice',
      isVirtual: false,
      authVersion: 1,
      password: passwordHash,
    });
    await db.collection('users').insertOne({
      _id: peerObj,
      displayName: 'Bob',
      isVirtual: false,
      authVersion: 1,
    });
    await db.collection('trips').insertOne({
      _id: tripObj,
      name: 'Hokkaido',
      baseCurrency: 'JPY',
      startDate: new Date('2027-02-01T00:00:00.000Z'),
      endDate: new Date('2027-02-05T00:00:00.000Z'),
      members: [
        { user: actorObj, role: 'admin', joinedAt: new Date('2026-01-01') },
        { user: peerObj, role: 'member', joinedAt: new Date('2026-01-02') },
      ],
    });
  });

  afterEach(() => {
    process.env.JWT_SECRET = origSecret;
    process.env.MONGODB_URI = origMongo;
    process.env.APP_URL = origAppUrl;
  });

  async function mcpRpc(
    accessToken: string,
    method: 'tools/list' | 'tools/call',
    params?: Record<string, unknown>
  ) {
    return mcp(
      new Request(resource, {
        method: 'POST',
        headers: {
          authorization: 'Bearer ' + accessToken,
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          'mcp-protocol-version': '2025-11-25',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      })
    );
  }

  async function redeemCode(code: string, verifier: string) {
    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: clientId,
      redirect_uri: redirectUri,
      resource,
      code,
      code_verifier: verifier,
    });
    const res = await token(
      new Request(issuer + '/oauth/token', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body,
      })
    );
    return { status: res.status, json: (await res.json()) as Record<string, string> };
  }

  async function redeemRefresh(refreshToken: string) {
    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: clientId,
      resource,
      refresh_token: refreshToken,
    });
    return token(
      new Request(issuer + '/oauth/token', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body,
      })
    );
  }

  function permForm(scopes: readonly TripScope[], extra?: Record<string, string>) {
    const data = new FormData();
    data.set('allTrips', 'on');
    data.set('permissions', JSON.stringify(scopes));
    for (const s of scopes) {
      if (requiresAcknowledgement(s)) data.set('ack:' + s, 'on');
    }
    if (extra) for (const [k, v] of Object.entries(extra)) data.set(k, v);
    return data;
  }

  it('maintains structural parity across scopes, permissions, 49 MCP tools, activity types, and all 4 locales', () => {
    // 1. Scopes & prerequisites
    expect(tripScopes).toHaveLength(37);
    expect(new Set(Object.keys(scopeLabels))).toEqual(new Set(tripScopes));
    expect(Object.keys(scopeLabels)).toHaveLength(tripScopes.length);
    expect(validScopes(tripScopes)).toBe(true);
    const scopeOrder = Object.keys(scopeLabels);
    for (const [scope, reqs] of Object.entries(prerequisites)) {
      const idx = scopeOrder.indexOf(scope);
      expect(idx).toBeGreaterThan(-1);
      for (const req of reqs ?? []) {
        expect(scopeOrder.indexOf(req)).toBeLessThan(idx);
      }
    }

    // 2. Every scope is mapped in permissions.ts features or the extra scopes
    const extraScopes = new Set<TripScope>([
      'itinerary:edit',
      'itinerary:delete',
      'itinerary:attach',
      'itinerary:places:read',
      'itinerary:places:write',
      'itinerary:attachments:read',
      'itinerary:attachments:remove',
      'itinerary:confirmation:write',
      'expenses:edit',
      'expenses:delete',
      'expenses:attach',
    ]);
    const featureScopes = new Set<TripScope>(
      features.flatMap((f) => [f.read, f.draft, f.direct].filter((s): s is TripScope => !!s))
    );
    expect(features).toHaveLength(10);
    for (const scope of tripScopes) {
      expect(featureScopes.has(scope) || extraScopes.has(scope)).toBe(true);
    }

    // 3. Full OAuth scope string & permissions JSON fit within 1024-char ceilings
    const config = oauthConfig()!;
    const fullOAuthScope = ['trips:read', ...tripScopes, 'offline_access'].join(' ');
    expect(fullOAuthScope.length).toBeLessThanOrEqual(1024);
    expect(JSON.stringify(tripScopes).length).toBeLessThanOrEqual(1024);
    const fullAuthReq = authorizationRequest(config, {
      response_type: 'code',
      client_id: clientId,
      redirect_uri: redirectUri,
      state: 'state-full',
      resource,
      code_challenge: hash('v'.repeat(50)),
      code_challenge_method: 'S256',
      scope: fullOAuthScope,
    });
    expect(fullAuthReq?.requested).toHaveLength(39);
    expect(selection(permForm(tripScopes), fullAuthReq!)).toEqual({
      allTripScopes: [...tripScopes],
    });

    for (const scope of [
      'itinerary:places:read',
      'itinerary:places:write',
      'itinerary:attachments:read',
      'itinerary:attachments:remove',
      'itinerary:confirmation:write',
    ] as const) {
      const form = permForm(tripScopes);
      expect(form.get('ack:' + scope)).toBe('on');
      form.delete('ack:' + scope);
      expect(selection(form, fullAuthReq!)).toBeNull();
    }
    // 4. 49 MCP tools (12 read-only, 1 attachment, 18 propose, 18 direct) & admin-only isolation
    const fullAdminGrant: OAuthGrant = {
      actorId,
      clientId,
      grantId: randomUUID(),
      creationScopes: tripScopes.filter((s) => s.startsWith('trip-create:')),
      trips: [{ tripId, scopes: tripScopes.filter((s) => !s.startsWith('trip-create:')) }],
    };
    const adminTools = listTools(fullAdminGrant);
    expect(adminTools).toHaveLength(49);
    expect(adminTools.filter((t) => t.annotations.readOnlyHint)).toHaveLength(12);
    expect(adminTools.filter((t) => t.annotations.destructiveHint)).toHaveLength(18);
    expect(adminTools.filter((t) => t.name.startsWith('propose_'))).toHaveLength(18);

    const contract = readFileSync(resolve(process.cwd(), 'docs/plans/EXTERNAL_AI.md'), 'utf8')
      .split('## 工具契約')[1]
      .split('上表合計')[0];
    const documented = contract
      .split('\n')
      .filter((line) => line.startsWith('| '))
      .flatMap((line) => [...line.split('|')[1].matchAll(/`([a-z_]+)`/g)].map((m) => m[1]));
    expect(documented.sort()).toEqual(adminTools.map((tool) => tool.name).sort());
    for (const tool of adminTools) {
      const read = /^(get_|list_|search_)/.test(tool.name);
      const upload = tool.name === 'prepare_attachment_upload';
      expect(tool.annotations, tool.name).toEqual({
        readOnlyHint: read,
        destructiveHint: !read && !upload && !tool.name.startsWith('propose_'),
        idempotentHint: true,
        openWorldHint: tool.name === 'search_itinerary_places',
      });
    }
    for (const [name, maxItems] of [
      ['propose_itinerary', 14],
      ['update_itinerary', 1],
      ['propose_itinerary_batch', 10],
      ['append_itinerary_batch', 10],
    ] as const) {
      expect(adminTools.find((tool) => tool.name === name)?.inputSchema, name).toMatchObject({
        properties: { days: { minItems: 1, maxItems } },
      });
    }

    // 5. All 4 locales define every scopeLabel, permission feature/hint, activityFeature, and ActivityChange field
    const activityChangeFields: ActivityChange['field'][] = [
      'total',
      'categoryBudget',
      'name',
      'description',
      'startDate',
      'endDate',
      'destination',
      'currency',
      'activity',
      'noteChanged',
      'confirmationChanged',
      'ticketsChanged',
      'pinChanged',
      'pinRemoved',
      'payerChanged',
      'dayTitle',
      'amount',
      'payer',
      'shares',
      'date',
      'category',
      'payment',
      'receipts',
      'itineraryDays',
      'checklistTitle',
      'checklistItem',
      'noteText',
      'notePinned',
      'originalAmount',
      'rate',
    ];
    const getNested = (obj: Record<string, unknown>, path: string) =>
      path
        .split('.')
        .reduce<unknown>(
          (cur, key) =>
            cur && typeof cur === 'object' ? (cur as Record<string, unknown>)[key] : undefined,
          obj
        );

    for (const locale of ['zh', 'zh-CN', 'en', 'jp']) {
      const json = JSON.parse(
        readFileSync(resolve(process.cwd(), 'src/i18n/messages', locale + '.json'), 'utf8')
      ) as {
        assistants: Record<string, unknown>;
        itinerary: Record<string, unknown>;
        activity: Record<string, unknown>;
      };
      const assistants = json.assistants;
      expect(assistants.created).toContain('{date}');
      expect(assistants.slidingExpires).toContain('{date}');
      expect(assistants.offline).toContain('90');
      for (const key of ['prompt', 'upgradePrompt']) {
        expect(getNested(assistants, 'transition.' + key)).toContain('{name}');
      }
      for (const key of [
        'presetFullHint',
        'confirmHint',
        'selectAll',
        'acceptUpgrade',
        'reauthHint',
        'next',
        'upgradeConnector',
        'upgradeMatch',
        'upgradeFallback',
        'upgradeExpired',
        'switchHint',
      ]) {
        expect(typeof getNested(assistants, 'permissions.' + key)).toBe('string');
      }
      for (const labelKey of Object.values(scopeLabels)) {
        expect(typeof getNested(assistants, labelKey)).toBe('string');
      }
      for (const f of features) {
        expect(typeof getNested(assistants, 'permissions.features.' + f.name)).toBe('string');
        expect(typeof getNested(assistants, 'permissions.hints.' + f.name)).toBe('string');
      }
      for (const f of activityFeatures) {
        expect(typeof getNested(assistants, 'permissions.features.' + f)).toBe('string');
      }
      for (const field of activityChangeFields) {
        expect(typeof getNested(assistants, 'activity.fields.' + field)).toBe('string');
      }
      for (const key of [
        'title',
        'body',
        'endpointLabel',
        'connectHint',
        'connectUnavailable',
        'copy',
        'copied',
        'failed',
        'another',
        'card',
        'changes',
        'approve',
        'approveHint',
        'try',
        'example',
      ]) {
        expect(typeof getNested(assistants, 'transition.' + key)).toBe('string');
      }
      expect(typeof getNested(json.itinerary, 'activities.title')).toBe('string');
      expect(typeof getNested(json.itinerary, 'activities.locationName')).toBe('string');
      expect(typeof json.activity.itineraryImported).toBe('string');
    }
  });

  async function authorizeAllTrips(scopes: TripScope[], user = actor, offline = false) {
    const config = oauthConfig()!;
    const verifier = 'audit-verifier-'.padEnd(50, 'x');
    const request = authorizationRequest(config, {
      response_type: 'code',
      client_id: clientId,
      redirect_uri: redirectUri,
      state: 'audit',
      resource,
      code_challenge: hash(verifier),
      code_challenge_method: 'S256',
      scope: ['trips:read', ...scopes, ...(offline ? ['offline_access'] : [])].join(' '),
    })!;
    const grantId = randomUUID();
    const code = await approve(db, config, request, user, { allTripScopes: scopes }, grantId);
    const { status, json: pair } = await redeemCode(code!, verifier);
    expect(status).toBe(200);
    const refresh = async () => {
      const response = await redeemRefresh(pair.refresh_token);
      expect(response.status).toBe(200);
      const renewed = await response.json();
      expect(renewed.access_token).toEqual(expect.any(String));
      expect(renewed.access_token).not.toBe(pair.access_token);
      pair.access_token = renewed.access_token;
      pair.refresh_token = renewed.refresh_token;
    };
    const names = async () => {
      const response = await mcpRpc(pair.access_token, 'tools/list');
      expect(response.status).toBe(200);
      const body = (await response.json()) as { result: { tools: { name: string }[] } };
      return body.result.tools.map((tool) => tool.name);
    };
    const call = async (name: string, args: Record<string, unknown>) => {
      const response = await mcpRpc(pair.access_token, 'tools/call', { name, arguments: args });
      expect(response.status).toBe(200);
      const body = (await response.json()) as {
        result: { structuredContent: Record<string, unknown> };
      };
      return body.result.structuredContent;
    };
    return { config, grantId, names, call, refresh };
  }

  it('resolves the second member’s own role while keeping account-level trip creation', async () => {
    expect(await memberTrips(db, peerId)).toMatchObject([{ id: tripId, isAdmin: false }]);
    const { names, call } = await authorizeAllTrips([...tripScopes], {
      userId: peerId,
      authVersion: 1,
    });
    const memberToolNames = await names();
    for (const adminTool of [
      'get_trip_settings',
      'propose_trip_update',
      'update_trip',
      'propose_itinerary',
      'update_itinerary',
      'propose_itinerary_edits',
      'edit_itinerary',
      'propose_itinerary_batch',
      'append_itinerary_batch',
      'propose_virtual_member',
      'create_virtual_member',
      'propose_rename_member',
      'rename_virtual_member',
    ]) {
      expect(memberToolNames).not.toContain(adminTool);
    }
    expect(memberToolNames).toEqual(
      expect.arrayContaining([
        'propose_trip_create',
        'create_trip',
        'list_checklists',
        'propose_checklist',
        'create_checklist',
        'propose_checklist_update',
        'update_checklist',
        'list_notes',
        'propose_note',
        'create_note',
        'propose_note_update',
        'update_note',
      ])
    );

    expect(await call('get_trip_settings', { tripId })).toMatchObject({ error: 'NOT_FOUND' });
  });

  it('allows a member to read checklists and notes without granting draft access', async () => {
    const { names, call } = await authorizeAllTrips(['checklists:read', 'notes:read'], {
      userId: peerId,
      authVersion: 1,
    });
    expect((await names()).sort()).toEqual(['list_checklists', 'list_notes', 'list_trips']);
    for (const name of ['list_checklists', 'list_notes']) {
      expect(await call(name, { tripId })).toMatchObject({ revision: expect.any(String) });
    }
  });

  it('keeps notes draft-only and then disabled across successive token rotations', async () => {
    const draftOnly: TripScope[] = ['checklists:read', 'notes:read', 'notes:draft'];
    const { config, grantId, names, call, refresh } = await authorizeAllTrips(
      [...draftOnly, 'notes:write'],
      actor,
      true
    );
    expect(await names()).toEqual(expect.arrayContaining(['create_note', 'update_note']));
    expect(await editPermissions(db, config, actor, grantId, 0, permForm(draftOnly))).toBe(true);
    await refresh();
    const tools = await names();
    expect(tools).not.toContain('create_note');
    expect(tools).not.toContain('update_note');
    const input = {
      tripId,
      requestId: randomUUID(),
      text: 'Train times',
      expectedRevision: (await call('list_notes', { tripId })).revision,
    };
    expect(await call('create_note', input)).toMatchObject({ error: 'NOT_FOUND' });
    const draft = await call('propose_note', input);
    expect(draft.draftId).toEqual(expect.any(String));

    expect(
      await editPermissions(db, config, actor, grantId, 1, permForm(['checklists:read']))
    ).toBe(true);
    await refresh();
    expect((await names()).sort()).toEqual(['list_checklists', 'list_trips']);
    expect(await call('list_checklists', { tripId })).toMatchObject({
      revision: expect.any(String),
    });
    expect(await call('list_notes', { tripId })).toMatchObject({ error: 'NOT_FOUND' });
    for (const tool of ['propose_note', 'create_note']) {
      expect(await call(tool, { ...input, requestId: randomUUID() })).toMatchObject({
        error: 'NOT_FOUND',
      });
    }
    expect(await call('get_draft_status', { tripId, draftId: draft.draftId })).toMatchObject({
      error: 'NOT_FOUND',
    });
  });

  it('keeps draft status available only for the retained feature after a partial downgrade', async () => {
    const retained: TripScope[] = ['checklists:read', 'checklists:draft', 'notes:read'];
    const { config, grantId, names, call } = await authorizeAllTrips([...retained, 'notes:draft']);
    const note = await call('propose_note', {
      tripId,
      requestId: randomUUID(),
      text: 'Train times',
      expectedRevision: (await call('list_notes', { tripId })).revision,
    });
    const checklist = await call('propose_checklist', {
      tripId,
      requestId: randomUUID(),
      title: 'Travel',
      kind: 'todo',
      items: ['Buy tickets'],
      expectedRevision: (await call('list_checklists', { tripId })).revision,
    });
    const status = (draft: Record<string, unknown>) =>
      call('get_draft_status', { tripId, draftId: draft.draftId });
    expect(await status(note)).toMatchObject({ status: 'pending' });
    expect(await status(checklist)).toMatchObject({ status: 'pending' });
    expect(await editPermissions(db, config, actor, grantId, 0, permForm(retained))).toBe(true);
    expect(await names()).toContain('get_draft_status');
    expect(await status(note)).toMatchObject({ error: 'NOT_FOUND' });
    expect(await status(checklist)).toMatchObject({ status: 'pending' });
  });

  it('keeps legacy grants strictly scoped without auto-expansion and blocks ungranted tool calls', async () => {
    const config = oauthConfig()!;
    const legacyScopes: TripScope[] = [
      'itinerary:read',
      'budget:read',
      'budget:draft',
      'members:read',
      'expenses:draft',
    ];
    const verifier = 'legacy-verifier-'.padEnd(50, 'x');
    const authReq = authorizationRequest(config, {
      response_type: 'code',
      client_id: clientId,
      redirect_uri: redirectUri,
      state: 'legacy',
      resource,
      code_challenge: hash(verifier),
      code_challenge_method: 'S256',
      scope: ['trips:read', ...legacyScopes].join(' '),
    })!;
    const grantId = randomUUID();
    const code = await approve(
      db,
      config,
      authReq,
      actor,
      [{ tripId, scopes: legacyScopes }],
      grantId
    );
    const { json: pair } = await redeemCode(code!, verifier);

    // tools/list must only expose the 8 legacy tools
    const listRes = await mcpRpc(pair.access_token, 'tools/list');
    expect(listRes.status).toBe(200);
    const advertised = (
      (await listRes.json()) as { result: { tools: { name: string }[] } }
    ).result.tools.map((t) => t.name);
    expect(advertised).toEqual([
      'list_trips',
      'get_itinerary',
      'get_my_budget',
      'propose_my_budget',
      'list_members',
      'propose_expense',
      'propose_expenses',
      'get_draft_status',
    ]);

    // Granted calls succeed
    expect(
      (
        (await (
          await mcpRpc(pair.access_token, 'tools/call', { name: 'list_trips', arguments: {} })
        ).json()) as { result: { isError?: boolean } }
      ).result.isError
    ).toBeUndefined();
    expect(
      (
        (await (
          await mcpRpc(pair.access_token, 'tools/call', {
            name: 'list_members',
            arguments: { tripId },
          })
        ).json()) as { result: { isError?: boolean } }
      ).result.isError
    ).toBeUndefined();

    // Ungranted newer tools (expenses read/edit, checklists, notes, trip settings, direct writes) fail with NOT_FOUND
    for (const [toolName, args] of [
      ['get_trip_settings', { tripId }],
      ['list_expenses', { tripId }],
      ['list_checklists', { tripId }],
      ['list_notes', { tripId }],
      [
        'create_checklist',
        { tripId, requestId: randomUUID(), expectedRevision: 'a'.repeat(64), title: 'X' },
      ],
      [
        'create_note',
        { tripId, requestId: randomUUID(), expectedRevision: 'a'.repeat(64), text: 'X' },
      ],
      [
        'set_my_budget',
        {
          tripId,
          requestId: randomUUID(),
          expectedRevision: 'a'.repeat(64),
          baseCurrency: 'JPY',
          setTotal: 5000,
        },
      ],
    ] as const) {
      const res = await mcpRpc(pair.access_token, 'tools/call', {
        name: toolName,
        arguments: args,
      });
      const body = (await res.json()) as {
        result: { isError?: boolean; structuredContent: { error: string } };
      };
      expect(body.result.isError).toBe(true);
      expect(body.result.structuredContent.error).toBe('NOT_FOUND');
    }

    // Cannot expand legacy grant to include checklists without reauthorize=on
    const desired: TripScope[] = [...legacyScopes, 'checklists:read'];
    expect(
      await editPermissions(db, config, actor, grantId, 0, permForm(desired, { password }))
    ).toBe(false);
    // Requesting reauthorize=on initiates an upgrade without expanding current access
    expect(
      await editPermissions(
        db,
        config,
        actor,
        grantId,
        0,
        permForm(desired, { password, reauthorize: 'on' })
      )
    ).toBe('reauthorize');
    const stillLegacy = (
      (await (await mcpRpc(pair.access_token, 'tools/list')).json()) as {
        result: { tools: { name: string }[] };
      }
    ).result.tools.map((t) => t.name);
    expect(stillLegacy).not.toContain('list_checklists');
  });

  it('enforces re-authorization, in-place downgrade, and revocation across tool discovery, actual calls, and pending drafts', async () => {
    const config = oauthConfig()!;
    const initialScopes: TripScope[] = ['budget:read', 'budget:draft', 'budget:write'];
    const verifier1 = 'first-verifier-'.padEnd(50, 'a');
    const authReq1 = authorizationRequest(config, {
      response_type: 'code',
      client_id: clientId,
      redirect_uri: redirectUri,
      state: 's1',
      resource,
      code_challenge: hash(verifier1),
      code_challenge_method: 'S256',
      scope: ['trips:read', ...initialScopes, 'offline_access'].join(' '),
    })!;
    const grantId = randomUUID();
    const code1 = await approve(
      db,
      config,
      authReq1,
      actor,
      { allTripScopes: initialScopes },
      grantId
    );
    const { json: pair1 } = await redeemCode(code1!, verifier1);
    const token1 = pair1.access_token;
    const refresh1 = pair1.refresh_token;
    expect(refresh1).toEqual(expect.any(String));

    // 1. Upgrade grant via settings to add checklists (read/draft/write) and notes (read)
    const upgradedScopes: TripScope[] = [
      ...initialScopes,
      'checklists:read',
      'checklists:draft',
      'checklists:write',
      'notes:read',
    ];
    expect(
      await editPermissions(
        db,
        config,
        actor,
        grantId,
        0,
        permForm(upgradedScopes, { password, reauthorize: 'on' })
      )
    ).toBe('reauthorize');

    // Even the first discovery during an upgrade must return the current tools.
    const first = await mcpRpc(token1, 'tools/list');
    expect(first.status).toBe(200);
    expect(first.headers.has('www-authenticate')).toBe(false);
    const preUpgradeTools = (
      (await first.json()) as {
        result: { tools: { name: string }[] };
      }
    ).result.tools.map((t) => t.name);
    expect(preUpgradeTools).not.toContain('list_checklists');
    const blockedPreRead = (await (
      await mcpRpc(token1, 'tools/call', { name: 'list_checklists', arguments: { tripId } })
    ).json()) as { result: { isError?: boolean; structuredContent: { error: string } } };
    expect(blockedPreRead.result.structuredContent.error).toBe('NOT_FOUND');

    // 2. Complete PKCE upgrade exchange
    const verifier2 = 'second-verifier-'.padEnd(50, 'b');
    const authReq2 = authorizationRequest(config, {
      response_type: 'code',
      client_id: clientId,
      redirect_uri: redirectUri,
      state: 's2',
      resource,
      code_challenge: hash(verifier2),
      code_challenge_method: 'S256',
      scope: ['trips:read', ...upgradedScopes, 'offline_access'].join(' '),
    })!;
    const offer = await pendingUpgrade(db, config, actor, authReq2);
    expect(offer).toMatchObject({ id: grantId, scopes: upgradedScopes, revision: 1 });
    const upgradeCode = await approveUpgrade(
      db,
      config,
      actor,
      authReq2,
      offer!,
      permForm(upgradedScopes, { offline_access: 'on' })
    );
    const { status: redeem2Status, json: pair2 } = await redeemCode(upgradeCode!, verifier2);
    expect(redeem2Status).toBe(200);
    const token2 = pair2.access_token;
    const refresh2 = pair2.refresh_token;
    expect(refresh2).toEqual(expect.any(String));

    // Old token family is immediately invalid; new token exposes upgraded tools & calls
    expect((await mcpRpc(token1, 'tools/list')).status).toBe(401);
    expect((await mcpRpc(token1, 'tools/call', { name: 'list_trips', arguments: {} })).status).toBe(
      401
    );
    expect((await redeemRefresh(refresh1)).status).toBe(400);

    const postUpgradeTools = (
      (await (await mcpRpc(token2, 'tools/list')).json()) as {
        result: { tools: { name: string }[] };
      }
    ).result.tools.map((t) => t.name);
    expect(postUpgradeTools).toEqual(
      expect.arrayContaining([
        'get_my_budget',
        'propose_my_budget',
        'set_my_budget',
        'list_checklists',
        'propose_checklist',
        'create_checklist',
        'propose_checklist_update',
        'update_checklist',
        'list_notes',
      ])
    );
    expect(postUpgradeTools).not.toContain('create_note');

    const checklistRead = (await (
      await mcpRpc(token2, 'tools/call', { name: 'list_checklists', arguments: { tripId } })
    ).json()) as { result: { structuredContent: { revision: string } } };
    const listRev = checklistRead.result.structuredContent.revision;

    // Create a pending checklist draft before downgrading
    const proposeRes = (await (
      await mcpRpc(token2, 'tools/call', {
        name: 'propose_checklist',
        arguments: {
          tripId,
          requestId: randomUUID(),
          expectedRevision: listRev,
          title: 'Pre-downgrade draft',
          kind: 'todo',
          items: ['Book JR Pass'],
        },
      })
    ).json()) as { result: { structuredContent: { draftId: string } } };
    const pendingDraftId = proposeRes.result.structuredContent.draftId;
    const reviewBeforeDowngrade = await checklistReview(db, actorId, pendingDraftId);
    expect(reviewBeforeDowngrade).not.toBeNull();

    // Direct checklist write succeeds while checklists:write is active
    const directCreate = (await (
      await mcpRpc(token2, 'tools/call', {
        name: 'create_checklist',
        arguments: {
          tripId,
          requestId: randomUUID(),
          expectedRevision: listRev,
          title: 'Packing list',
          kind: 'packing',
          items: ['Jacket'],
        },
      })
    ).json()) as { result: { structuredContent: { status: string } } };
    expect(directCreate.result.structuredContent.status).toBe('applied');

    // 3. In-place downgrade to read-only budget + checklists (no password needed, same token2 stays active)
    const downgradedScopes: TripScope[] = ['budget:read', 'checklists:read'];
    expect(await editPermissions(db, config, actor, grantId, 2, permForm(downgradedScopes))).toBe(
      true
    );

    const postDowngradeTools = (
      (await (await mcpRpc(token2, 'tools/list')).json()) as {
        result: { tools: { name: string }[] };
      }
    ).result.tools.map((t) => t.name);
    expect(postDowngradeTools).toEqual(['list_trips', 'get_my_budget', 'list_checklists']);

    // Retained read tools still succeed
    const stillReadable = (await (
      await mcpRpc(token2, 'tools/call', { name: 'list_checklists', arguments: { tripId } })
    ).json()) as { result: { isError?: boolean; structuredContent: { revision: string } } };
    expect(stillReadable.result.isError).toBeUndefined();

    // Downgraded tools immediately fail with NOT_FOUND
    for (const [toolName, args] of [
      ['list_notes', { tripId }],
      [
        'propose_my_budget',
        {
          tripId,
          requestId: randomUUID(),
          expectedRevision: 'a'.repeat(64),
          baseCurrency: 'JPY',
          setTotal: 1000,
        },
      ],
      [
        'set_my_budget',
        {
          tripId,
          requestId: randomUUID(),
          expectedRevision: 'a'.repeat(64),
          baseCurrency: 'JPY',
          setTotal: 1000,
        },
      ],
      [
        'propose_checklist',
        {
          tripId,
          requestId: randomUUID(),
          expectedRevision: stillReadable.result.structuredContent.revision,
          title: 'Blocked',
        },
      ],
      [
        'create_checklist',
        {
          tripId,
          requestId: randomUUID(),
          expectedRevision: stillReadable.result.structuredContent.revision,
          title: 'Blocked',
        },
      ],
    ] as const) {
      const res = await mcpRpc(token2, 'tools/call', { name: toolName, arguments: args });
      const body = (await res.json()) as { result: { structuredContent: { error: string } } };
      expect(body.result.structuredContent.error).toBe('NOT_FOUND');
    }

    // Pending draft is immediately hidden from review and blocked from applying
    expect(await checklistReview(db, actorId, pendingDraftId)).toBeNull();
    const applyForm = new FormData();
    applyForm.set('decision', 'apply');
    applyForm.set(
      'proposal',
      JSON.stringify({ title: 'Pre-downgrade draft', items: ['Book JR Pass'] })
    );
    await expect(
      decideChecklist(
        db,
        {
          actorId,
          tripId,
          id: pendingDraftId,
          operationId: reviewBeforeDowngrade!.operationId,
        },
        applyForm
      )
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    // 4. Revocation immediately blocks all MCP calls and refresh token renewal
    await revokeGrant(db, actorId, grantId);
    expect((await mcpRpc(token2, 'tools/list')).status).toBe(401);
    expect(
      (await mcpRpc(token2, 'tools/call', { name: 'list_checklists', arguments: { tripId } }))
        .status
    ).toBe(401);
    expect((await redeemRefresh(refresh2)).status).toBe(400);
  });
});
