import { z } from 'zod';
import { idSchema, dateSchema } from './primitives.ts';
import { itineraryActivitySchema } from './itinerary.ts';
import { ticketDetailsSchema } from './ticketDetails.ts';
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
export function sortTickets(items: readonly Ticket[], today: string) {
  const rank = (date: string | null) => (!date ? 2 : date < today ? 1 : 0);
  return [...items].sort((a, b) => {
    const group = rank(a.date) - rank(b.date);
    if (group) return group;
    const day = a.dayNumber - b.dayNumber;
    return (
      (rank(a.date) === 1 ? -day : day) || (a.time ?? '99:99').localeCompare(b.time ?? '99:99')
    );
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
