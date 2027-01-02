import { inviterMarkerPattern } from './tripInvite';
import { isLegType, sameEndpoint } from './places/transport';
import {
  activityLinkSchema,
  itineraryEndDayOffsetSchema,
  ticketInputSchema,
  travelTimeSchema,
  utcTimestampSchema,
} from '@travel-budget/contracts';
import { newPasswordSchema } from '@travel-budget/contracts';
import { displayNameInputSchema } from '@travel-budget/contracts';
import { expenseSplitInput, virtualMemberNameSchema } from '@travel-budget/contracts';
import { MAX_ITINERARY_ATTACHMENTS } from '@/lib/attachmentLimits';
import { MAX_ACTIVITIES_PER_DAY } from '@/lib/itineraryLimits';
import { isCalendarDate, MAX_ITINERARY_DAY_NUMBER } from '@/lib/itineraryDayTarget';
import { z } from 'zod';
import {
  utcOffsetMinutes,
  idSchema as contractId,
  paymentFieldsSchema,
  tripFieldsSchema,
  registerInput,
  passwordChangeInput,
  passwordResetRequestInput,
  passwordResetInput,
  emailChangeRequestInput,
  emailChangeConfirmInput,
  notificationPreferencesSchema,
} from '@travel-budget/contracts';
import { SUPPORTED_CURRENCY_CODES } from '@/constants/currencies';

// A map never grants access to later departures or to a different year via URL parameters.
export const footprintScopeSchema = z.strictObject({
  year: z.number().int().min(1).max(9999).nullable(),
  through: z.iso.date(),
});
export const footprintCodeSchema = z.string().regex(/^[a-z0-9]{6,10}$/);
export const footprintPublishSchema = footprintScopeSchema.extend({
  previous: footprintCodeSchema.nullable(),
});

// Currency codes
// 精選常用 6 種（保留供既有引用）；實際可接受的幣別為完整 ISO 4217 集合（見下方 schema）。
export const CURRENCIES = ['TWD', 'JPY', 'USD', 'EUR', 'HKD', 'THB'] as const;
export type CurrencyCode = (typeof CURRENCIES)[number];

// 幣別代碼驗證：接受任何 ISO 4217 幣別（不再限於精選 6 種）。
export const currencyCodeSchema = z
  .string()
  .refine((c) => SUPPORTED_CURRENCY_CODES.has(c), '不支援的幣別');

// Expense categories
export const CATEGORIES = [
  'accommodation',
  'transportation',
  'food',
  'shopping',
  'entertainment',
  'tickets',
  'other',
] as const;
export type ExpenseCategory = (typeof CATEGORIES)[number];

// MongoDB ObjectId（24 碼十六進位字串）。不 import mongoose 以避免污染 client bundle。
export const objectIdSchema = z.string().regex(/^[0-9a-fA-F]{24}$/, '無效的 ID 格式');

// Location schema
export const locationSchema = z.object({
  name: z.string(),
  names: z.record(z.string(), z.string()).optional(),
  display_name: z.string(),
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
  country: z.string().optional(),
  country_code: z.string().optional(),
  picker: z
    .strictObject({
      osm: z.string().regex(/^(node|way|relation):[1-9]\d{0,17}$/),
      kind: z.string().trim().min(1).max(80),
      category: z.string().max(80).optional(),
      original: z.string().max(500).optional(),
      regionCode: z
        .string()
        .regex(/^[A-Z]{2}-[A-Z0-9]{1,5}$/)
        .optional(),
      region: z.string().max(240).optional(),
      city: z.string().max(240).optional(),
    })
    .optional(),
});

// Trip schemas
export const createTripSchema = z
  .object({
    // Legacy Web forms cannot select or modify the ledger until B2.
    baseCurrency: z.never().optional(),
    base_currency: z.never().optional(),
    name: tripFieldsSchema.shape.name,
    description: tripFieldsSchema.shape.description.removeDefault().optional(),
    start_date: z
      .union([z.iso.date(), z.literal('')])
      .nullable()
      .optional(),
    end_date: z
      .union([z.iso.date(), z.literal('')])
      .nullable()
      .optional(),
    destination_location: locationSchema.optional().nullable(),
  })
  .refine((v) => !v.start_date || !v.end_date || v.start_date <= v.end_date, {
    message: '開始日期不能晚於結束日期',
  });

