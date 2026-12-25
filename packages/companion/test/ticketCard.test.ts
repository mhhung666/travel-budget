import test from 'node:test';
import assert from 'node:assert/strict';
import type { Ticket } from '@travel-budget/contracts';
import { ticketCard, ticketCodeKey, type TicketCardText } from '../src/ticketCard.ts';

const booking: Ticket = {
  activityId: 'a'.repeat(24),
  type: 'flight',
  title: 'CX489 TPE-HKG',
  dayNumber: 1,
  date: '2026-12-20',
  time: '10:45',
  confirmationCode: 'PRIVATE',
  files: [],
};
const t: TicketCardText = (key, values) => [key, ...Object.values(values ?? {})].join(' ');
test('flight card shows local estimates, scheduled clocks, source time, gate and published duration independently', () => {
  const ticket: Ticket = {
    ...booking,
    endTime: '13:00',
    endDayOffset: 0,
    ticketDetails: {
      kind: 'flight',
      fields: {
        flightNumber: 'CX489',
        from: 'TPE',
        to: 'HKG',
        fromCity: '台北',
        toCity: '香港',
        fromTerminal: 'T2',
        toTerminal: 'T1',
        airline: 'Cathay',
        gate: 'B4',
        status: 'delayed',
        durationMinutes: '135',
        estimatedDeparture: '2026-12-20T11:05',
        estimatedArrival: '2026-12-20T13:07',
        departure: '10:45',
        arrival: '13:00',
        seat: '12A',
      },
      sources: [
        {
          url: 'https://air.example/status',
          date: '2026-12-20',
          checkedAt: '2026-12-20T09:30:00+08:00',
          fields: ['gate', 'estimatedArrival', 'estimatedDeparture', 'status'],
        },
      ],
    },
  };
  const card = ticketCard(ticket, t);
  assert.equal(card.heading, '台北 → 香港');
  assert.equal(card.owner, 'Cathay · CX489');
  assert.equal(card.badge, 'delayMinutes 20');
  assert.equal(ticketCodeKey(ticket), 'code');
  assert.equal(card.warning, true);
  assert.equal(card.middle, 'duration 2 15');
  assert.deepEqual(card.left, {
    label: 'TPE',
    time: '11:05',
    original: '10:45',
    estimated: true,
    date: ticket.date,
    terminal: 'T2',
  });
  assert.deepEqual(card.right, {
    label: 'HKG',
    time: '13:07',
    original: '13:00',
    estimated: true,
    date: ticket.date,
    terminal: 'T1',
  });
  assert.deepEqual(card.facts, [
    { label: 'field_gate', value: 'B4' },
    { label: 'field_seat', value: '12A' },
  ]);
  assert.doesNotMatch(JSON.stringify(card), /PRIVATE/);
  const moved = ticketCard({ ...ticket, date: '2026-12-21' }, t);
  assert.equal(moved.badge, '');
  assert.equal(moved.left?.time, '10:45');
  assert.equal(moved.right?.time, '13:00');
  assert.equal(moved.sources.length, 0);
  assert.doesNotMatch(JSON.stringify(moved), /B4/);
  assert.equal(ticket.ticketDetails?.kind === 'flight' && ticket.ticketDetails.fields.gate, 'B4');
});
test('legacy titles need clear flight cues, unknown offsets stay unknown and clocks never imply duration', () => {
  const legacy = ticketCard({ ...booking, type: 'other', time: '22:50', endTime: '01:00' }, t);
  assert.equal(legacy.kind, 'flight');
  assert.equal(legacy.heading, 'TPE → HKG');
  assert.equal(legacy.owner, 'CX489');
  assert.equal(legacy.right?.date, undefined);
  assert.equal(legacy.middle, '');
  const rail = ticketCard(
    { ...booking, type: 'ground_transport', title: 'AB123', endTime: '12:15' },
    t
  );
  assert.equal(rail.kind, 'other');
  assert.equal(rail.headerTime, '10:45 → 12:15');
  assert.equal(rail.heading, 'AB123');
  assert.equal(ticketCard({ ...booking, type: 'other', title: 'ABC-DEF' }, t).kind, 'other');
  const moved = ticketCard(
    { ...booking, ticketDetails: { kind: 'flight', fields: { flightNumber: 'BR123' } } },
    t
  );
  assert.equal(moved.left?.label, 'takeoff');
  assert.equal(moved.owner, 'BR123');
});
test('a midnight delay retains the original calendar day and cancellation hides estimates', () => {
  const ticket: Ticket = {
    ...booking,
    time: '23:55',
    endTime: '03:00',
    endDayOffset: 1,
    ticketDetails: {
      kind: 'flight',
      fields: { estimatedDeparture: '2026-12-21T00:20', estimatedArrival: '2026-12-21T03:00' },
    },
  };
  const card = ticketCard(ticket, t);
  assert.equal(card.left?.date, '2026-12-21');
  assert.equal(card.left?.original, '2026-12-20 23:55');
  assert.equal(card.right?.date, '2026-12-21');
  assert.equal(card.right?.original, undefined);
  const cancelled = ticketCard(
    {
      ...ticket,
      ticketDetails: {
        kind: 'flight',
        fields: { status: 'cancelled', estimatedArrival: '2026-12-21T05:00' },
      },
    },
    t
  );
  assert.equal(cancelled.warning, true);
  assert.equal(cancelled.right?.time, '03:00');
  assert.equal(cancelled.right?.estimated, undefined);
  assert.doesNotMatch(JSON.stringify(cancelled), /05:00/);
});
test('stays use confirmed dates for nights and distinguish hotel policy from booked times', () => {
  const stay: Ticket = {
    ...booking,
    type: 'accommodation',
    date: '2028-02-28',
    time: '16:00',
    endTime: '10:00',
    title: 'Hotel',
    endDayOffset: 2,
    ticketDetails: {
      kind: 'hotel',
      fields: {
        hotelName: 'Harbour Inn',
        checkIn: '15:00',
        checkOut: '11:00',
        room: 'Deluxe',
        guests: '2',
      },
    },
  };
  const card = ticketCard(stay, t);
  assert.equal(card.heading, 'Harbour Inn');
  assert.equal(ticketCodeKey(stay), 'hotelCode');
  assert.equal(card.left?.time, '16:00');
  assert.equal(card.right?.date, '2028-03-01');
  assert.equal(card.middle, 'nights 2');
  assert.ok(card.facts.some((item) => item.label === 'field_checkIn' && item.value === '15:00'));
  assert.equal(ticketCard({ ...stay, endDayOffset: null }, t).middle, '');
  assert.equal(ticketCard({ ...stay, date: null }, t).middle, '');
});
test('rental stations and a one-way return are explicit, ground transport stays generic', () => {
  const car: Ticket = {
    ...booking,
    type: 'ground_transport',
    title: 'Rental',
    endDayOffset: 3,
    endTime: '18:00',
    ticketDetails: {
      kind: 'car',
      fields: {
        company: 'Hire',
        pickup: 'Airport',
        dropoff: 'City',
        pickupHours: '24h',
        vehicle: 'Van',
      },
    },
  };
  const card = ticketCard(car, t);
  assert.equal(card.owner, 'Hire');
  assert.equal(ticketCodeKey(car), 'carCode');
  assert.equal(ticketCard({ ...car, endTime: car.time }, t).middle, 'days 3');
  assert.equal(card.heading, 'Airport → City');
  assert.equal(card.badge, 'oneWay');
  assert.equal(card.right?.date, '2026-12-23');
  assert.equal(ticketCard({ ...car, ticketDetails: undefined }, t).kind, 'other');
  assert.equal(
    ticketCard(
      { ...car, ticketDetails: { kind: 'car', fields: { pickup: 'City', dropoff: 'City' } } },
      t
    ).badge,
    ''
  );
});

