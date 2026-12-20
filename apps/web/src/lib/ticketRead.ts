import { mongo } from 'mongoose';
import {
  idSchema,
  receiptAttachmentIdSchema,
  ticketSchema,
  ticketViewSchema,
  ticketWalletSchema,
} from '@travel-budget/contracts';
import { dateForDayNumber, toDateOnly } from './itineraryDayTarget';
import { isItineraryKeyForTrip } from './uploads';
import { receiptAttachmentId, ReceiptReadError } from './receiptRead';
import { GET_TTL_SECONDS, headObject, presignGet } from './storage';
import { withTripReadInDatabase, TripWriteError } from './tripWriteTransaction';

type Day = {
  trip: mongo.ObjectId;
  dayNumber: number;
  activities?: {
    _id: mongo.ObjectId;
    confirmationCode?: string;
    title: string;
    time?: string | null;
    type: string;
    ticketDetails?: unknown;
    endTime?: string | null;
    endDayOffset?: number | null;
    locationName?: string;
    location?: { name?: string } | null;
    attachments?: { key: string; contentType: string; size: number }[];
  }[];
};

async function read(db: mongo.Db, actor: string, trip: string, activityId?: string) {
  if (
    ![actor, trip, ...(activityId === undefined ? [] : [activityId])].every(
      (id) => idSchema.safeParse(id).success
    )
  )
    throw new ReceiptReadError('NOT_FOUND');
  try {
    return await withTripReadInDatabase(
      db,
      trip,
      actor,
      async (_, options) => {
        const tripId = new mongo.ObjectId(trip);
        const parent = await db.collection('trips').findOne(
          { _id: tripId },
          {
            ...options(),
            projection: {
              startDate: 1,
              members: { $elemMatch: { user: new mongo.ObjectId(actor), role: 'admin' } },
            },
          }
        );
        const start = toDateOnly(parent?.startDate);
        const target = activityId ? new mongo.ObjectId(activityId) : null;
        const days = await db
          .collection<Day>('itinerarydays')
          .find(
            { trip: tripId, ...(target ? { 'activities._id': target } : {}) },
            {
              ...options(),
              projection: {
                dayNumber: 1,
                'activities._id': 1,
                'activities.title': 1,
                'activities.type': 1,
                'activities.time': 1,
                'activities.endTime': 1,
                'activities.endDayOffset': 1,
                'activities.location.name': 1,
                'activities.locationName': 1,
                'activities.ticketDetails': 1,
                'activities.confirmationCode': 1,
                'activities.attachments': 1,
              },
            }
          )
          .sort({ dayNumber: 1 })
          .toArray();
        const entries = days.flatMap((day) =>
          (day.activities ?? []).flatMap((a) => {
            if (target && !target.equals(a._id)) return [];
            const confirmationCode = a.confirmationCode ?? '';
            const attachments = a.attachments ?? [];
            if (!Array.isArray(attachments) || typeof confirmationCode !== 'string')
              throw new ReceiptReadError('ATTACHMENT_DATA_INVALID');
            if (!confirmationCode.trim() && !attachments.length && !a.ticketDetails) return [];
            const files = attachments.map((file) => {
              if (
                typeof file?.key !== 'string' ||
                !isItineraryKeyForTrip(tripId.toHexString(), file.key) ||
                !/^[a-zA-Z0-9_-]+\.(?:jpe?g|webp|png|pdf)$/i.test(
                  file.key.split('/').at(-1) ?? ''
                ) ||
                file.key.split('/').length !== 3
              )
                throw new ReceiptReadError('ATTACHMENT_DATA_INVALID');
              return {
                id: receiptAttachmentId(file.key),
                contentType: file.contentType,
                size: file.size,
                key: file.key,
              };
            });
            const parsed = ticketSchema.safeParse({
              activityId: String(a._id),
              title: a.title,
              type: a.type,
              time: a.time ?? null,
              endTime: a.endTime ?? null,
              endDayOffset: a.endDayOffset ?? null,
              locationName: a.location?.name || a.locationName || '',
              ticketDetails: a.ticketDetails,
              confirmationCode,
              dayNumber: day.dayNumber,
              date: start ? dateForDayNumber(start, day.dayNumber) : null,
              files,
            });
            if (!parsed.success) throw new ReceiptReadError('ATTACHMENT_DATA_INVALID');
            return [{ ticket: parsed.data, files }];
          })
        );
        return { entries, canSuggest: !!parent?.members?.length };
      },
      true
    );
  } catch (error) {
    if (error instanceof TripWriteError) throw new ReceiptReadError('NOT_FOUND');
    throw error;
  }
}

export async function ticketWallet(db: mongo.Db, actor: string, trip: string) {
  const { entries, canSuggest } = await read(db, actor, trip);
  return ticketWalletSchema.parse({
    ...(canSuggest ? { canSuggest: true } : {}),
    tripId: trip.toLowerCase(),
    items: entries.map((entry) => entry.ticket),
  });
}

export async function ticketView(
  db: mongo.Db,
  actor: string,
  trip: string,
  activityId: string,
  id: string
) {
  if (!receiptAttachmentIdSchema.safeParse(id).success) throw new ReceiptReadError('NOT_FOUND');
  const resolve = async () => {
    const { entries } = await read(db, actor, trip, activityId);
    const file = entries.length === 1 ? entries[0].files.find((file) => file.id === id) : undefined;
    if (!file) throw new ReceiptReadError('NOT_FOUND');
    return file;
  };
  const before = await resolve();
  const object = await headObject('receipts', before.key, { strict: true });
  if (!object || object.contentType !== before.contentType || object.size !== before.size)
    throw new ReceiptReadError('ATTACHMENT_UNAVAILABLE');
  const expiresAt = Date.now() + GET_TTL_SECONDS * 1000;
  const url = await presignGet('receipts', before.key, { noStore: true });
  // Signing crosses the transaction boundary. Never release a URL for a removed member or file.
  const current = await resolve();
  if (
    current.size !== before.size ||
    current.contentType !== before.contentType ||
    Date.now() >= expiresAt
  )
    throw new ReceiptReadError('ATTACHMENT_UNAVAILABLE');
  return ticketViewSchema.parse({
    ...current,
    activityId: activityId.toLowerCase(),
    url,
    expiresAt,
  });
}