export const updateTripSchema = z
  .object({
    // Legacy Web forms cannot select or modify the ledger until B2.
    baseCurrency: z.never().optional(),
    base_currency: z.never().optional(),
    name: z.string().min(1, '旅行名稱不能為空').trim().optional(),
    description: z.string().nullable().optional(),
    start_date: z.string().nullable().optional(),
    end_date: z.string().nullable().optional(),
    destination_location: locationSchema.nullable().optional(),
  })
  .refine(
    (data) => {
      if (data.start_date && data.end_date) {
        return new Date(data.start_date) <= new Date(data.end_date);
      }
      return true;
    },
    { message: '開始日期不能晚於結束日期' }
  );

// 自訂標籤（自由文字，見 ROADMAP.md #18）：單一標籤 1–30 字元，trim 後不可為空。
const tagSchema = z.string().trim().min(1).max(30);

// 收據附件輸入（key 由 createReceiptUploadUrl 簽發；content_type/size 僅供前端顯示，
// 寫入前伺服器端會以 headObject 重新驗證後才採用）
export const attachmentInputSchema = z.object({
  key: z.string().min(1),
  content_type: z.string().min(1),
  size: z.number().int().positive(),
});

// Expense schemas
export const createExpenseSchema = z.object({
  itinerary_activity: activityLinkSchema.optional(),
  base_currency: currencyCodeSchema.optional(),
  client_request_id: z.string().uuid().optional(),
  payer_id: objectIdSchema,
  original_amount: z.number().positive('金額必須大於 0'),
  currency: currencyCodeSchema,
  exchange_rate: z.number().positive('匯率必須大於 0').default(1.0),
  description: z.string().min(1, '描述不能為空'),
  category: z.enum(CATEGORIES as unknown as [string, ...string[]]).default('other'),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '日期格式錯誤'),
  splits: z
    .array(
      z.object({
        user_id: objectIdSchema,
        share_amount: z.number().min(0),
      })
    )
    .min(1, '至少需要一位分帳對象'),
  attachments: z.array(attachmentInputSchema).max(10, '收據數量過多').optional(),
  // 可選的關聯行程日（可複選）；空陣列/省略＝不關聯。歸屬（須屬本 trip）由 action 驗證。
  itinerary_day_ids: z.array(objectIdSchema).max(60, '關聯行程日過多').optional(),
  // 自訂標籤（可複選，自由文字）；空陣列/省略＝無標籤。
  tags: z.array(tagSchema).max(20, '標籤數量過多').optional(),
  split: expenseSplitInput.optional(),
});

export const updateExpenseSchema = z.object({
  itinerary_activity: activityLinkSchema.nullable().optional(),
  client_request_id: z.string().uuid().optional(),
  expected_revision: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
  base_currency: currencyCodeSchema.optional(),
  payer_id: objectIdSchema.optional(),
  original_amount: z.number().positive('金額必須大於 0').optional(),
  currency: currencyCodeSchema.optional(),
  exchange_rate: z.number().positive('匯率必須大於 0').optional(),
  description: z.string().min(1, '描述不能為空').optional(),
  category: z.enum(CATEGORIES as unknown as [string, ...string[]]).optional(),
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, '日期格式錯誤')
    .optional(),
  splits: z
    .array(
      z.object({
        user_id: objectIdSchema,
        share_amount: z.number().min(0),
      })
    )
    .min(1, '至少需要一位分帳對象')
    .optional(),
  attachments: z.array(attachmentInputSchema).max(10, '收據數量過多').optional(),
  // 可選的關聯行程日（可複選）；傳空陣列可清除關聯。欄位出現才更新。歸屬由 action 驗證。
  itinerary_day_ids: z.array(objectIdSchema).max(60, '關聯行程日過多').optional(),
  // 自訂標籤（可複選，自由文字）；傳空陣列可清除標籤。欄位出現才更新。
  tags: z.array(tagSchema).max(20, '標籤數量過多').optional(),
});

// Budget schemas（金額一律基準幣 TWD）
export const setBudgetSchema = z.object({
  expected_revision: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
  base_currency: currencyCodeSchema.optional(),
  total: z.number().min(0, '預算不能為負').nullable().optional(),
  categories: z
    .array(
      z.object({
        category: z.enum(CATEGORIES as unknown as [string, ...string[]]),
        amount: z.number().min(0, '預算不能為負'),
      })
    )
    .optional(),
});

