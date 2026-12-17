import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';

import { friendNotificationTypes, tripNotificationTypes } from '@travel-budget/contracts';

export const NOTIFICATION_TYPES = [...tripNotificationTypes, ...friendNotificationTypes] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

/**
 * 一則「站內通知」——每位收件者一份（fan-out 寫入）。
 *
 * 設計取捨：
 * - **per-user**（非 per-trip）：`user` 為收件者，跨旅程的個人收件匣，旅程事件在
 *   讀取、計數與標記時另驗目前成員身分，好友事件限定沒有旅行的紀錄。
 * - **去正規化顯示欄位**（`tripName` / `actorName`）：通知是「事件當下」的快照，
 *   即時性與低成本讀取優先（讀取無需 populate，符合避免 N+1 的慣例）；事後改名
 *   不回溯是可接受且語意正確的。
 * - **`meta` 為型別相依的結構化資料**（金額、描述、關聯 id…）而非預先算好的字串，
 *   訊息文案在前端依收件者語系即時組出（i18n）。
 *
 * 無外鍵 cascade：刪除 Trip / 移除成員時需手動清理（見 deleteTrip / removeMember）。
 */
const NotificationSchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true }, // 收件者
    // 好友邀請等「非旅程」通知沒有 trip；舊資料全帶 trip，無需遷移。
    trip: { type: Schema.Types.ObjectId, ref: 'Trip', required: false },
    tripName: { type: String, default: '' },
    type: { type: String, enum: NOTIFICATION_TYPES, required: true },
    actor: { type: Schema.Types.ObjectId, ref: 'User', required: true }, // 觸發者
    actorName: { type: String, default: '' },
    meta: { type: Schema.Types.Mixed, default: {} },
    read: { type: Boolean, default: false },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
  }
);

// 收件匣查詢：某使用者的通知，新到舊。
NotificationSchema.index({ user: 1, createdAt: -1 });
// 未讀數查詢（badge）。
NotificationSchema.index({ user: 1, read: 1 });

export type NotificationDoc = InferSchemaType<typeof NotificationSchema>;

export const Notification: Model<NotificationDoc> =
  (mongoose.models.Notification as Model<NotificationDoc>) ??
  mongoose.model<NotificationDoc>('Notification', NotificationSchema);
