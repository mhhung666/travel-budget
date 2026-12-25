import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  TicketDenied,
  TicketOffline,
  TicketSession,
  type TicketSource,
  type TicketStorage,
} from '../src/wallet.ts';
import {
  TICKET_LIFETIME,
  sortTickets,
  ticketListTime,
  ticketFileMatches,
  type Ticket,
} from '@travel-budget/contracts';

const tripId = '1'.repeat(24);
const id = '2'.repeat(24);
const file = { id: 'a'.repeat(64), contentType: 'image/png' as const, size: 8 };
const png = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10);
const pdf = Uint8Array.of(37, 80, 68, 70, 45);
const booking: Ticket = {
  activityId: id,
  title: 'Stay',
  date: '2026-12-20',
  dayNumber: 2,
  time: null,
  type: 'accommodation',
  confirmationCode: 'PRIVATE',
  files: [file, { id: 'b'.repeat(64), contentType: 'application/pdf', size: 5 }],
};
function setup() {
  const records = new Map<string, Uint8Array>();
  const store: TicketStorage = {
    nonce: () => crypto.randomUUID(),
    keys: async () => [...records.keys()],
    put: async (key, value) => {
      records.set(key, value);
    },
    remove: async (keys) => {
      keys.forEach((key) => records.delete(key));
    },
    read: async (key) => records.get(key)!,
  };
  const source: TicketSource = {
    tripId,
    list: async () => ({ tripId, items: [booking] }),
    file: async (activityId, attachment) => ({
      ...booking.files.find((f) => f.id === attachment)!,
      activityId,
      expiresAt: Date.now() + 300000,
      url: 'https://private.test/file?signature=secret',
    }),
    download: async (_, info) => (info.id === file.id ? png : pdf),
  };
  return { records, source, store, session: new TicketSession(source, store) };
}

test('only explicit saves persist, never the signature; cold start, preview and forget', async () => {
  const { session, records, source, store } = setup();
  await session.refresh(true);
  await session.preview(id, file.id);
  assert.deepEqual(session.snapshot().preview?.bytes, png);
  session.hide();
  assert.equal(records.size, 0);
  await session.save(id);
  assert.equal(records.size, 3);
  for (const bytes of records.values())
    assert.doesNotMatch(new TextDecoder().decode(bytes), /signature|https:/);
  const offline = new TicketSession(source, store);
  await offline.refresh(false);
  assert.equal(offline.snapshot().status, 'offline');
  assert.deepEqual(offline.snapshot().items, [booking]);
  await offline.preview(id, booking.files[1].id);
  assert.deepEqual(offline.snapshot().preview?.bytes, pdf);
  await offline.forget(id);
  assert.equal(records.size, 0);
  assert.deepEqual(offline.snapshot().items, []);
  assert.equal(offline.snapshot().preview, undefined);
});
test('rollback incomplete or malformed downloads', async () => {
  const { session, source, records } = setup();
  await session.refresh(true);
  source.download = async (_, info) => (info.id === file.id ? png : Uint8Array.of(1, 2, 3, 4, 5));
  await session.save(id);
  assert.equal(session.snapshot().issue, 'file');
  assert.equal(session.snapshot().copies.size, 0);
  assert.equal(records.size, 0);
});
test('booking changed while downloading cannot commit the previous confirmation', async () => {
  const { session, source, records } = setup();
  await session.refresh(true);
  source.list = async () => ({ tripId, items: [{ ...booking, confirmationCode: 'UPDATED' }] });
  await session.save(id);
  assert.equal(session.snapshot().issue, 'changed');
  assert.equal(records.size, 0);
  assert.equal(session.snapshot().items[0].confirmationCode, 'UPDATED');
});
test('network loss preserves saved access, server rejection purges', async () => {
  const { session, source, records } = setup();
  await session.refresh(true);
  await session.save(id);
  source.list = async () => {
    throw new TicketOffline();
  };
  await session.refresh(true);
  assert.equal(session.snapshot().status, 'offline');
  assert.equal(session.snapshot().copies.size, 1);
  source.list = async () => {
    throw new TicketDenied();
  };
  await session.refresh(true);
  assert.equal(session.snapshot().status, 'denied');
  assert.equal(records.size, 0);
});
test('invalidates on server change, unreadable header, missing file and expiry', async (t) => {
  const now = Date.now();
  t.mock.timers.enable({ apis: ['Date'], now });
  for (const scenario of ['changed', 'missing', 'corrupt', 'expired', 'different trip']) {
    const { source, records, session } = setup();
    await session.refresh(true);
    await session.save(id);
    const key = session.snapshot().copies.get(id)!.key;
    if (scenario === 'expired') t.mock.timers.tick(TICKET_LIFETIME);
    if (scenario === 'missing') records.delete(key + '.' + file.id);
    if (scenario === 'corrupt') records.set(key, new Uint8Array());
    if (scenario === 'changed')
      source.list = async () => ({ tripId, items: [{ ...booking, files: [] }] });
    if (scenario === 'different trip') source.list = async () => ({ tripId: id, items: [booking] });
    await session.refresh(scenario === 'changed' || scenario === 'different trip');
    assert.equal(session.snapshot().copies.size, 0, scenario);
    assert.equal(records.size, 0, scenario);
  }
});
test('closing during download never publishes or writes a late response', async () => {
  const { session, source, records } = setup();
  await session.refresh(true);
  source.download = async () => {
    session.close();
    return png;
  };
  await session.save(id);
  assert.equal(records.size, 0);
  assert.deepEqual(session.snapshot().items, []);
});
test('expired signatures and mismatched file IDs never reach storage', async () => {
  const { session, source } = setup();
  await session.refresh(true);
  let count = 0;
  source.download = async () => {
    count++;
    return png;
  };
  const original = source.file;
  source.file = async (...args) => ({ ...(await original(...args)), expiresAt: Date.now() - 1 });
  await session.preview(id, file.id);
  source.file = async (...args) => ({ ...(await original(...args)), id: 'f'.repeat(64) });
  await session.preview(id, file.id);
  assert.equal(count, 0);
});
test('today, tomorrow, most recent old ticket, then undated; stable ties and untimed last', () => {
  const items = [
    { ...booking, date: null },
    { ...booking, dayNumber: 3, date: '2026-12-21' },
    booking,
    { ...booking, time: '10:00' },
    { ...booking, dayNumber: 1, date: '2026-12-19' },
  ];
  assert.deepEqual(sortTickets(items, '2026-12-20'), [
    items[3],
    booking,
    items[1],
    items[4],
    items[0],
  ]);
  assert.equal(ticketFileMatches(file, png), true);
  assert.equal(ticketFileMatches({ ...file, size: 5 }, pdf), false);
});