// 旅程幣別設定：常用幣別清單（rate 為自訂匯率 1 外幣 = ? TWD，null = 用即時匯率）
// 與新增支出的預設幣別。兩者皆空 → action 會把整個 currencySettings 清為 null。
export const setCurrencySettingsSchema = z.object({
  expected_revision: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
  base_currency: currencyCodeSchema.optional(),
  default_currency: currencyCodeSchema.nullable().optional(),
  currencies: z
    .array(
      z.object({
        code: currencyCodeSchema,
        rate: z.number().positive('匯率必須大於 0').nullable().optional(),
      })
    )
    .max(30, '常用幣別過多')
    .optional(),
});

// Payment schemas（結算還款；金額一律基準幣 TWD）
export const recordPaymentSchema = paymentFieldsSchema;

// Auth schemas
export const loginSchema = z.object({
  username: z.string().min(1, '請輸入用戶名'),
  password: z.string().min(1, '請輸入密碼'),
});

export const registerSchema = registerInput;
export const requestPasswordResetSchema = passwordResetRequestInput;
export const resetPasswordSchema = passwordResetInput;

// These references select a specific operation. The signed-in account and
// current state are still checked separately inside each write transaction.
const accountActionReference = z.string().regex(/^[a-f0-9]{64}$/);
export const revokeAccountSessionSchema = z.strictObject({
  handle: accountActionReference,
  current_password: passwordChangeInput.shape.current_password,
});
export const deleteAccountSchema = z.strictObject({
  confirmed: z.literal(true),
  requestId: z.uuidv4(),
  current_password: passwordChangeInput.shape.current_password,
});
export const cancelEmailChangeReferenceSchema = accountActionReference.optional();

// 個人資料 / 密碼更新。換信箱須另經原信箱核准及新信箱驗證，不接受 new_email。
export const updateProfileSchema = z
  .object({
    display_name: displayNameInputSchema.optional(),
    current_password: z.string().optional(),
    new_password: newPasswordSchema.optional(),
  })
  .refine(
    (data) => {
      // If new_password is provided, current_password must also be provided
      if (data.new_password && !data.current_password) {
        return false;
      }
      return true;
    },
    { message: '修改密碼需要輸入目前密碼', path: ['current_password'] }
  );

// 申請人以目前登入身分索取兩封信。原信箱使用帳號語系，新信箱使用申請畫面的語系。
export const requestEmailChangeSchema = emailChangeRequestInput;
export const reviewEmailChangeSchema = z.strictObject({
  token: z.string().regex(/^[a-f0-9]{24}\.[\w-]{43}$/),
  decision: z.enum(['preview', 'approve', 'cancel']),
});
// Legacy Web callers may supply only code; new clients also bind the displayed destination.
export const confirmEmailChangeSchema = emailChangeConfirmInput.extend({
  new_email: emailChangeConfirmInput.shape.new_email.optional(),
});

// Notification preferences: independent partial updates; reject unknown targets/fields.
export const notificationPrefsSchema = z
  .object({
    notify_by_email: notificationPreferencesSchema.shape.notifyByEmail.optional(),
    locale: notificationPreferencesSchema.shape.locale.optional(),
  })
  .strict()
  .refine((value) => value.notify_by_email !== undefined || value.locale !== undefined);

// Web Push 訂閱（W3C PushSubscriptionJSON 的子集，ROADMAP #9 Phase 3）。前端傳入
// subscription.toJSON()，只取送推播必要的 endpoint + keys；expirationTime 不存。
export const pushSubscriptionSchema = z.object({
  endpoint: z.string().url('無效的訂閱端點'),
  keys: z.object({
    p256dh: z.string().min(1),
    auth: z.string().min(1),
  }),
});

export const tripFriendPromptSchema = z.strictObject({
  tripId: objectIdSchema,
  by: z.string().regex(inviterMarkerPattern).optional(),
});
export const friendLinkCodeSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export const friendLookupSchema = z.union([
  z.strictObject({
    username: z
      .string()
      .trim()
      .max(201)
      .transform((value) => value.replace(/^@/, '').trim())
      .pipe(z.string().min(1).max(200)),
  }),
  z.strictObject({ code: friendLinkCodeSchema }),
]);
export const friendLinkChangeSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('rotate'), previous: friendLinkCodeSchema.nullable() }),
  z.strictObject({ action: z.literal('revoke'), previous: friendLinkCodeSchema }),
]);

// Member schemas
export const addVirtualMemberSchema = z.object({
  display_name: virtualMemberNameSchema,
});

// 從好友一次挑選多人加入旅程（ROADMAP #12 Phase 3）。上限與 UI 一次可選人數對齊。
export const addFriendsToTripSchema = z.object({
  friend_ids: z.array(objectIdSchema).min(1, '請至少選擇一位好友').max(50, '一次最多加入 50 人'),
});

