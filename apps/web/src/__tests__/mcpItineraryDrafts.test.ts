// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { mongo } from 'mongoose';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { dbConnect } from '@/lib/mongodb';
import { type OAuthGrant, tripAccess } from '@/lib/mcp/access';
import { callTool, listTools } from '@/lib/mcp/tools';
import { decideItinerary, inspectProposal, itineraryReview } from '@/lib/mcp/itineraryDrafts';
import {
  editDay,
  itineraryProposalSchema,
  overlaps,
  type CalendarDay,
  type DayProposal,
  type ItineraryProposal,
} from '@/lib/mcp/itineraryProposal';
import { appendImportDay } from '@/lib/ai/itineraryImportDay';
import { rescheduleInTransaction } from '@/lib/itineraryWrite';

vi.mock('@/lib/mongodb', () => ({ dbConnect: vi.fn() }));
vi.mock('@/lib/ai/itineraryImportDay', () => ({ appendImportDay: vi.fn() }));
vi.mock('@/lib/itineraryWrite', () => ({
  readItineraryAdmin: async (
    db: mongo.Db,
    _actor: string,
    _trip: string,
    work: (s: object, parent: object, options: () => object) => unknown
  ) => work({}, (await db.collection('trips').findOne({})) ?? {}, () => ({})),
  rescheduleInTransaction: vi.fn(),
}));
const trip = new mongo.ObjectId(),
  actor = new mongo.ObjectId(),
  dayId = new mongo.ObjectId(),
  activityId = new mongo.ObjectId();
const actorId = actor.toHexString(),
  tripId = trip.toHexString();
