import { z } from 'zod';
import { idSchema, dateSchema } from './primitives.ts';
import { itineraryActivitySchema } from './itinerary.ts';
import { ticketDetailsSchema, type TicketField, type TicketFields } from './ticketDetails.ts';
import { receiptAttachmentSchema, receiptViewV2Schema } from './receipts.ts';

// Member only. Neither storage keys nor signed URLs belong to the list or offline copy.
export const ticketSchema = itineraryActivitySchema
  .pick({ title: true, time: true, type: true, confirmationCode: true })
  .extend({
    activityId: idSchema,
    dayNumber: z.number().int().positive(),
    date: dateSchema.nullable(),
    endTime: itineraryActivitySchema.shape.endTime.optional(),
    endDayOffset: itineraryActivitySchema.shape.endDayOffset,
    locationName: z.string().optional(),
    ticketDetails: ticketDetailsSchema.optional(),
    files: z.array(receiptAttachmentSchema).max(10),
  });
export const ticketWalletSchema = z.object({
  tripId: idSchema,
  canSuggest: z.literal(true).optional(),
  items: z.array(ticketSchema),
});
export const ticketViewSchema = receiptViewV2Schema
  .omit({ ledger: true })
  .extend({ activityId: idSchema });
export type Ticket = z.infer<typeof ticketSchema>;
export type TicketWallet = z.infer<typeof ticketWalletSchema>;
export type TicketView = z.infer<typeof ticketViewSchema>;

export const TICKET_LIFETIME = 7 * 24 * 60 * 60 * 1000;
const dateBound = new Set<string>([
  'status',
  'estimatedDeparture',
  'estimatedArrival',
  'gate',
  'baggageClaim',
  'railDeparture',
  'railArrival',
  'journeyMinutes',
  'platform',
  'openingHours',
  'lastAdmission',
  'lastOrder',
]);

export function ticketDetailsForDate({ ticketDetails: details, date }: Ticket) {
  const fields: TicketFields = { ...details?.fields };
  const sources = (details?.sources ?? [])
    .flatMap((source) => {
      // A timetable, gate or holiday opening time may no longer apply after a move.
      const visible = source.fields.filter((name) => {
        if (date === source.date || !dateBound.has(name)) return true;
        delete fields[name as TicketField];
        return false;
      });
      return visible.length ? [{ ...source, fields: visible }] : [];
    })
    .sort((a, b) => Date.parse(b.checkedAt) - Date.parse(a.checkedAt));
  return { fields, sources };
}

// The wallet follows the booking. The itinerary and the device reminder still
// follow the activity's own start, which can be an earlier meeting time.
export function ticketListTime(ticket: Ticket) {
  const details = ticket.ticketDetails;
  if (details?.kind === 'restaurant') return details.fields.reservationTime ?? ticket.time;
  if (details?.kind === 'attraction') return details.fields.entrySlot ?? ticket.time;
  if (details?.kind === 'rail' && !ticket.time)
    return ticketDetailsForDate(ticket).fields.railDeparture ?? null;
  return ticket.time;
}

function sortTime(ticket: Ticket) {
  const slot = ticketListTime(ticket);
  // A free-form admission slot such as "morning" does not imply a clock time.
  return (
    slot?.match(/^(?:[01]\d|2[0-3]):[0-5]\d(?=$|\s*[-–—~～至])/)?.[0] ?? ticket.time ?? '99:99'
  );
}

export function sortTickets(items: readonly Ticket[], today: string) {
  const rank = (date: string | null) => (!date ? 2 : date < today ? 1 : 0);
  return [...items].sort((a, b) => {
    const group = rank(a.date) - rank(b.date);
    if (group) return group;
    const day = a.dayNumber - b.dayNumber;
    return (rank(a.date) === 1 ? -day : day) || sortTime(a).localeCompare(sortTime(b));
  });
}

// A changed booking (including its attachment list) invalidates the whole local copy.
export function sameTicket(a: Ticket, b: Ticket) {
  return (
    a.activityId === b.activityId &&
    a.title === b.title &&
    a.type === b.type &&
    a.time === b.time &&
    (a.endTime ?? null) === (b.endTime ?? null) &&
    (a.endDayOffset ?? null) === (b.endDayOffset ?? null) &&
    (a.locationName ?? '') === (b.locationName ?? '') &&
    JSON.stringify(a.ticketDetails) === JSON.stringify(b.ticketDetails) &&
    a.date === b.date &&
    a.dayNumber === b.dayNumber &&
    a.confirmationCode === b.confirmationCode &&
    a.files.length === b.files.length &&
    a.files.every(
      (file, index) =>
        file.id === b.files[index]?.id &&
        file.size === b.files[index]?.size &&
        file.contentType === b.files[index]?.contentType
    )
  );
}

export function ticketFileMatches(file: Ticket['files'][number], bytes: Uint8Array) {
  if (bytes.byteLength !== file.size) return false;
  const starts = (signature: number[], offset = 0) =>
    signature.every((byte, i) => bytes[i + offset] === byte);
  switch (file.contentType) {
    case 'image/jpeg':
      return starts([0xff, 0xd8, 0xff]);
    case 'image/png':
      return starts([137, 80, 78, 71, 13, 10, 26, 10]);
    case 'image/webp':
      return starts([82, 73, 70, 70]) && starts([87, 69, 66, 80], 8);
    case 'application/pdf':
      return starts([37, 80, 68, 70, 45]);
  }
}
