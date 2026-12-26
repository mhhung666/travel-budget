import { z } from 'zod';
import { dateSchema } from './primitives.ts';

// A ticket is an optional part of an activity. Its type is independent of the
// itinerary category (in particular, not every ground transfer is a rental).
const text = z
  .string()
  .trim()
  .min(1)
  .max(240)
  .regex(/^[^\p{Cc}\p{Cf}]+$/u);
const short = text.max(60);
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const quantity = z.string().regex(/^[1-9]\d{0,3}$/);
const localTime = z.iso
  .datetime({ local: true, precision: -1 })
  .length(16)
  .describe('Local date and time at this airport, YYYY-MM-DDTHH:mm');
const airport = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{3}$/);
export const flightStatuses = [
  'scheduled',
  'delayed',
  'cancelled',
  'boarding',
  'departed',
  'arrived',
] as const;
const flight = {
  airline: short,
  flightNumber: short.toUpperCase().regex(/^(?:[A-Z][A-Z0-9]|[0-9][A-Z])\d{1,4}[A-Z]?$/),
  from: airport,
  to: airport,
  fromCity: short,
  toCity: short,
  fromTerminal: short,
  toTerminal: short,
  departure: clock,
  arrival: clock,
  durationMinutes: quantity.describe('Published flight duration in minutes, as digits'),
  status: z.enum(flightStatuses),
  estimatedDeparture: localTime,
  estimatedArrival: localTime,
  gate: short,
  baggageClaim: short,
};
const hotel = {
  hotelName: text,
  address: text,
  phone: short,
  checkIn: clock,
  checkOut: clock,
  frontDesk: text,
  directions: text,
  facilities: text,
};
const car = {
  company: text,
  pickup: text,
  pickupAddress: text,
  pickupPhone: short,
  pickupHours: text,
  dropoff: text,
  dropoffAddress: text,
  dropoffPhone: short,
  dropoffHours: text,
  shuttle: text,
};
const rail = {
  railOperator: short,
  railLine: short,
  trainNumber: short,
  fromStation: short,
  toStation: short,
  railDeparture: clock,
  railArrival: clock,
  journeyMinutes: quantity.describe('Published train journey time in minutes, as digits'),
  platform: short.describe('Published boarding platform at the departure station'),
};
const venue = { address: text, phone: short, openingHours: text, directions: text };
const attraction = {
  attractionName: text,
  ...venue,
  lastAdmission: text,
  entrance: text,
  admissionRules: text,
};
const restaurant = {
  restaurantName: text,
  ...venue,
  lastOrder: text,
  diningRules: text,
};

// Only the owner of the booking can supply these terms. Keep them out of the
// assistant's input schema, even when the user granted direct itinerary writes.
const terms = {
  flight: { seat: short, cabin: short, baggage: text },
  hotel: { room: text, guests: short, breakfast: short },
  car: { vehicle: text, insurance: text, fuel: text },
  rail: { carriage: short, seat: short, railClass: short },
  attraction: { entrySlot: short, ticketCount: quantity, ticketType: short },
  restaurant: { reservationTime: clock, partySize: quantity, mealPlan: text, seating: short },
};
export const ticketFieldSchemas = {
  flight: { ...flight, ...terms.flight },
  hotel: { ...hotel, ...terms.hotel },
  car: { ...car, ...terms.car },
  rail: { ...rail, ...terms.rail },
  attraction: { ...attraction, ...terms.attraction },
  restaurant: { ...restaurant, ...terms.restaurant },
};
export type TicketKind = keyof typeof ticketFieldSchemas;
export const ticketKinds = Object.keys(ticketFieldSchemas) as TicketKind[];
export type TicketField = {
  [K in TicketKind]: keyof (typeof ticketFieldSchemas)[K];
}[TicketKind];
export type TicketFields = Partial<Record<TicketField, string>>;

