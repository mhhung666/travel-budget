import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ticketDetailsSchema,
  ticketInputSchema,
  ticketSuggestionSchema,
} from '../src/ticketDetails.ts';
import { ticketSchema, ticketWalletSchema, sameTicket } from '../src/tickets.ts';

const lookup = { url: 'https://air.example/timetable', checkedAt: '2026-01-01T08:30:50+08:00' };
const publicFields = {
  flightNumber: 'cx489',
  from: 'tpe',
  to: 'HKG',
  durationMinutes: '135',
  status: 'delayed',
  estimatedDeparture: '2026-12-20T11:05',
  arrival: '13:00',
};
const flight = { kind: 'flight', fields: publicFields, source: lookup };

test('previously saved lookups may specify minutes with a timezone, independently of local flight times', () => {
  for (const checkedAt of ['2026-01-01T08:30+08:00', '2026-01-01T00:30Z']) {
    const result = ticketSuggestionSchema.parse({ ...flight, source: { ...lookup, checkedAt } });
    assert.equal(result.source.checkedAt, checkedAt);
  }
});

test('public lookup and private terms use separate, non-empty allowlists for each kind', () => {
  assert.equal(ticketSuggestionSchema.parse(flight).fields.flightNumber, 'CX489');
  for (const [kind, fields, privateTerms] of [
    ['flight', publicFields, { seat: '12A', cabin: 'Economy', baggage: '23 kg' }],
    [
      'hotel',
      { hotelName: 'Stay', phone: '+81', checkIn: '15:00' },
      { room: 'Twin', guests: '2', breakfast: 'Yes' },
    ],
    [
      'car',
      { company: 'Hire', pickup: 'Airport', dropoff: 'Station' },
      { vehicle: 'Van', insurance: 'CDW', fuel: 'Full' },
    ],
    [
      'rail',
      { trainNumber: '0018', fromStation: 'Tokyo', railDeparture: '23:05', journeyMinutes: '115' },
      { carriage: '3', seat: '14B', railClass: 'Green' },
    ],
    [
      'attraction',
      { attractionName: 'Museum', openingHours: '09:00–17:00', entrance: 'East' },
      { entrySlot: '10:00–10:30', ticketCount: '3', ticketType: 'Adult' },
    ],
    [
      'restaurant',
      { restaurantName: 'Downtown', lastOrder: '21:30', diningRules: '90 min' },
      { reservationTime: '19:00', partySize: '2', mealPlan: 'Dinner', seating: 'Window' },
    ],
  ] as const) {
    const manual = { kind, fields: { ...fields, ...privateTerms } };
    assert.equal(ticketInputSchema.safeParse(manual).success, true);
    assert.equal(ticketInputSchema.safeParse({ ...manual, sources: [] }).success, false);
    assert.equal(ticketSuggestionSchema.safeParse({ kind, fields, source: lookup }).success, true);
    for (const [field, value] of Object.entries(privateTerms)) {
      assert.equal(
        ticketSuggestionSchema.safeParse({
          kind,
          fields: { ...fields, [field]: value },
          source: lookup,
        }).success,
        false
      );
      assert.equal(
        ticketDetailsSchema.safeParse({
          ...manual,
          sources: [{ ...lookup, date: '2026-12-20', fields: [field] }],
        }).success,
        false
      );
    }
    for (const bad of [
      manual.fields,
      {},
      { confirmationCode: 'PNR' },
      { url: 'https://wrong.example' },
      { unknown: 'value' },
    ])
      assert.equal(
        ticketSuggestionSchema.safeParse({ kind, fields: bad, source: lookup }).success,
        false
      );
    assert.equal(ticketSuggestionSchema.safeParse({ kind, fields }).success, false);
  }
});
test('rail times, party sizes and ticket quantities are validated without coercion or cross-kind fields', () => {
  for (const [kind, fields] of [
    ['rail', { railDeparture: '24:00' }],
    ['rail', { railArrival: '10:60' }],
    ['rail', { journeyMinutes: '2:30' }],
    ['rail', { flightNumber: 'BR200' }],
    ['attraction', { ticketCount: '0' }],
    ['attraction', { ticketCount: 2 }],
    ['attraction', { partySize: '2' }],
    ['restaurant', { partySize: '2.5' }],
    ['restaurant', { reservationTime: '7 pm' }],
    ['restaurant', { ticketType: 'Child' }],
  ] as const)
    assert.equal(ticketInputSchema.safeParse({ kind, fields }).success, false);
});
test('rejects malformed times, airports, control characters, query strings and non-public links', () => {
  for (const fields of [
    { arrival: '25:00' },
    { from: 'Taoyuan' },
    { gate: 'bad\ninput' },
    { gate: ' '.repeat(4) },
    { status: 'unknown' },
    { flightNumber: '123456' },
    { durationMinutes: '2h15' },
    { durationMinutes: '0' },
    { estimatedArrival: '2026-02-30T14:45' },
    { estimatedArrival: '2026-01-01T00:00Z' },
    { estimatedDeparture: '10:00' },
  ])
    assert.equal(
      ticketSuggestionSchema.safeParse({ ...flight, fields }).success,
      false,
      JSON.stringify(fields)
    );
  for (const url of [
    'http://air.example',
    'javascript:bad',
    'https://u:p@air.example',
    'https://air.example/?token=test',
    'https://air.example/#id',
    'https://localhost',
    'https://127.0.0.1/test',
    'https://air.example/path\u202eurl',
    'https://air.example/path\\bad',
  ])
    assert.equal(
      ticketSuggestionSchema.safeParse({ ...flight, source: { ...lookup, url } }).success,
      false,
      url
    );
  for (const checkedAt of ['2026-12-01T11:00', '2026-01-01', '2026-01-01T11:00:00+72:00'])
    assert.equal(
      ticketSuggestionSchema.safeParse({ ...flight, source: { ...lookup, checkedAt } }).success,
      false
    );
});
test('a lookup only attributes existing public fields, once per field', () => {
  const fields = { ...publicFields, seat: '12A' };
  const parsed = (keys: string[]) =>
    ticketDetailsSchema.safeParse({
      kind: 'flight',
      fields,
      sources: [{ ...lookup, date: '2026-01-01', fields: keys }],
    }).success;
  assert.equal(parsed(['from', 'flightNumber']), true);
  for (const keys of [[], ['missing'], ['seat'], ['from', 'from']])
    assert.equal(parsed(keys), false);
});
test('legacy tickets remain readable and any changed schedule, place, details or attribution invalidates a copy', () => {
  const id = 'a'.repeat(24);
  const raw = {
    activityId: id,
    title: 'Departure',
    date: null,
    dayNumber: 1,
    type: 'flight',
    time: null,
    confirmationCode: 'code',
    files: [],
  };
  const original = ticketSchema.parse(raw);
  const legacy = ticketWalletSchema.parse({ tripId: id, items: [raw] });
  assert.deepEqual(legacy.items, [original]);
  assert.equal(
    sameTicket(original, { ...original, endTime: null, endDayOffset: null, locationName: '' }),
    true
  );
  for (const extra of [
    { endTime: '08:00' },
    { endDayOffset: 0 },
    { locationName: 'Station' },
    { ticketDetails: { kind: 'flight', fields: publicFields } },
  ])
    assert.equal(sameTicket(original, ticketSchema.parse({ ...raw, ...extra })), false);
  const saved = ticketSchema.parse({
    ...raw,
    ticketDetails: { kind: 'hotel', fields: { address: 'A', room: 'B' } },
  });
  assert.equal(
    sameTicket(
      saved,
      ticketSchema.parse({
        ...raw,
        ticketDetails: { kind: 'hotel', fields: { room: 'B', address: 'A' } },
      })
    ),
    true
  );
  assert.equal(
    sameTicket(
      saved,
      ticketSchema.parse({
        ...saved,
        ticketDetails: {
          ...saved.ticketDetails,
          sources: [{ ...lookup, fields: ['address'], date: '2026-01-01' }],
        },
      })
    ),
    false
  );
});