// Itinerary schemas
// "HH:mm" 24 小時制；空字串 / null / 省略皆視為未指定（統一轉成 null）。
const timeOfDaySchema = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, '時間格式需為 HH:mm')
  .or(z.literal(''))
  .nullable()
  .optional()
  .transform((v) => v || null);

// 新活動內容；既有活動的身分另外由更新 schema 驗證。
export const activitySchema = z
  .object({
    time: timeOfDaySchema,
    end_time: timeOfDaySchema,
    end_day_offset: itineraryEndDayOffsetSchema.optional(),
    travel_time: travelTimeSchema.nullable().optional(),
    title: z.string().min(1, '活動標題不能為空').trim(),
    type: z
      .enum([
        'sightseeing',
        'food',
        'flight',
        'ground_transport',
        'transport',
        'accommodation',
        'shopping',
        'activity',
        'other',
      ])
      .default('other'),
    from_location: locationSchema.nullable().optional(),
    location: locationSchema.nullable().optional(),
    // AI 匯入等來源可只有地點文字；不可為了符合結構化 location 而虛構座標。
    location_name: z.string().trim().max(300, '地點文字過長').default(''),
    note: z.string().default(''),
    confirmation_code: z.string().default(''),
    ticket_details: ticketInputSchema.nullable().optional(),
    // 票券附件（重用收據的 attachmentInputSchema：只帶 key，size/type 由 action 以 headObject 驗證）。
    attachments: z
      .array(attachmentInputSchema)
      .max(MAX_ITINERARY_ATTACHMENTS, '附件數量過多')
      .optional(),
  })
  .refine(
    (a) =>
      !a.from_location ||
      (isLegType(a.type) &&
        !!a.location &&
        !a.location_name &&
        !sameEndpoint(a.from_location, a.location)),
    { path: ['from_location'], message: '交通活動請分別選擇出發地與抵達地' }
  );

// 嚴格日曆日：擋掉 2026-02-30 這類格式正確但不存在的日期。
export const calendarDateSchema = z.string().refine(isCalendarDate, '日期格式錯誤');

const statsRange = {
  offsetMinutes: utcOffsetMinutes.optional(),
  baseCurrency: currencyCodeSchema.optional(),
  displayCurrency: currencyCodeSchema.optional(),
  startDate: calendarDateSchema.optional(),
  endDate: calendarDateSchema.optional(),
};
const statsFilters = z
  .object({
    itemId: contractId.optional(),
    tripId: z.string().optional(),
    expenseId: z.string().optional(),
    category: z.string().optional(),
    tag: z.string().optional(),
  })
  .strict();
export const personalStatsSchema = z
  .object({
    ...statsRange,
    timelineInterval: z.enum(['day', 'week', 'month']).optional(),
    timelineFilters: statsFilters.optional(),
  })
  .strict()
  .refine((o) => !o.baseCurrency || !o.displayCurrency);
export const personalStatsPageSchema = z
  .object({
    ...statsRange,
    sort: z.enum(['dateDesc', 'dateAsc', 'amountAsc', 'amountDesc']).optional(),
    cursor: z.string().max(512).optional(),
    filters: statsFilters
      .extend({
        periodStart: calendarDateSchema.optional(),
        periodEnd: calendarDateSchema.optional(),
      })
      .optional(),
    ratesAsOf: z
      .number()
      .int()
      .positive()
      .refine((v) => v <= Date.now())
      .optional(),
  })
  .strict()
  .refine((o) => (o.displayCurrency ? !o.baseCurrency && !!o.ratesAsOf : !o.ratesAsOf));

/**
 * 新增行程日的目標，日期與天數互斥（`strict` 讓同時傳兩者直接失敗，不會被當成舊輸入吞掉）。
 * `expected_*` 是表單開啟時看到的旅程起訖；交易內比對不符即回 TRIP_DATES_CHANGED，
 * 避免使用者以舊基準算出的 Day N 建到別天。
 */
export const itineraryDayTargetSchema = z.union([
  z
    .object({
      date: calendarDateSchema,
      expected_start_date: calendarDateSchema,
      expected_end_date: calendarDateSchema.nullable(),
    })
    .strict(),
  z
    .object({
      day_number: z.number().int().min(1).max(MAX_ITINERARY_DAY_NUMBER),
      expected_start_date: z.null(),
      expected_end_date: calendarDateSchema.nullable(),
    })
    .strict(),
]);