const checked = {
  url: 'https://rail.example/schedule',
  date: '2026-12-20',
  checkedAt: '2026-12-19T10:30:00+08:00',
};
test('overnight rail keeps both station names, the actual booking and the published schedule distinct', () => {
  const train: Ticket = {
    ...booking,
    title: 'Night train',
    type: 'ground_transport',
    time: '23:45',
    endTime: '01:30',
    endDayOffset: 1,
    ticketDetails: {
      kind: 'rail',
      fields: {
        railOperator: 'Express',
        railLine: 'Coast',
        trainNumber: '0023',
        fromStation: 'North',
        toStation: 'South',
        railDeparture: '23:50',
        railArrival: '01:30',
        journeyMinutes: '100',
        platform: '5B',
        carriage: '2',
        seat: '1D',
      },
      sources: [
        {
          ...checked,
          fields: ['trainNumber', 'railDeparture', 'railArrival', 'journeyMinutes', 'platform'],
        },
      ],
    },
  };
  const card = ticketCard(train, t);
  assert.equal(card.owner, 'Express · 0023');
  assert.equal(card.heading, 'Coast');
  assert.equal(ticketCodeKey(train), 'railCode');
  assert.deepEqual(card.left, { label: 'North', date: '2026-12-20', time: '23:45' });
  assert.deepEqual(card.right, { label: 'South', date: '2026-12-21', time: '01:30' });
  assert.equal(card.middle, 'duration 1 40');
  assert.deepEqual(
    card.facts.map((f) => f.value),
    ['23:50', '5B', '2', '1D', 'Night train']
  );
  const published = ticketCard({ ...train, time: null, endTime: null, endDayOffset: null }, t);
  assert.equal(published.left?.time, '23:50');
  assert.equal(published.right?.time, '01:30');
  assert.equal(published.right?.date, undefined);
  const moved = ticketCard({ ...train, date: '2026-12-21', time: null }, t);
  assert.equal(moved.left?.time, undefined);
  assert.equal(moved.middle, '');
  assert.deepEqual(moved.sources[0].fields, ['trainNumber']);
  assert.deepEqual(
    moved.facts.map((f) => f.value),
    ['2', '1D', 'Night train']
  );
  assert.equal(ticketCard(train, t).middle, 'duration 1 40');
});
test('a private seat alone does not create empty departure or arrival columns', () => {
  const rail = ticketCard(
    {
      ...booking,
      title: 'Night train',
      type: 'transport',
      time: null,
      endDayOffset: 0,
      ticketDetails: { kind: 'rail', fields: { seat: '12A' } },
    },
    t
  );
  assert.equal(rail.left, undefined);
  assert.equal(rail.right, undefined);
  assert.deepEqual(rail.facts, [{ label: 'field_seat', value: '12A' }]);
});
test('attraction slots and admission counts come from the order, never general hours', () => {
  const visit: Ticket = {
    ...booking,
    type: 'sightseeing',
    title: 'Museum',
    time: '14:00',
    endTime: '17:00',
    ticketDetails: {
      kind: 'attraction',
      fields: {
        attractionName: 'Art Museum',
        openingHours: '09:00–18:00',
        lastAdmission: '16:45',
        entrance: 'East',
        entrySlot: '14:10–14:25',
        ticketCount: '3',
        ticketType: 'Adult',
      },
      sources: [{ ...checked, fields: ['openingHours', 'lastAdmission'] }],
    },
  };
  const card = ticketCard(visit, t);
  assert.equal(ticketCodeKey(visit), 'redemptionCode');
  assert.equal(card.heading, 'Art Museum');
  assert.equal(card.badge, 'admissions 3');
  assert.equal(card.headerTime, 'activity 14:00 → 17:00');
  assert.deepEqual(card.reservation, { label: 'field_entrySlot', value: '14:10–14:25' });
  const moved = ticketCard({ ...visit, date: null }, t);
  assert.deepEqual(
    moved.facts.map((f) => f.value),
    ['East', 'Adult', 'Museum']
  );
  assert.equal(moved.checkedAt, undefined);
  const unscheduled = ticketCard(
    {
      ...visit,
      time: null,
      endTime: null,
      ticketDetails: { kind: 'attraction', fields: { openingHours: '09:00–18:00' } },
    },
    t
  );
  assert.equal(unscheduled.reservation, undefined);
  assert.equal(unscheduled.badge, '');
  assert.equal(ticketCard({ ...visit, ticketDetails: undefined }, t).kind, 'other');
});
test('restaurant highlights the reserved time and party, keeps branch hours and never infers a reservation', () => {
  const dinner: Ticket = {
    ...booking,
    type: 'food',
    title: 'Dinner',
    time: '18:30',
    ticketDetails: {
      kind: 'restaurant',
      fields: {
        restaurantName: 'Park',
        reservationTime: '19:00',
        partySize: '4',
        seating: 'Window',
        lastOrder: '21:00',
      },
      sources: [{ ...checked, fields: ['lastOrder', 'restaurantName'] }],
    },
  };
  const card = ticketCard(dinner, t);
  assert.equal(ticketCodeKey(dinner), 'restaurantCode');
  assert.equal(card.headerTime, 'activity 18:30');
  assert.equal(card.heading, 'Park');
  assert.equal(card.badge, 'diners 4');
  assert.deepEqual(card.reservation, { label: 'field_reservationTime', value: '19:00' });
  assert.equal(ticketCard({ ...dinner, time: '19:00' }, t).headerTime, '');
  const moved = ticketCard({ ...dinner, date: '2027-01-01' }, t);
  assert.deepEqual(
    moved.facts.map((f) => f.value),
    ['Window', 'Dinner']
  );
  assert.deepEqual(moved.sources[0].fields, ['restaurantName']);
  const noBookingTime = ticketCard(
    { ...dinner, ticketDetails: { kind: 'restaurant', fields: { lastOrder: '20:00' } } },
    t
  );
  assert.deepEqual(noBookingTime.reservation, { label: 'activityTime', value: '18:30' });
  assert.equal(ticketCard({ ...dinner, ticketDetails: undefined }, t).kind, 'other');
});
