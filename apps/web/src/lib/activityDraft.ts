import { isLegType, sameEndpoint } from './places/transport';
import { pickerFields } from '@/lib/places/labels';
import {
  parseTravelTime,
  ticketInputSchema,
  type TicketKind,
  type TicketFields,
  type TravelTime,
} from '@travel-budget/contracts';
import type { Activity, ActivityType, ExpenseAttachment } from '@/types';
import type { ActivityPayload } from '@/hooks/queries/useItineraryMutations';
import type { LocationOption } from '@/components/location/LocationAutocomplete';

/** 編輯器內的活動草稿。time/endTime 以空字串表示未指定（submit 時轉成 null）；key 為前端 render key。 */
export interface ActivityDraft {
  key: string;
  /** 儲存身分獨立於 render key；新草稿沒有 MongoDB ID。 */
  id: string | null;
  time: string;
  endTime: string;
  travelMinutes?: string;
  travelMode?: TravelTime['mode'];
  endDayOffset: number | null;
  title: string;
  type: ActivityType;
  fromLocation?: LocationOption | null;
  location: LocationOption | null;
  locationName: string;
  note: string;
  confirmationCode: string;
  ticketDetails?: { kind: TicketKind; fields: TicketFields } | null;
  /** 票券附件（已上傳至 R2，含 key + 中繼資料）。 */
  attachments: ExpenseAttachment[];
}

export function incompletePair(d: ActivityDraft) {
  if (!isLegType(d.type)) return false;
  if (d.fromLocation) return !d.location || sameEndpoint(d.fromLocation, d.location);
  // Existing one-pin activities predate paired picks. Keep them editable.
  return !!d.location && (!d.id || d.fromLocation !== undefined);
}

function uid(): string {
  return typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : `act-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function makeEmptyActivity(): ActivityDraft {
  return {
    key: uid(),
    id: null,
    time: '',
    endTime: '',
    endDayOffset: 0,
    title: '',
    type: 'other',
    location: null,
    locationName: '',
    note: '',
    confirmationCode: '',
    attachments: [],
  };
}

/** 把已儲存的活動 DTO 轉成編輯器草稿（開啟對話框時用）。 */
export function dayActivitiesToDrafts(activities: Activity[]): ActivityDraft[] {
  return activities.map((a) => ({
    key: a.id || uid(),
    id: a.id,
    time: a.time ?? '',
    endTime: a.end_time ?? '',
    travelMinutes: a.travel_time ? String(a.travel_time.minutes) : '',
    travelMode: a.travel_time?.mode ?? 'other',
    endDayOffset: a.end_day_offset ?? null,
    title: a.title,
    type: a.type,
    ...(a.from_location && { fromLocation: a.from_location }),
    location: a.location ?? null,
    locationName: a.location_name ?? '',
    note: a.note ?? '',
    confirmationCode: a.confirmation_code ?? '',
    ...(a.ticket_details && {
      ticketDetails: { kind: a.ticket_details.kind, fields: a.ticket_details.fields },
    }),
    attachments: a.attachments ?? [],
  }));
}

/** 把草稿轉成送往 action 的 payload；丟掉沒填標題的空白列、修剪文字。 */
export function draftsToPayload(drafts: ActivityDraft[]): ActivityPayload[] {
  return drafts
    .filter((d) => d.title.trim())
    .map((d) => ({
      id: d.id,
      time: d.time || null,
      end_time: d.endTime || null,
      end_day_offset: d.endDayOffset,
      ...(d.travelMinutes !== undefined
        ? { travel_time: parseTravelTime(d.travelMinutes, d.travelMode ?? 'other') }
        : {}),
      title: d.title.trim(),
      type: d.type,
      ...(d.fromLocation !== undefined && {
        from_location: d.fromLocation ? pickerFields(d.fromLocation) : null,
      }),
      location: d.location ? pickerFields(d.location) : null,
      location_name: d.locationName.trim(),
      note: d.note.trim(),
      confirmation_code: d.confirmationCode.trim(),
      ...(d.ticketDetails !== undefined && {
        ticket_details: d.ticketDetails === null ? null : ticketInputSchema.parse(d.ticketDetails),
      }),
      attachments: d.attachments,
    }));
}