export const createItineraryDaySchema = z.object({
  title: z.string().min(1, '標題不能為空').trim(),
  content: z.string().default(''),
  location: locationSchema.nullable().optional(),
  activities: z.array(activitySchema).max(MAX_ACTIVITIES_PER_DAY).optional(),
  // 省略＝尚未更新的舊頁面，沿用接在最後一天；給了就必須完整且合法。
  target: itineraryDayTargetSchema.optional(),
});

// 更新必須明確區分既有活動與新增列，避免舊客戶端省略 ID 後重建整天身分。
export const updateActivitySchema = activitySchema.safeExtend({
  id: z
    .string()
    .regex(/^[a-f0-9]{24}$/)
    .nullable(),
});

export const updateItineraryDaySchema = z.object({
  expected_revision: z
    .number()
    .int()
    .min(0)
    .max(Number.MAX_SAFE_INTEGER - 1),
  title: z.string().min(1, '標題不能為空').trim().optional(),
  content: z.string().optional(),
  // 與新增共用上限；範圍與唯一性由 action 在交易內驗證（見 itinerary.actions.ts）。
  day_number: z.number().int().min(1).max(MAX_ITINERARY_DAY_NUMBER).optional(),
  location: locationSchema.nullable().optional(),
  activities: z.array(updateActivitySchema).max(MAX_ACTIVITIES_PER_DAY).optional(),
});

const activityMutationBaseSchema = z.object({
  expected_activity_revision: z
    .number()
    .int()
    .min(0)
    .max(Number.MAX_SAFE_INTEGER - 1),
});
const activityIdSchema = z.string().regex(/^[a-f0-9]{24}$/);
export const mutateItineraryActivitySchema = z.discriminatedUnion('operation', [
  z.object({ operation: z.literal('add'), activity: activitySchema }),
  activityMutationBaseSchema.extend({
    operation: z.literal('update'),
    activity_id: activityIdSchema,
    activity: activitySchema,
  }),
  activityMutationBaseSchema.extend({
    operation: z.literal('delete'),
    activity_id: activityIdSchema,
  }),
]);
export type MutateItineraryActivityInput = z.infer<typeof mutateItineraryActivitySchema>;

// Checklist schemas（打包清單 / 待辦；任何成員皆可編輯）
export const createChecklistSchema = z.object({
  title: z.string().min(1, '清單名稱不能為空').trim(),
});

export const updateChecklistSchema = z.object({
  title: z.string().min(1, '清單名稱不能為空').trim(),
});

export const checklistKindSchema = z.enum(['todo', 'packing', 'shopping']);

// 一次帶項目建立清單（範本 / 從其他旅程複製）；只帶項目文字，勾選一律清空、不帶指派。
export const createChecklistWithItemsSchema = z.object({
  title: z.string().min(1, '清單名稱不能為空').trim(),
  kind: checklistKindSchema.default('todo'),
  items: z.array(z.string().min(1).trim()).max(100, '項目過多（上限 100 項）').default([]),
});

export const addChecklistItemSchema = z.object({
  text: z.string().min(1, '項目內容不能為空').trim(),
  assignee_id: objectIdSchema.nullable().optional(),
});

export const updateChecklistItemSchema = z
  .object({
    text: z.string().min(1, '項目內容不能為空').trim().optional(),
    done: z.boolean().optional(),
    // assignee_id 可被設為 null 以清除指派；故只要欄位有出現就寫入。
    assignee_id: objectIdSchema.nullable().optional(),
  })
  .refine((d) => d.text !== undefined || d.done !== undefined || d.assignee_id !== undefined, {
    message: '沒有可更新的欄位',
  });

export const createCommentSchema = z.object({
  body: z.string().trim().min(1, '留言不能為空').max(1000, '留言過長（上限 1000 字）'),
});

// Note schemas（隨手記；任何成員皆可編輯，比照 Checklist 的成員信任模型）
// 上限是防呆而非產品限制：隨手記支援 Markdown 長筆記（前端 Composer/EditDialog 共用此常數）。
export const NOTE_TEXT_MAX = 10000;
const noteTextSchema = z
  .string()
  .trim()
  .min(1, '內容不能為空')
  .max(NOTE_TEXT_MAX, `內容過長（上限 ${NOTE_TEXT_MAX} 字）`);
// 照片附件沿用收據的 attachmentInputSchema（只帶 key，size/type 由 action 以 headObject 驗證）。
const noteAttachmentsSchema = z.array(attachmentInputSchema).max(6, '照片數量過多');

export const createNoteSchema = z.object({
  text: noteTextSchema,
  attachments: noteAttachmentsSchema.optional(),
});