const grant: OAuthGrant = {
  actorId,
  clientId: 'demo',
  grantId: randomUUID(),
  trips: [{ tripId, scopes: ['itinerary:read', 'itinerary:draft'] }],
};
const dates = { startDate: '2027-01-10', endDate: '2027-01-14' };
const current: CalendarDay = {
  _id: dayId,
  dayNumber: 1,
  revision: 3,
  activities: [
    {
      _id: activityId,
      revision: 1,
      title: 'Train',
      type: 'ground_transport',
      time: '23:30',
      endTime: '01:30',
      endDayOffset: 1,
      note: 'private note',
      confirmationCode: 'private booking',
      attachments: [
        {
          key: 'private file',
          contentType: 'application/pdf',
          size: 10,
          uploadedBy: actor,
          uploadedAt: new Date(),
        },
      ],
    },
  ],
};
const append: Extract<DayProposal, { kind: 'append' }> = {
  kind: 'append',
  date: '2027-01-11',
  dayTitle: 'Arrival',
  expectedDay: null,
  activities: [{ title: 'Breakfast', type: 'food', time: '08:00', endTime: '09:00' }],
};
const reschedule: Extract<DayProposal, { kind: 'reschedule' }> = {
  kind: 'reschedule',
  date: '2027-01-10',
  expectedDay: { id: dayId.toHexString(), revision: 3 },
  activityId: activityId.toHexString(),
  expectedActivityRevision: 1,
  time: '22:30',
  endTime: '02:00',
  endDayOffset: 1,
};
const proposal: ItineraryProposal = {
  tripId,
  requestId: randomUUID(),
  expectedStartDate: dates.startDate,
  expectedEndDate: dates.endDate,
  days: [append, reschedule],
};
const form = (decision = 'apply') => {
  const f = new FormData();
  for (const [key, value] of Object.entries({
    decision,
    'dayTitle:0': 'Arrival',
    'title:0': 'Breakfast',
    'time:0': '08:30',
    'endTime:0': '09:30',
    'endDate:0': '',
    'location:0': 'Cafe',
  }))
    f.set(key, value);
  return f;
};
const issuer = 'https://budget.example';
const redirectUri = 'https://demo.example/callback';
beforeEach(() => {
  vi.stubEnv('APP_URL', issuer);
  vi.stubEnv(
    'MCP_OAUTH_CLIENTS',
    JSON.stringify([{ id: 'demo', name: 'Demo', redirectUris: [redirectUri] }])
  );
  vi.mocked(appendImportDay).mockResolvedValue({
    status: 'success',
    date: append.date,
    addedActivities: 1,
  });
  vi.mocked(rescheduleInTransaction).mockResolvedValue({ status: 'committed' } as Awaited<
    ReturnType<typeof rescheduleInTransaction>
  >);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

it('limits proposal discovery to an OAuth trip with both permissions', async () => {
  expect(listTools(grant).map((t) => [t.name, t.annotations.readOnlyHint])).toEqual([
    ['list_trips', true],
    ['get_itinerary', true],
    ['propose_itinerary', false],
    ['get_draft_status', true],
  ]);
  expect(tripAccess.safeParse([{ tripId, scopes: ['itinerary:draft'] }]).success).toBe(false);
  expect(listTools({ actorId, trips: grant.trips })).toHaveLength(2);
  expect(await callTool(grant, 'confirm_itinerary', proposal)).toBeNull();
  expect(await callTool(grant, 'activity.delete', proposal)).toBeNull();
});
it('rejects hidden fields, deletions, duplicate dates, unversioned edits and empty proposals', () => {
  for (const days of [
    [],
    [append, append],
    [{ ...append, kind: 'delete' }],
    [{ ...append, dayTitle: undefined }],
    [{ ...reschedule, expectedActivityRevision: undefined }],
    [{ ...reschedule, note: 'private' }],
    ...['attachments', 'confirmationCode', 'note', 'confirmed', 'location'].map((key) => [
      { ...append, activities: [{ ...append.activities[0], [key]: 'private' }] },
    ]),
  ]) {
    expect(itineraryProposalSchema.safeParse({ ...proposal, days }).success).toBe(false);
  }
  expect(itineraryProposalSchema.safeParse(proposal).success).toBe(true);
});
it('checks expected absence, revisions, availability, capacity and trip dates before accepting', () => {
  const inspect = (operation: DayProposal, days = [current]) =>
    inspectProposal({ ...proposal, days: [operation] }, dates, days);
  expect(inspect(append)).toMatchObject({ rows: [{ overlap: false }] });
  expect(inspect({ ...append, date: reschedule.date })).toEqual({ error: 'RESOURCE_CHANGED' });
  expect(inspect({ ...reschedule, expectedActivityRevision: 2 })).toEqual({
    error: 'RESOURCE_CHANGED',
  });
  expect(
    inspect({ ...reschedule, expectedDay: { ...reschedule.expectedDay, revision: 2 } })
  ).toEqual({ error: 'RESOURCE_CHANGED' });
  expect(inspect({ ...append, date: '2027-01-15' })).toEqual({ error: 'DATE_OUTSIDE_TRIP' });
  expect(inspectProposal(proposal, { ...dates, endDate: '2027-01-13' }, [current])).toEqual({
    error: 'TRIP_DATES_CHANGED',
  });
  expect(
    inspect(
      {
        ...append,
        date: reschedule.date,
        expectedDay: reschedule.expectedDay,
        dayTitle: undefined,
      },
      [{ ...current, activities: Array(15).fill(current.activities![0]) }]
    )
  ).toEqual({ error: 'ACTIVITY_LIMIT' });
  expect(inspect({ ...reschedule, endDayOffset: null })).toEqual({ error: 'END_DATE_REQUIRED' });
  expect(inspect({ ...reschedule, endDayOffset: 5 })).toEqual({ error: 'DATE_OUTSIDE_TRIP' });
  expect(JSON.stringify(inspect(reschedule))).not.toContain('private');
});
it('detects overnight and same-proposal overlaps without flagging adjacent activities or the edited activity', () => {
  const earlier = { ...append.activities[0], time: '01:00', endTime: '03:00' };
  expect(overlaps({ ...append, activities: [earlier] }, 2, [current])).toBe(true);
  expect(overlaps({ ...append, activities: [{ ...earlier, time: '01:30' }] }, 2, [current])).toBe(
    false
  );
  expect(overlaps({ ...append, activities: [earlier, earlier] }, 2, [])).toBe(true);
  expect(overlaps(reschedule, 1, [current])).toBe(false);
});
it('warns on both dates when only the proposed new times overlap across midnight', () => {
  const arrival = { ...append, activities: [{ ...append.activities[0], time: '01:45' }] };
  expect(
    inspectProposal({ ...proposal, days: [arrival, reschedule] }, dates, [current])
  ).toMatchObject({
    rows: [{ overlap: true }, { overlap: true }],
  });
});
it('derives a signed calendar offset from the reviewed end date and ignores unrelated form fields', () => {
  const f = form();
  f.set('endDate:0', '2027-01-12');
  f.set('activityId', 'other');
  f.set('confirmationCode', 'private');
  expect(editDay(reschedule, f)).toEqual({
    ...reschedule,
    time: '08:30',
    endTime: '09:30',
    endDayOffset: 2,
  });
  f.append('time:0', '14:00');
  expect(editDay(reschedule, f)).toBeFalsy();
});

function fixture() {
  const parent = { _id: trip, name: 'Ski', ...dates, members: [{ user: actor, role: 'admin' }] };
  const access = {
    ...grant,
    _id: grant.grantId,
    resource: issuer + '/api/mcp',
    clientName: 'Demo',
    redirectUri,
    generation: 1,
    authVersion: 0,
    expiresAt: new Date(Date.now() + 7 * 86400000),
    revokedAt: null as Date | null,
  };
  let record: Record<string, unknown> | undefined;
  const days = [current];
  const session = {
    withTransaction: (work: () => Promise<unknown>) => work(),
    commitTransaction: vi.fn(),
    inTransaction: () => true,
  };
  const collections = {
    users: { findOne: () => ({ authVersion: 0 }) },
    trips: {
      find: () => ({ sort: () => ({ toArray: () => [parent] }) }),
      findOne: () => parent,
      findOneAndUpdate: (q: { members: { $elemMatch: { role: string } } }) =>
        q.members.$elemMatch.role === parent.members[0].role ? parent : null,
    },
    mcpoauthgrants: {
      findOne: (q: { _id: string }) => (!access.revokedAt && q._id === access._id ? access : null),
      updateOne: () => ({ matchedCount: 1 }),
    },
    mcpoauthlimits: { findOneAndUpdate: () => ({ count: 1 }) },
    expenses: { findOne: () => null },
    payments: { findOne: () => null },
    itinerarydays: { find: () => ({ toArray: () => days }), findOne: () => current },
    mcpitinerarydrafts: {
      insertOne: (row: Record<string, unknown>) => {
        record = row;
      },
      findOne: (filter: Record<string, unknown>) =>
        record && Object.entries(filter).every(([k, v]) => record![k] === v) ? record : null,
      updateOne: (
        filter: { rows: { $elemMatch: { date: string } } },
        update: { $set: { 'rows.$.status': string } }
      ) => {
        const row = (record!.rows as { date: string; status: string }[]).find(
          (r) => r.date === filter.rows.$elemMatch.date && r.status === 'pending'
        );
        if (row) row.status = update.$set['rows.$.status'];
        return { matchedCount: row ? 1 : 0 };
      },
    },
  };
  const db = {
    client: { withSession: (work: (s: typeof session) => unknown) => work(session) },
    collection: (name: keyof typeof collections) => collections[name],
  } as unknown as mongo.Db;
  vi.mocked(dbConnect).mockResolvedValue({ connection: { db } } as unknown as Awaited<
    ReturnType<typeof dbConnect>
  >);
  const open = async () => {
    const result = await callTool(grant, 'propose_itinerary', proposal);
    expect(result).toMatchObject({ structuredContent: { status: 'pending' } });
    const { draftId } = JSON.parse(result!.content[0].text);
    const review = await itineraryReview(db, actorId, draftId);
    expect(JSON.stringify([record, review, result])).not.toContain('private');
    expect(review?.days).toHaveLength(2);
    const decide = (date: string, data = form()) =>
      decideItinerary(
        db,
        { actorId, tripId, id: draftId, operationId: review!.operationId, date },
        data
      );
    const status = () => callTool(grant, 'get_draft_status', { tripId, draftId });
    return { draftId, decide, status };
  };
  return { db, days, parent, access, open };
}
it.each([append, reschedule])(
  'allows a single non-overlapping $kind and no implicit multi-day write',
  async (day) => {
    const { access } = fixture();
    const direct: OAuthGrant = {
      ...grant,
      trips: [{ tripId, scopes: ['itinerary:read', 'itinerary:draft', 'itinerary:write'] }],
    };
    Object.assign(access, { trips: direct.trips, scope: direct.trips[0].scopes.join(' ') });
    const run = (days: DayProposal[]) =>
      callTool(direct, 'update_itinerary', { ...proposal, days });
    expect(await run(proposal.days)).toMatchObject({
      structuredContent: { error: 'INVALID_ARGUMENTS' },
    });
    expect(
      await run([{ ...append, activities: [{ ...append.activities[0], time: '01:00' }] }])
    ).toMatchObject({ structuredContent: { error: 'ITINERARY_OVERLAP' } });
    const result = await run([day]);
    expect(result?.structuredContent).toEqual({
      status: 'applied',
      tripId,
      requestId: proposal.requestId,
    });
    expect(await run([day])).toEqual(result);
    expect(day.kind === 'append' ? appendImportDay : rescheduleInTransaction).toHaveBeenCalledTimes(
      1
    );
  }
);
it('applies only confirmed days, recovers the same result, and preserves private fields in the transaction', async () => {
  const { db, open } = fixture();
  const { draftId, decide, status } = await open();
  expect(await itineraryReview(db, new mongo.ObjectId().toHexString(), draftId)).toBeNull();
  expect(await callTool(grant, 'propose_itinerary', { ...proposal, days: [append] })).toMatchObject(
    { content: [{ text: 'REQUEST_ID_REUSED' }] }
  );
  expect(appendImportDay).not.toHaveBeenCalled();
  expect(rescheduleInTransaction).not.toHaveBeenCalled();
  expect(await decide(append.date)).toBe('applied');
  expect(await decide(append.date)).toBe('applied');
  expect(appendImportDay).toHaveBeenCalledTimes(1);
  expect(await status()).toMatchObject({
    structuredContent: { status: 'partial', days: [{ status: 'applied' }, { status: 'pending' }] },
  });
  expect(await decide(reschedule.date)).toBe('applied');
  expect(vi.mocked(rescheduleInTransaction).mock.calls[0][3].activity).toMatchObject({
    note: 'private note',
    confirmationCode: 'private booking',
    title: 'Train',
  });
  expect(await status()).toMatchObject({ structuredContent: { status: 'applied' } });
  expect(await callTool(grant, 'propose_itinerary', proposal)).toMatchObject({
    structuredContent: { draftId, status: 'applied' },
  });
});
it('rechecks overlaps after editing, records conflicts independently and never replays a discarded day', async () => {
  const { open, parent } = fixture();
  const { decide, status } = await open();
  const edited = form();
  edited.set('time:0', '01:20');
  expect(await decide(append.date, edited)).toBe('overlap');
  expect(appendImportDay).not.toHaveBeenCalled();
  edited.set('acceptOverlap', 'on');
  expect(await decide(append.date, edited)).toBe('applied');
  parent.endDate = '2027-01-13';
  expect(await decide(reschedule.date)).toBe('conflict');
  expect(await status()).toMatchObject({
    structuredContent: { status: 'partial', days: [{ status: 'applied' }, { status: 'conflict' }] },
  });
  expect(rescheduleInTransaction).not.toHaveBeenCalled();
});
it('rejects revocation and admin demotion at confirmation, and scopes discard to its own day', async () => {
  const { open, parent, access } = fixture();
  const { decide, status } = await open();
  expect(await decide(reschedule.date, form('discard'))).toBe('discarded');
  expect(await decide(reschedule.date)).toBe('discarded');
  parent.members[0].role = 'member';
  await expect(decide(append.date)).rejects.toThrow('FORBIDDEN');
  expect(await status()).toMatchObject({ content: [{ text: 'NOT_FOUND' }] });
  parent.members[0].role = 'admin';
  access.revokedAt = new Date();
  await expect(decide(append.date)).rejects.toThrow('FORBIDDEN');
  expect(appendImportDay).not.toHaveBeenCalled();
});
it('expires unapplied dates after 24 hours', async () => {
  vi.useFakeTimers();
  const { open } = fixture();
  const { decide, status } = await open();
  vi.advanceTimersByTime(86400000);
  expect(await decide(append.date)).toBe('expired');
  expect(await status()).toMatchObject({ structuredContent: { status: 'expired' } });
  expect(appendImportDay).not.toHaveBeenCalled();
});