test('wallet rows use reservation times and only use a train schedule on its service date', () => {
  const visit: Ticket = {
    ...booking,
    time: '18:45',
    ticketDetails: { kind: 'attraction', fields: { entrySlot: '17:00–17:30' } },
  };
  const dinner: Ticket = {
    ...booking,
    time: '16:00',
    ticketDetails: { kind: 'restaurant', fields: { reservationTime: '18:00' } },
  };
  const rail: Ticket = {
    ...booking,
    ticketDetails: {
      kind: 'rail',
      fields: { railDeparture: '17:45' },
      sources: [
        {
          date: booking.date!,
          fields: ['railDeparture'],
          checkedAt: '2026-12-19T11:00:00Z',
          url: 'https://train.example/line',
        },
      ],
    },
  };
  assert.equal(ticketListTime(visit), '17:00–17:30');
  assert.equal(ticketListTime(dinner), '18:00');
  assert.equal(ticketListTime(rail), '17:45');
  assert.equal(ticketListTime({ ...rail, time: '17:40' }), '17:40');
  assert.equal(ticketListTime({ ...rail, date: '2026-12-21' }), null);
  const namedSlot: Ticket = {
    ...visit,
    ticketDetails: { kind: 'attraction', fields: { entrySlot: 'Evening' } },
  };
  assert.deepEqual(sortTickets([dinner, namedSlot, rail, visit], booking.date!), [
    visit,
    rail,
    dinner,
    namedSlot,
  ]);
});

test('a saved details-only card loses online controls offline and is invalidated by a changed booking', async () => {
  const { source, store, session, records } = setup();
  const stay: Ticket = {
    ...booking,
    confirmationCode: '',
    files: [],
    endDayOffset: 2,
    ticketDetails: { kind: 'hotel', fields: { hotelName: 'Harbour', room: 'Twin' } },
  };
  source.list = async () => ({ tripId, canSuggest: true, items: [stay] });
  await session.refresh(true);
  assert.equal(session.snapshot().canSuggest, true);
  await session.save(id);
  assert.equal(records.size, 1);
  const offline = new TicketSession(source, store);
  await offline.refresh(false);
  assert.deepEqual(offline.snapshot().items, [stay]);
  assert.equal(offline.snapshot().canSuggest, undefined);
  source.list = async () => ({
    tripId,
    items: [
      {
        ...stay,
        ticketDetails: { kind: 'hotel', fields: { hotelName: 'Harbour', room: 'Double' } },
      },
    ],
  });
  await offline.refresh(true);
  assert.equal(records.size, 0);
  assert.equal(offline.snapshot().copies.size, 0);
  assert.equal(offline.snapshot().canSuggest, undefined);
});