export const updateNoteSchema = z
  .object({
    text: noteTextSchema.optional(),
    attachments: noteAttachmentsSchema.optional(),
    pinned: z.boolean().optional(),
  })
  .refine((d) => d.text !== undefined || d.attachments !== undefined || d.pinned !== undefined, {
    message: '沒有可更新的欄位',
  });

export const planNoteSchema = z.object({
  day_id: objectIdSchema,
});

// ── 旅程相簿（Album，ROADMAP #21）────────────────────────────────────
// 成員信任模型（同隨手記）：任何成員皆可上傳／編輯／刪除。

/** 說明文字上限（相片說明是一句話，不是筆記）。 */
export const PHOTO_CAPTION_MAX = 500;
/** 一次可送出的相片數（前端一次挑 20 張＝20 個 headObject，但只有一次 DB round trip）。 */
export const PHOTO_BATCH_MAX = 20;
/**
 * 每旅程的相片軟上限：超過就擋新上傳（不動既有的，也不刪）。
 *
 * 放在這裡而不是 photo.actions.ts，是因為 `'use server'` 的檔案**只能 export async function**
 * ——export 一個常數會讓 production build 失敗（`next build` 才抓得到，tsc／lint／測試都不會）。
 */
export const PHOTO_LIMIT_PER_TRIP = 300;

/*
 * 以下三個 EXIF 邊界是本檔與 [exif.ts](./exif.ts) 的**共用定義**——exif.ts 反過來 import
 * 它們。刻意不各寫一份：兩邊的規則必須一致（一邊清乾淨、一邊是安全邊界），
 * 而「靠註解提醒兩邊要同步」遲早會漂掉，用 import 讓它由結構保證。
 */
/** 字串型 EXIF 欄位長度上限（機身/鏡頭名稱都遠短於此；只擋異常）。 */
export const EXIF_STRING_MAX = 100;
/** 合理拍攝時間的下界。相機沒電/初始化失敗時常寫出 1970 或 2000-01-01 這種預設值。 */
export const PHOTO_TAKEN_AT_MIN_MS = Date.UTC(1990, 0, 1);
/** 拍攝時間允許超前現在的寬容量（裝置時區/時鐘誤差）。 */
export const PHOTO_TAKEN_AT_FUTURE_TOLERANCE_MS = 24 * 60 * 60 * 1000;

const photoCaptionSchema = z
  .string()
  .trim()
  .max(PHOTO_CAPTION_MAX, `說明過長（上限 ${PHOTO_CAPTION_MAX} 字）`);

/**
 * EXIF 是**不可信輸入**：上傳走 presigned PUT「瀏覽器直傳 R2」，server 看不到 bytes，
 * 因此無法自行重新推導這些值——client 送什麼就是什麼。這裡是唯一的把關點。
 *
 * 範圍與 lib/exif.ts 的正規化一致（共用上面的常數），但那邊是「清乾淨」、這邊才是
 * 安全邊界：前端可以被繞過，這裡不行。
 */
const photoExifFieldsSchema = z.object({
  make: z.string().max(EXIF_STRING_MAX).optional(),
  model: z.string().max(EXIF_STRING_MAX).optional(),
  lens: z.string().max(EXIF_STRING_MAX).optional(),
  iso: z.number().positive().optional(),
  f_number: z.number().positive().optional(),
  exposure_time: z.number().positive().optional(),
  focal_length: z.number().positive().optional(),
  orientation: z.number().int().min(1).max(8).optional(),
});

/**
 * 拍攝時間。**`utcTimestampSchema` 只驗格式、不驗範圍**——`9999-01-01` 是合法的
 * ISO 字串，放行的話偽造一次呼叫就能讓一張相片永遠置頂於相簿（主排序是 takenAt）。
 * 故這裡自己夾範圍，與 exif.ts 的 client 端正規化同界。
 */
const photoTakenAtSchema = utcTimestampSchema.refine((s) => {
  const ms = Date.parse(s);
  return (
    Number.isFinite(ms) &&
    ms >= PHOTO_TAKEN_AT_MIN_MS &&
    ms <= Date.now() + PHOTO_TAKEN_AT_FUTURE_TOLERANCE_MS
  );
}, '拍攝時間不在合理範圍');

const photoTakenLocalDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, '拍攝日期格式錯誤')
  .refine((value) => {
    const date = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
  }, '拍攝日期不存在');

const photoLocationSchema = z.object({
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
});

