import {
  MAX_ITINERARY_END_DAY_OFFSET,
  TRAVEL_MODES,
  ticketDetailsSchema,
} from '@travel-budget/contracts';
import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';

/** 當日活動的類型。`transport` 僅保留給舊資料，新活動拆成航班與地面交通。 */
export const ACTIVITY_TYPES = [
  'sightseeing',
  'food',
  'flight',
  'ground_transport',
  'transport',
  'accommodation',
  'shopping',
  'activity',
  'other',
] as const;

/**
 * 行程當日的單一活動（內嵌於 ItineraryDay）。比照 Checklist.items：數量有界、支援單筆原子更新，
 * 由 Mongoose 自動帶 `_id` 作為前端 render key。time/endTime 為 "HH:mm"（24h）字串或 null；
 * confirmationCode 為訂位/票券確認碼（敏感，不外洩到公開分享路由）。
 */
/**
 * 票券附件（訂房單 / 機票 / 入場券）。形狀同 Expense.attachments：存 R2 物件 key + 中繼資料，
 * 不存 url。檔案放**私有 receipts bucket** 的 `itinerary/<tripId>/` 命名空間（與收據共用 bucket、
 * 前綴不同）。屬敏感資訊，公開分享路由不回傳（比照 confirmationCode / 收據）。
 */
const ActivityAttachmentSchema = new Schema(
  {
    key: { type: String, required: true },
    contentType: { type: String, required: true },
    size: { type: Number, required: true },
    uploadedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    uploadedAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

// An optional reserve for arriving at a stop. Absence is meaningful: no estimate.
const TravelTimeSchema = new Schema(
  {
    mode: { type: String, enum: TRAVEL_MODES, required: true },
    minutes: { type: Number, min: 1, max: 1440, validate: Number.isInteger, required: true },
  },
  { _id: false }
);

const ActivitySchema = new Schema({
  travelTime: { type: TravelTimeSchema, default: undefined },
  revision: { type: Number, required: true, default: 0, min: 0 },
  // "HH:mm" 24 小時制；null＝未指定時間（渲染時排在有時間的活動之後）
  time: { type: String, default: null },
  endTime: { type: String, default: null },
  // Missing/nullable is deliberately unconfirmed, never guessed from time/endTime.
  endDayOffset: {
    type: Number,
    default: null,
    min: -MAX_ITINERARY_END_DAY_OFFSET,
    max: MAX_ITINERARY_END_DAY_OFFSET,
    validate: { validator: (value: number | null) => value === null || Number.isInteger(value) },
  },
  title: { type: String, required: true },
  type: { type: String, enum: ACTIVITY_TYPES, default: 'other' },
  // 交通活動的起點。既有 location 在配對時代表終點。
  fromLocation: { type: Schema.Types.Mixed, default: undefined },
  // 活動地點（城市/景點），結構同 ItineraryDay.location；null＝未設。
  location: { type: Schema.Types.Mixed, default: null },
  // 未經 geocoding 的純文字地點（例如外部 MCP 助理新增）；不可虛構座標塞進 location。
  locationName: { type: String, default: '' },
  note: { type: String, default: '' },
  // 訂位/票券確認碼（航班 PNR、訂房代號…）；屬敏感資訊，公開分享路由不回傳。
  confirmationCode: { type: String, default: '' },
  // An optional, strictly validated value. No backfill for pre-existing bookings.
  ticketDetails: {
    type: Schema.Types.Mixed,
    default: undefined,
    validate: (value: unknown) => ticketDetailsSchema.safeParse(value).success,
  },
  // 票券附件（內嵌）；舊資料無此欄位時為空陣列。
  attachments: { type: [ActivityAttachmentSchema], default: [] },
});

const ItineraryDaySchema = new Schema(
  {
    trip: { type: Schema.Types.ObjectId, ref: 'Trip', required: true },
    revision: { type: Number, required: true, default: 0, min: 0 },
    dayNumber: { type: Number, required: true },
    title: { type: String, required: true },
    content: { type: String, default: '' },
    // 當日地點（城市等較小範圍），用於旅行地圖的熱點圖；舊資料無此欄位即不計入。
    location: { type: Schema.Types.Mixed },
    // 當日活動時間軸（內嵌）；舊資料無此欄位時為空陣列。
    activities: { type: [ActivitySchema], default: [] },
    // MCP／行程追加逐日冪等鍵；純伺服器欄位，不進一般／公開 DTO。
    appliedImportKeys: { type: [String], default: [] },
  },
  {
    timestamps: true,
  }
);

// 取代原 (trip_id, day_number) 的 UNIQUE 約束
ItineraryDaySchema.index({ trip: 1, dayNumber: 1 }, { unique: true });

export type ItineraryDayDoc = InferSchemaType<typeof ItineraryDaySchema>;

export const ItineraryDay: Model<ItineraryDayDoc> =
  (mongoose.models.ItineraryDay as Model<ItineraryDayDoc>) ??
  mongoose.model<ItineraryDayDoc>('ItineraryDay', ItineraryDaySchema);
