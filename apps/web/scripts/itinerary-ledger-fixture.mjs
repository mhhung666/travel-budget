import { randomUUID } from 'node:crypto';
import { Types } from 'mongoose';

// Same three-day member trip for the browser regression and the local device harness.
// A payment today spans all three days. The four tickets belong to today's last activity.
export async function seedItineraryLedger(db, user, peer, date) {
  const now = new Date();
  const today = new Date(date + 'T00:00:00.000Z');
  const trip = new Types.ObjectId();
  const hashCode = randomUUID().slice(0, 8);
  const days = Array.from({ length: 3 }, () => new Types.ObjectId());
  const flight = new Types.ObjectId();
  const target = new Types.ObjectId();
  await db.collection('trips').insertOne({
    _id: trip,
    hashCode,
    name: 'TEST 東京自由行',
    createdBy: peer,
    baseCurrency: 'TWD',
    startDate: new Date(+today - 86400000),
    endDate: new Date(+today + 86400000),
    members: [
      {
        user,
        role: 'member',
        joinedAt: now,
        budget: { total: 1000, categories: [], baseCurrency: 'TWD' },
      },
      { user: peer, role: 'admin', joinedAt: now },
    ],
    createdAt: now,
    updatedAt: now,
  });
  const day = { trip, content: '', revision: 0, createdAt: now, updatedAt: now };
  const activity = { note: '', attachments: [], revision: 0 };
  await db.collection('itinerarydays').insertMany([
    {
      ...day,
      _id: days[0],
      dayNumber: 1,
      title: '深夜航班',
      activities: [
        {
          ...activity,
          _id: flight,
          title: '東京夜航',
          time: '23:10',
          endTime: '03:20',
          endDayOffset: 1,
          type: 'flight',
        },
      ],
    },
    {
      ...day,
      _id: days[1],
      dayNumber: 2,
      title: '上野散步',
      activities: [
        {
          ...activity,
          _id: target,
          title: '東京晴空塔',
          type: 'sightseeing',
          time: '23:59',
          confirmationCode: 'TK999',
          travelTime: { mode: 'metro', minutes: 20 },
        },
      ],
    },
    { ...day, _id: days[2], dayNumber: 3, title: '自由活動', activities: [] },
  ]);
  const payment = {
    trip,
    currency: 'TWD',
    baseCurrency: 'TWD',
    exchangeRate: 1,
    date: today,
    createdAt: now,
    updatedAt: now,
    tags: [],
    attachments: [],
  };
  await db.collection('expenses').insertMany([
    {
      ...payment,
      payer: peer,
      createdBy: peer,
      amount: 100,
      originalAmount: 100,
      category: 'transportation',
      description: '東京夜航',
      splits: [
        { user, shareAmount: 25 },
        { user: peer, shareAmount: 75 },
      ],
      itineraryDays: days,
      itineraryActivity: flight,
    },
    ...[12, 14, 6, 10].map((amount) => ({
      ...payment,
      payer: user,
      createdBy: user,
      amount,
      originalAmount: amount,
      category: 'tickets',
      description: '東京晴空塔',
      splits: [
        { user, shareAmount: amount / 2 },
        { user: peer, shareAmount: amount / 2 },
      ],
      itineraryDays: [days[1]],
      itineraryActivity: target,
    })),
  ]);
  return { tripId: String(trip), hashCode, dayId: String(days[1]), activityId: String(target) };
}