/**
 * 一張相片的入庫輸入。`key`／`thumb_key` 的歸屬（須屬本 trip 的 photos/ 前綴）與真實
 * size/type 由 action 以 isPhotoKeyForTrip + headObject 覆驗——presigned PUT 管不住
 * client 實際送出的內容，故白名單與上限在 server 端仍是硬防線。
 */
const photoItemSchema = z
  .object({
    key: z.string().min(1),
    thumb_key: z.string().min(1),
    width: z.number().int().nonnegative().max(100000).optional(),
    height: z.number().int().nonnegative().max(100000).optional(),
    taken_at: photoTakenAtSchema.nullish(),
    taken_local_date: photoTakenLocalDateSchema.nullish(),
    taken_date_source: z.enum(['exif', 'file']).nullish(),
    location: photoLocationSchema.nullish(),
    exif: photoExifFieldsSchema.optional(),
    caption: photoCaptionSchema.optional(),
  })
  .superRefine((item, ctx) => {
    if (!!item.taken_local_date !== !!item.taken_date_source) {
      ctx.addIssue({
        code: 'custom',
        message: '拍攝當地日期與來源必須同時提供',
        path: ['taken_local_date'],
      });
    }
  });

export const addPhotosSchema = z.object({
  items: z
    .array(photoItemSchema)
    .min(1, '沒有可新增的相片')
    .max(PHOTO_BATCH_MAX, '一次上傳的相片過多'),
});

export const updatePhotoSchema = z
  .object({
    caption: photoCaptionSchema.optional(),
    itinerary_day_id: objectIdSchema.nullish(),
    location: photoLocationSchema.nullish(),
  })
  .refine(
    (d) => d.caption !== undefined || d.itinerary_day_id !== undefined || d.location !== undefined,
    { message: '沒有可更新的欄位' }
  );

/**
 * 批次刪除。上限取 PHOTO_LIMIT_PER_TRIP——「全選後刪除」是刻意支援的操作，
 * 而一個旅程的相片數本來就以它為界，再低的上限只會讓全選失敗。
 */
export const deletePhotosSchema = z.object({
  photo_ids: z
    .array(objectIdSchema)
    .min(1, '沒有可刪除的相片')
    .max(PHOTO_LIMIT_PER_TRIP, '一次刪除的相片過多'),
});

// ── 旅行成就（Collections，ROADMAP #19）──────────────────────────────
// user-level 終身紀錄的補登/編輯。trip_id 沿用 tripIdOrCode 雙重接受
// （ObjectId 或 hash_code，由 action 以 getTripMembership 解析＋驗證成員身分）。
const datePrecisionSchema = z.enum(['day', 'month', 'year']).default('day');
const ymdSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '日期格式錯誤');
export const tripIdOrCodeSchema = z
  .string()
  .regex(/^([0-9a-fA-F]{24}|[a-z0-9]{6,10})$/, '無效的旅程識別碼');

export const routeIssuePreferenceSchema = z.strictObject({
  tripId: tripIdOrCodeSchema,
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  ignored: z.boolean(),
});
export type RouteIssuePreference = z.infer<typeof routeIssuePreferenceSchema>;

export const confirmMapPlacesSchema = z.strictObject({
  tripId: tripIdOrCodeSchema,
  selections: z
    .array(
      z.strictObject({
        target: z
          .string()
          .max(64)
          .regex(/^(?:destination|[a-f0-9]{24}:(?:0|[1-9]\d{0,11}):(?:0|[1-9]\d{0,5}))$/),
        fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
        placeId: z
          .string()
          .max(100)
          .regex(/^[a-z]+:[a-zA-Z0-9:-]+$/),
      })
    )
    .min(1)
    .max(1000)
    .refine((items) => new Set(items.map((i) => i.target)).size === items.length),
});
export type ConfirmMapPlacesInput = z.infer<typeof confirmMapPlacesSchema>;

export const createFlightRecordSchema = z
  .object({
    trip_id: tripIdOrCodeSchema.nullable().optional(),
    // 來源行程活動 id（一鍵帶入防重複）：有值時必須同時帶 trip_id，歸屬由 action 驗證
    source_activity_id: objectIdSchema.nullable().optional(),
    date: ymdSchema,
    date_precision: datePrecisionSchema,
    // IATA 航空公司代碼；只驗格式，目錄比對在前端（見 FlightRecord model 註解）
    airline: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9]{2}$/, '航空公司代碼格式錯誤'),
    flight_no: z.string().trim().toUpperCase().max(8, '航班號過長').default(''),
    from_airport: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{3}$/, '機場代碼格式錯誤')
      .nullable()
      .optional(),
    to_airport: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{3}$/, '機場代碼格式錯誤')
      .nullable()
      .optional(),
    cabin: z.enum(['economy', 'premium_economy', 'business', 'first']).nullable().optional(),
    note: z.string().trim().max(500, '備註過長').default(''),
  })
  .refine((d) => !d.from_airport || d.from_airport !== d.to_airport, {
    // 起訖相同的航線距離為 0、地圖畫不出來；既有舊資料不擋讀取，下次編輯時才須修正。
    message: '出發與抵達機場不能相同',
    path: ['to_airport'],
  });

