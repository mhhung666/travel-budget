// @vitest-environment node
import { createHash, randomBytes } from 'node:crypto';
import { mongo } from 'mongoose';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/mcp/route';
import { dbConnect } from '@/lib/mongodb';

vi.mock('@/lib/mongodb', () => ({ dbConnect: vi.fn() }));
vi.mock('@/lib/env', () => ({
  getEnv: () => ({ JWT_SECRET: 'mcp-test-signing-secret-never-used-externally' }),
}));

const actor = new mongo.ObjectId();
const peer = new mongo.ObjectId();
const trip = new mongo.ObjectId();
const tripId = trip.toHexString();
const other = new mongo.ObjectId().toHexString();
const token = randomBytes(32).toString('hex');
const tokenHash = createHash('sha256').update(token).digest('hex');
const grant = {
  actorId: actor.toHexString(),
  tokenHash,
  expiresAt: new Date(Date.now() + 3600000).toISOString(),
  trips: [
    { tripId, scopes: ['itinerary:read', 'budget:read'] },
    { tripId: other, scopes: ['itinerary:read'] },
  ],
};
function post(body: unknown, headers: Record<string, string> = {}) {
  return POST(
    new Request('http://127.0.0.1:3000/api/mcp', {
      method: 'POST',
      headers: {
        accept: 'application/json, text/event-stream',
        'content-type': 'application/json',
        authorization: 'Bearer ' + token,
        ...headers,
      },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    })
  );
}
const rpc = (method: string, params: object = {}) =>
  post({ jsonrpc: '2.0', id: 0, method, params }).then((r) => r.json());
const call = (name: string, args: object = {}) => rpc('tools/call', { name, arguments: args });

