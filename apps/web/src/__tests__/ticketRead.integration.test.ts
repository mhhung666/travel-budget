// @vitest-environment node
import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import { afterAll, beforeAll, beforeEach, it, expect, vi, describe } from 'vitest';
const mock = vi.hoisted(() => ({ userId: '', head: vi.fn(), sign: vi.fn() }));
vi.mock('@/lib/auth', () => ({ getSession: async () => ({ userId: mock.userId }) }));
vi.mock('@/lib/mongodb', () => ({ dbConnect: async () => {} }));
vi.mock('@/lib/storage', () => ({
  headObject: mock.head,
  presignGet: mock.sign,
  GET_TTL_SECONDS: 300,
}));
import { getTicketWallet, getTicketView } from '@/actions/ticket.actions';
import { mobileTickets } from '@/lib/mobile/itinerary';
import { receiptAttachmentId } from '@/lib/receiptRead';
import { withLedgerV2 } from '@/lib/ledger';
const uri = process.env.MONGODB_MEMBER_TEST_URI;
const allowed = process.env.MONGODB_MEMBER_TEST_ALLOW_WRITES === '1';
if ((uri || allowed) && !(uri && allowed))
  throw new Error('Explicit isolated test URI and write opt-in required');
const oid = () => new mongoose.Types.ObjectId();
const actor = oid(),
  stranger = oid(),
  trip = oid(),
  activity = oid(),
  other = oid();
const key = 'itinerary/' + trip + '/boarding.png',
  id = receiptAttachmentId(key);
const file = { key, contentType: 'image/png', size: 400 };
const user = String(actor),
  group = String(trip),
  stop = String(activity);
const link = 'https://objects.example.test/ticket?temporary=true';
const view = () => withLedgerV2(() => mobileTickets(user, group, stop, id));
describe.skipIf(!uri || !allowed)('private ticket wallet in isolated MongoDB', () => {
  let owned = false;
  beforeAll(async () => {
    await mongoose.connect(uri!, {
      dbName: 'tb_ticket_' + randomUUID().replaceAll('-', ''),
      autoIndex: false,
      autoCreate: false,
      serverSelectionTimeoutMS: 5000,
    });
    const db = mongoose.connection.db!;
    expect(await db.listCollections().toArray()).toHaveLength(0);
    await db.createCollection('verification_owner');
    owned = true;
  });
  afterAll(async () => {
    if (owned) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  beforeEach(async () => {
    mock.userId = user;
    mock.head.mockReset().mockResolvedValue(file);
    mock.sign.mockReset().mockResolvedValue(link);
    const db = mongoose.connection.db!;
    await db.collection('trips').replaceOne(
      { _id: trip },
      {
        hashCode: 'tripsabc',
        members: [{ user: actor, role: 'member' }],
        baseCurrency: 'JPY',
        startDate: new Date('2028-02-28'),
      },
      { upsert: true }
    );
    await db.collection('itinerarydays').replaceOne(
      { trip },
      {
        trip,
        dayNumber: 2,
        activities: [
          { _id: activity, title: 'Flight', type: 'flight', time: '07:00', attachments: [file] },
          { _id: other, title: 'Hotel', type: 'accommodation', confirmationCode: 'PNR-1' },
          { _id: oid(), title: 'No booking', type: 'other', confirmationCode: '  ' },
        ],
      },
      { upsert: true }
    );
  });
  it('lists code-only bookings and whitelisted metadata without storage requests', async () => {
    const list = await withLedgerV2(() => mobileTickets(user, group));
    expect(list).toMatchObject({
      tripId: group,
      items: [
        { activityId: stop, date: '2028-02-29', files: [{ id }] },
        { confirmationCode: 'PNR-1', files: [] },
      ],
    });
    expect(JSON.stringify(list)).not.toContain(key);
    expect(await getTicketWallet('tripsabc')).toEqual({ success: true, data: list });
    expect(mock.sign).not.toHaveBeenCalled();
    expect(mock.head).not.toHaveBeenCalled();
  });
  it('includes details-only bookings on both platforms and enables the Muse shortcut for admins only', async () => {
    const db = mongoose.connection.db!;
    const details = {
      kind: 'car',
      fields: { pickup: 'Terminal 1', dropoff: 'Central', vehicle: 'Compact' },
    };
    await db.collection('itinerarydays').updateOne(
      { trip },
      {
        $set: {
          'activities.2.ticketDetails': details,
          'activities.2.endDayOffset': 2,
          'activities.2.endTime': '09:20',
          'activities.2.location': { name: 'Station', lat: 12, lon: 15 },
        },
      }
    );
    const list = await withLedgerV2(() => mobileTickets(user, group));
    expect(list).not.toHaveProperty('canSuggest');
    expect(list).toMatchObject({
      items: [
        {},
        {},
        {
          ticketDetails: details,
          endTime: '09:20',
          endDayOffset: 2,
          locationName: 'Station',
          files: [],
        },
      ],
    });
    expect(JSON.stringify(list)).not.toContain('"lat"');
    expect(await getTicketWallet('tripsabc')).toEqual({ success: true, data: list });
    await db.collection('trips').updateOne({ _id: trip }, { $set: { 'members.0.role': 'admin' } });
    expect(await getTicketWallet('tripsabc')).toEqual({
      success: true,
      data: { ...list, canSuggest: true },
    });
    expect(mock.sign).not.toHaveBeenCalled();
  });
  it('enforces membership, native IDs and activity binding', async () => {
    mock.userId = String(stranger);
    expect(await getTicketWallet('tripsabc')).toMatchObject({ success: false, code: 'NOT_FOUND' });
    for (const args of [
      [user, 'tripsabc', stop],
      [String(stranger), group, stop],
      [user, group, String(other)],
      [user, group, 'malformed'],
    ]) {
      await expect(
        withLedgerV2(() => mobileTickets(args[0], args[1], args[2], id))
      ).rejects.toMatchObject({ status: 404 });
    }
    expect(mock.sign).not.toHaveBeenCalled();
  });
  it('uses no-store signatures and does not expose raw keys', async () => {
    const result = await getTicketView(group, stop, id);
    expect(result).toMatchObject({ success: true, data: { id, url: link, activityId: stop } });
    expect(JSON.stringify(result)).not.toContain(key);
    expect(mock.sign).toHaveBeenCalledWith('receipts', key, { noStore: true });
  });
  it.each(['member', 'activity'])('rereads after signing on loss of %s', async (which) => {
    mock.sign.mockImplementationOnce(async () => {
      const db = mongoose.connection.db!;
      if (which === 'member')
        await db.collection('trips').updateOne({ _id: trip }, { $set: { members: [] } });
      else await db.collection('itinerarydays').updateOne({ trip }, { $set: { activities: [] } });
      return link;
    });
    await expect(view()).rejects.toMatchObject({ status: 404 });
    expect(mock.sign).toHaveBeenCalledTimes(1);
  });
  it('refuses changed objects and untrusted attachment metadata', async () => {
    mock.head.mockResolvedValueOnce({ ...file, size: 410 });
    await expect(view()).rejects.toMatchObject({ status: 404 });
    await mongoose.connection
      .db!.collection('itinerarydays')
      .updateOne(
        { trip },
        { $set: { 'activities.0.attachments.0.key': 'itinerary/' + oid() + '/file.pdf' } }
      );
    await expect(view()).rejects.toMatchObject({ status: 503 });
    expect(mock.sign).not.toHaveBeenCalled();
  });
});