// 表單一律整筆送出（欄位少），更新沿用建立的完整 schema（整筆覆寫語意）。
export const updateFlightRecordSchema = createFlightRecordSchema;

export const createStayRecordSchema = z.object({
  trip_id: tripIdOrCodeSchema.nullable().optional(),
  // 同 createFlightRecordSchema.source_activity_id
  source_activity_id: objectIdSchema.nullable().optional(),
  check_in: ymdSchema,
  date_precision: datePrecisionSchema,
  nights: z.number().int().min(1, '晚數至少 1').max(365, '晚數過大').nullable().optional(),
  // 品牌目錄 id 的存在性由 action 以 HOTEL_BRAND_IDS 驗證（避免 schema 與目錄的 import 循環）
  brand: z.string().max(60).nullable().optional(),
  hotel_name: z.string().trim().min(1, '飯店名稱不能為空').max(120, '飯店名稱過長'),
  stars: z.number().int().min(1).max(5).nullable().optional(),
  city: z.string().trim().max(80, '城市名過長').default(''),
  note: z.string().trim().max(500, '備註過長').default(''),
});

export const updateStayRecordSchema = createStayRecordSchema;

// Type exports
export type CreateChecklistInput = z.infer<typeof createChecklistSchema>;
export type CreateChecklistWithItemsInput = z.infer<typeof createChecklistWithItemsSchema>;
export type UpdateChecklistInput = z.infer<typeof updateChecklistSchema>;
export type AddChecklistItemInput = z.infer<typeof addChecklistItemSchema>;
export type UpdateChecklistItemInput = z.infer<typeof updateChecklistItemSchema>;
export type UpdateActivityInput = z.infer<typeof updateActivitySchema>;
export type ActivityInput = z.infer<typeof activitySchema>;
export type CreateItineraryDayInput = z.infer<typeof createItineraryDaySchema>;
export type ItineraryDayTargetInput = z.infer<typeof itineraryDayTargetSchema>;
export type UpdateItineraryDayInput = z.infer<typeof updateItineraryDaySchema>;
export type CreateTripInput = z.infer<typeof createTripSchema>;
export type UpdateTripInput = z.infer<typeof updateTripSchema>;
export type SetBudgetInput = z.infer<typeof setBudgetSchema>;
export type SetCurrencySettingsInput = z.infer<typeof setCurrencySettingsSchema>;
export type RecordPaymentInput = z.input<typeof recordPaymentSchema>;
export type AttachmentInput = z.infer<typeof attachmentInputSchema>;
export type CreateExpenseInput = z.infer<typeof createExpenseSchema>;
export type UpdateExpenseInput = z.infer<typeof updateExpenseSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type RegisterInput = z.infer<typeof registerSchema>;
export type RequestPasswordResetInput = z.infer<typeof requestPasswordResetSchema>;
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;
export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;
export type ConfirmEmailChangeInput = z.infer<typeof confirmEmailChangeSchema>;
export type AddVirtualMemberInput = z.infer<typeof addVirtualMemberSchema>;
export type AddFriendsToTripInput = z.infer<typeof addFriendsToTripSchema>;
export type LocationInput = z.infer<typeof locationSchema>;
export type CreateCommentInput = z.infer<typeof createCommentSchema>;
export type CreateNoteInput = z.infer<typeof createNoteSchema>;
export type UpdateNoteInput = z.infer<typeof updateNoteSchema>;
export type PlanNoteInput = z.infer<typeof planNoteSchema>;
export type AddPhotosInput = z.infer<typeof addPhotosSchema>;
export type UpdatePhotoInput = z.infer<typeof updatePhotoSchema>;
export type DeletePhotosInput = z.infer<typeof deletePhotosSchema>;
export type PhotoItemInput = z.infer<typeof photoItemSchema>;
export type CreateFlightRecordInput = z.infer<typeof createFlightRecordSchema>;
export type CreateStayRecordInput = z.infer<typeof createStayRecordSchema>;