export function ticketFieldsFor(kind: TicketKind) {
  return Object.keys(ticketFieldSchemas[kind]) as TicketField[];
}
export function isBookingTerm(kind: TicketKind, field: TicketField) {
  return Object.hasOwn(terms[kind], field);
}
export function ticketFieldValid(kind: TicketKind, field: TicketField, value: string) {
  const schemas: Partial<Record<TicketField, z.ZodType<string>>> = ticketFieldSchemas[kind];
  return schemas[field]?.safeParse(value).success === true;
}

function fields<T extends z.ZodRawShape>(shape: T) {
  return z
    .strictObject(shape)
    .partial()
    .refine((values) => Object.values(values).some(Boolean));
}
const flightInput = z.strictObject({
  kind: z.literal('flight'),
  fields: fields(ticketFieldSchemas.flight),
});
const hotelInput = z.strictObject({
  kind: z.literal('hotel'),
  fields: fields(ticketFieldSchemas.hotel),
});
const carInput = z.strictObject({ kind: z.literal('car'), fields: fields(ticketFieldSchemas.car) });
const railInput = z.strictObject({
  kind: z.literal('rail'),
  fields: fields(ticketFieldSchemas.rail),
});
const attractionInput = z.strictObject({
  kind: z.literal('attraction'),
  fields: fields(ticketFieldSchemas.attraction),
});
const restaurantInput = z.strictObject({
  kind: z.literal('restaurant'),
  fields: fields(ticketFieldSchemas.restaurant),
});
export const ticketInputSchema = z.discriminatedUnion('kind', [
  flightInput,
  hotelInput,
  carInput,
  railInput,
  attractionInput,
  restaurantInput,
]);
export type TicketInput = z.infer<typeof ticketInputSchema>;

// Plain public references only. Never resolve them on the server or accept a
// signed download, credentials, a query string or a fragment.
const source = z.strictObject({
  url: z
    .string()
    .max(400)
    .regex(
      /^https:\/\/(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63}(?:\/[^?#\s\\<>"'\p{Cc}\p{Cf}]*)?$/iu
    )
    .describe('Public official HTTPS page without credentials, query or fragment'),
  checkedAt: z.iso
    .datetime({ offset: true })
    .or(z.iso.datetime({ offset: true, precision: -1 }))
    .refine((value) => Number.isFinite(Date.parse(value)))
    .describe('Actual lookup time with a timezone'),
});
export const ticketSuggestionSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('flight'), fields: fields(flight), source }),
  z.strictObject({ kind: z.literal('hotel'), fields: fields(hotel), source }),
  z.strictObject({ kind: z.literal('car'), fields: fields(car), source }),
  z.strictObject({ kind: z.literal('rail'), fields: fields(rail), source }),
  z.strictObject({ kind: z.literal('attraction'), fields: fields(attraction), source }),
  z.strictObject({ kind: z.literal('restaurant'), fields: fields(restaurant), source }),
]);

const provenance = {
  sources: z
    .array(
      source.extend({
        fields: z.array(z.string().min(1).max(32)).min(1).max(24),
        date: dateSchema,
      })
    )
    .max(24)
    .optional(),
};
export const ticketDetailsSchema = z
  .discriminatedUnion('kind', [
    flightInput.extend(provenance),
    hotelInput.extend(provenance),
    carInput.extend(provenance),
    railInput.extend(provenance),
    attractionInput.extend(provenance),
    restaurantInput.extend(provenance),
  ])
  .refine((details) => {
    const keys = details.sources?.flatMap((s) => s.fields) ?? [];
    return (
      keys.length === new Set(keys).size &&
      keys.every(
        (key) =>
          Object.hasOwn(details.fields, key) && !isBookingTerm(details.kind, key as TicketField)
      )
    );
  });
export type TicketDetails = z.infer<typeof ticketDetailsSchema>;
export type TicketSuggestion = z.infer<typeof ticketSuggestionSchema>;