beforeEach(() => {
  vi.stubEnv('APP_URL', '');
  vi.stubEnv('MCP_LOCAL_GRANTS', JSON.stringify([grant]));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

describe('P1 local MCP transport', () => {
  it('is disabled by default and in production even with a grant', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    expect((await post({})).status).toBe(404);
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('MCP_LOCAL_GRANTS', '');
    expect((await post({})).status).toBe(404);
    vi.stubEnv('MCP_LOCAL_GRANTS', 'invalid');
    expect((await post({})).status).toBe(404);
  });
  it('rejects cookies, unrelated tokens, expired and ambiguous grants before DB access', async () => {
    for (const authorization of ['', 'Bearer mobile.jwt.signature', 'Bearer ' + '0'.repeat(64)]) {
      const res = await post({}, { authorization, cookie: 'session=web' });
      expect(res.status).toBe(401);
      expect(res.headers.get('www-authenticate')).toBe('Bearer');
      expect(res.headers.get('cache-control')).toBe('no-store');
    }
    for (const config of [
      [{ ...grant, expiresAt: new Date(0).toISOString() }],
      [grant, grant],
      [],
    ]) {
      vi.stubEnv('MCP_LOCAL_GRANTS', JSON.stringify(config));
      expect((await post({})).status).toBe(401);
    }
    expect(dbConnect).not.toHaveBeenCalled();
  });
  it('rejects untrusted origins, nonlocal hosts and unsupported transport headers', async () => {
    expect((await post({}, { origin: 'https://example.org' })).status).toBe(403);
    expect((await post({}, { host: 'example.org' })).status).toBe(403);
    expect((await post({}, { 'content-type': 'text/plain' })).status).toBe(415);
    expect((await post({}, { accept: 'application/json' })).status).toBe(406);
    expect((await post({}, { 'mcp-protocol-version': 'invalid' })).status).toBe(400);
    expect((await post('字'.repeat(6000))).status).toBe(413);
    expect(await (await post('{')).json()).toMatchObject({ error: { code: -32700 } });
    expect(await (await post([])).json()).toMatchObject({ error: { code: -32600 } });
  });
  it('negotiates stateless JSON, accepts notifications and advertises only read tools', async () => {
    const init = await rpc('initialize', {
      protocolVersion: '2025-11-25',
      capabilities: {},
      clientInfo: { name: 'test', version: 'dev' },
    });
    expect(init).toMatchObject({
      id: 0,
      result: { protocolVersion: '2025-11-25', capabilities: { tools: { listChanged: false } } },
    });
    const notification = await post({ jsonrpc: '2.0', method: 'notifications/initialized' });
    expect(notification.status).toBe(202);
    expect(await notification.text()).toBe('');
    expect(await rpc('ping')).toEqual({ id: 0, jsonrpc: '2.0', result: {} });
    const { tools } = (await rpc('tools/list')).result;
    expect(tools.map((t: { name: string }) => t.name)).toEqual([
      'list_trips',
      'get_itinerary',
      'get_my_budget',
    ]);
    for (const t of tools)
      expect(t).toMatchObject({
        annotations: { readOnlyHint: true, destructiveHint: false },
        inputSchema: { type: 'object', additionalProperties: false },
      });
    expect(tools[1]).toMatchObject({
      description: expect.stringContaining('day.place'),
      outputSchema: {
        type: 'object',
        properties: { days: { items: { properties: { place: {}, placeNeedsReview: {} } } } },
      },
    });
    expect(await call('budget.set')).toMatchObject({ error: { code: -32602 } });
    expect(await rpc('resources/read')).toMatchObject({ error: { code: -32601 } });
    expect(dbConnect).not.toHaveBeenCalled();
  });
  it('fails closed on unauthorized trips, insufficient scopes, caller IDs and invalid ranges', async () => {
    for (const id of [other, new mongo.ObjectId().toHexString()]) {
      expect((await call('get_my_budget', { tripId: id })).result.content[0].text).toBe(
        'NOT_FOUND'
      );
    }
    for (const args of [
      { actorId: peer.toString() },
      { tripId: 'share' },
      { from: '2026-02-30', to: '2026-03-01' },
      { from: '2026-02-01' },
      { from: '2026-02-01', to: '2026-02-15' },
      { afterDay: -1 },
      { today: '2028-02-29' },
      { localTime: '10:00' },
      { today: '2027-02-29', localTime: '10:00' },
      { today: '2028-02-29', localTime: '24:00' },
      { today: '2028-02-29', localTime: '08:30', afterDay: 1 },
      { today: '2028-02-29', localTime: '08:30', from: '2028-02-29', to: '2028-02-29' },
    ]) {
      expect((await call('get_itinerary', { tripId, ...args })).result.content[0].text).toBe(
        'INVALID_ARGUMENTS'
      );
    }
    expect((await call('list_trips', { actorId: peer.toString() })).result.isError).toBe(true);
    expect((await call('list_trips', { today: '2027-02-29' })).result.isError).toBe(true);
    expect((await call('get_my_budget', { tripId, today: '2027-02-29' })).result.isError).toBe(
      true
    );
    expect(dbConnect).not.toHaveBeenCalled();
  });
});

// Exercise the real transaction wrapper and budget calculator with only the DB driver replaced.
function fixture() {
  const parent = {
    _id: trip,
    name: 'Test trip',
    hashCode: 'private',
    baseCurrency: 'JPY',
    startDate: new Date('2027-01-09'),
    members: [
      { user: actor, budget: { baseCurrency: 'JPY', total: 100, categories: [] } },
      { user: peer, budget: { baseCurrency: 'JPY', total: 987654, categories: [] } },
    ],
  };
  const day = {
    _id: new mongo.ObjectId(),
    trip,
    dayNumber: 3,
    revision: 7,
    title: 'Ski',
    content: 'private',
    activities: ['22:00', '08:00'].map((time) => ({
      _id: new mongo.ObjectId(),
      title: 'Train',
      type: 'transport',
      time,
      endDayOffset: time === '22:00' ? 1 : null,
      confirmationCode: 'private',
      attachments: [{ key: 'private' }],
      note: 'private',
      revision: 2,
    })),
  };
  const rows: Record<string, object[]> = {
    trips: [parent],
    itinerarydays: [day],
    expenses: [
      {
        category: 'food',
        amount: 100,
        splits: [
          { user: actor, shareAmount: 33.33 },
          { user: peer, shareAmount: 66.67 },
        ],
      },
      { category: 'shopping', amount: 20, splits: [{ user: peer, shareAmount: 20 }] },
    ],
  };
  const find = vi.fn((name: string, _filter: object) => {
    const cursor = { sort: () => cursor, limit: () => cursor, toArray: async () => rows[name] };
    return cursor;
  });
  const findTrip = vi.fn(async (): Promise<typeof parent | null> => parent);
  const session = {
    withTransaction: (work: () => Promise<unknown>) => work(),
    commitTransaction: vi.fn(),
  };
  const db = {
    client: { withSession: (work: (s: typeof session) => unknown) => work(session) },
    collection: (name: string) => ({
      findOne: name === 'trips' ? findTrip : async () => null,
      find: (filter: object) => find(name, filter),
    }),
  };
  vi.mocked(dbConnect).mockResolvedValue({ connection: { db } } as unknown as Awaited<
    ReturnType<typeof dbConnect>
  >);
  return { findTrip, find, rows, parent, day };
}

describe('P1 MCP private reads', () => {
  it('limits listing to currently granted memberships and projects a safe response', async () => {
    const { find } = fixture();
    const { result } = await call('list_trips');
    expect(find).toHaveBeenCalledWith('trips', {
      _id: { $in: [trip, new mongo.ObjectId(other)] },
      'members.user': actor,
      expenseDeliveryDeleting: { $ne: true },
    });
    expect(result.structuredContent.trips).toEqual([
      {
        tripId,
        name: 'Test trip',
        role: 'member',
        archived: false,
        baseCurrency: 'JPY',
        startDate: '2027-01-09',
        endDate: null,
        scopes: grant.trips[0].scopes,
      },
    ]);
    expect(JSON.parse(result.content[0].text)).toEqual(result.structuredContent);
  });
  it('preserves day numbers, local dates, order and overnight offsets without private fields', async () => {
    const { find, rows, day } = fixture();
    const { result } = await call('get_itinerary', {
      tripId,
      from: '2027-01-10',
      to: '2027-01-12',
    });
    expect(find).toHaveBeenCalledWith('itinerarydays', {
      trip,
      dayNumber: { $gt: 0, $gte: 2, $lte: 4 },
    });
    expect(result.structuredContent.days[0]).toMatchObject({
      date: '2027-01-11',
      dayNumber: 3,
      revision: 7,
      activities: [{ time: '08:00' }, { time: '22:00', endDayOffset: 1 }],
    });
    expect(JSON.stringify(result)).not.toMatch(/private|confirmationCode|attachments|note/);
    rows.itinerarydays = Array.from({ length: 15 }, (_, i) => ({ ...day, dayNumber: i + 2 }));
    const page = (await call('get_itinerary', { tripId, afterDay: 1 })).result.structuredContent;
    expect(page.days).toHaveLength(14);
    expect(page.nextAfterDay).toBe(15);
  });
  it('reads day.place from legacy provider evidence in both text and structured results', async () => {
    const { day, rows } = fixture();
    rows.itinerarydays = [
      {
        ...day,
        location: {
          name: 'Sisa Chorakhe Yai',
          country_code: 'TH',
          display_name: '素万那普国际机场, Sisa Chorakhe Yai, private',
          lat: 13.681,
          lon: 100.747,
          placeReview: 'unresolved',
          placeBackfill: 'old',
        },
      },
    ];
    const { result } = await call('get_itinerary', { tripId, placeQuery: 'BKK' });
    expect(result.structuredContent).toMatchObject({
      days: [
        {
          place: {
            id: 'iata:BKK',
            name: '素萬那普國際機場',
            type: 'airport',
            level: 'poi',
            parentId: 'admin:TH-11',
            admin1: { id: 'admin:TH-11' },
          },
        },
      ],
      placeMatches: [{ id: 'iata:BKK' }],
    });
    expect(JSON.parse(result.content[0].text)).toEqual(result.structuredContent);
    expect(JSON.stringify(result)).not.toMatch(
      /private|display_name|picker|placeNeedsReview|placeBackfill|Sisa Chorakhe Yai|"(lat|lon)":/
    );
    const noAccess = await call('get_itinerary', { tripId, includePlaceCoordinates: true });
    expect(noAccess.result.isError).toBe(true);
    expect(JSON.stringify(noAccess)).not.toMatch(/13.681|100.747/);
  });
  it('uses the authenticated share, ledger and revision without peer data', async () => {
    fixture();
    const { result } = await call('get_my_budget', { tripId });
    expect(result.structuredContent).toMatchObject({
      tripId,
      ledger: { baseCurrency: 'JPY', moneyScale: 2 },
      revision: expect.stringMatching(/^[a-f0-9]{64}$/),
      budget: { total: 100 },
      progress: { totalSpent: 33.33, remaining: 66.67 },
    });
    expect(JSON.stringify(result)).not.toMatch(/987654|shopping|private/);
  });
  it('isolates simultaneous grants, including tool discovery, without using the client actor', async () => {
    fixture();
    const second = randomBytes(32).toString('hex');
    const otherGrant = {
      ...grant,
      actorId: peer.toString(),
      tokenHash: createHash('sha256').update(second).digest('hex'),
      trips: [{ tripId, scopes: ['budget:read'] }],
    };
    vi.stubEnv('MCP_LOCAL_GRANTS', JSON.stringify([grant, otherGrant]));
    const asPeer = (method: string, params = {}) =>
      post({ jsonrpc: '2.0', id: 2, method, params }, { authorization: 'Bearer ' + second }).then(
        (r) => r.json()
      );
    const [mine, theirs] = await Promise.all([
      call('get_my_budget', { tripId }),
      asPeer('tools/call', { name: 'get_my_budget', arguments: { tripId } }),
    ]);
    expect(mine.result.structuredContent.budget.total).toBe(100);
    expect(theirs.result.structuredContent.budget.total).toBe(987654);
    expect(
      (await asPeer('tools/list')).result.tools.map((tool: { name: string }) => tool.name)
    ).toEqual(['list_trips', 'get_my_budget']);
    expect(
      (await asPeer('tools/call', { name: 'get_itinerary', arguments: { tripId } })).result
        .content[0].text
    ).toBe('NOT_FOUND');
  });
  it('rechecks membership on every call, hiding both removed trips and DB errors', async () => {
    const { findTrip } = fixture();
    expect((await call('get_my_budget', { tripId })).result.isError).toBeUndefined();
    findTrip.mockResolvedValue(null);
    for (const name of ['get_itinerary', 'get_my_budget']) {
      expect((await call(name, { tripId })).result.content[0].text).toBe('NOT_FOUND');
    }
    findTrip.mockRejectedValue(new Error('secret detail'));
    expect((await call('get_itinerary', { tripId })).result.content[0].text).toBe('READ_FAILED');
  });
});
