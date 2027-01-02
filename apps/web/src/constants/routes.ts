/**
 * Application route constants
 * Use these instead of hardcoding route strings
 */
export const ROUTES = {
  // Public routes
  HOME: '/',
  PRIVACY: '/privacy',
  TERMS: '/terms',
  LOGIN: '/login',
  WEB_SESSION: '/session',
  FRIEND_INVITE: '/friend-invite',
  EMAIL_CHANGE_REVIEW: '/email-change',

  // Protected routes
  TRIPS: '/trips',
  MAP: '/map',
  STATS: '/stats',
  WRAPPED: '/wrapped',
  // 旅行成就（飛行/住宿終身紀錄＋造訪國家），user-level 頁
  COLLECTIONS: '/collections',
  // 旅行地圖公開分享頁（去識別化、唯讀，不需登入）
  MAP_SHARE: (code: string) => `/map/share/${code}`,
  // 年度回顧公開分享頁（去識別化、唯讀，不需登入）
  WRAPPED_SHARE: (code: string, year: string | number) => `/wrapped/share/${code}/${year}`,
  // 成就徽章公開分享卡（去識別化：只露徽章與彙總數量，不需登入）
  COLLECTIONS_SHARE: (code: string) => `/collections/share/${code}`,
  // 旅程相簿公開分享頁（純相片牌：相片＋說明＋日期＋旅程名，無位置，不需登入）
  ALBUM_SHARE: (code: string) => `/album/share/${code}`,
  // 行程空間落點＝行程分頁（分頁列第一個）；支出移到 /expenses 子路由
  TRIP_DETAIL: (id: string | number) => `/trips/${id}`,
  TRIP_EXPENSES: (id: string | number) => `/trips/${id}/expenses`,
  TRIP_SETTLEMENT: (id: string | number) => `/trips/${id}/settlement`,
  TRIP_NOTES: (id: string | number) => `/trips/${id}/notes`,
  TRIP_ALBUM: (id: string | number) => `/trips/${id}/album`,
  TRIP_CHECKLISTS: (id: string | number) => `/trips/${id}/checklists`,
  TRIP_STATS: (id: string | number) => `/trips/${id}/stats`,
  TRIP_ACTIVITY: (id: string | number) => `/trips/${id}/activity`,
  TRIP_MEMBERS: (id: string | number) => `/trips/${id}/settings#members`,
  TRIP_SETTINGS: (id: string | number) => `/trips/${id}/settings`,
  SETTINGS: '/settings',
  SETTINGS_CURRENCY: '/settings#display-currency',
  // 「我的」子頁（settings 由單頁拆成列表選單＋子頁，UI/UX 重設計 5.5）
  ITINERARY_DRAFT: (id: string) => '/settings/assistants/itinerary/' + id,
  TRIP_DRAFT: (id: string) => '/settings/assistants/trips/' + id,
  MEMBER_DRAFT: (id: string) => '/settings/assistants/members/' + id,
  CHECKLIST_DRAFT: (id: string) => '/settings/assistants/checklists/' + id,
  NOTE_DRAFT: (id: string) => '/settings/assistants/notes/' + id,
  LEDGER_DRAFT: (id: string) => '/settings/assistants/ledger/' + id,
  BUDGET_DRAFT: (id: string) => '/settings/assistants/budget/' + id,
  SETTINGS_ASSISTANTS: '/settings/assistants',
  ASSISTANT_HISTORY: '/settings/assistants/activity',
  ASSISTANT_ACTIVITY: (source: string, id: string, date?: string) =>
    '/settings/assistants/activity/' + source + '/' + id + (date ? '?date=' + date : ''),
  SETTINGS_ACCOUNT: '/settings/account',
  SETTINGS_SECURITY: '/settings/security',
  SETTINGS_SESSIONS: '/settings/sessions',
  SETTINGS_DELETE_ACCOUNT: '/settings/delete-account',
  SETTINGS_NOTIFICATIONS: '/settings/notifications',
  SETTINGS_APPEARANCE: '/settings/appearance',
  SETTINGS_FRIENDS: '/settings/friends',
  // PWA「記一筆」捷徑：導向最近行程並開啟新增支出（manifest shortcut 用）
  QUICK_ADD: '/quick-add',

  // Join route
  JOIN: (hashCode: string, by?: string) =>
    `/join/${hashCode}` + (by ? `?by=${encodeURIComponent(by)}` : ''),

  // API routes
  API: {
    EXCHANGE_RATES: '/api/exchange-rates',
    // 公開（不需登入）旅行地圖分享資料
    PUBLIC_MAP: (code: string) => `/api/public/map/${code}`,
    // 公開（不需登入）年度回顧分享資料（去識別化、僅地理 + 年份）
    PUBLIC_WRAPPED: (code: string, year: string | number) => `/api/public/wrapped/${code}/${year}`,
    // 公開（不需登入）成就徽章分享資料（去識別化、僅彙總數量）
    PUBLIC_COLLECTIONS: (code: string) => `/api/public/collections/${code}`,
    // 公開（不需登入）相簿分享資料（純相片牌：相片＋說明＋日期＋旅程名，無位置）
    PUBLIC_ALBUM: (code: string) => `/api/public/album/${code}`,
  },
} as const;

export const MAP_LOGIN = `${ROUTES.LOGIN}?redirect=${encodeURIComponent(ROUTES.MAP)}`;

/**
 * 需要登入的路由。proxy.ts 以「完整路徑精確相符」比對，故只保護頁面本身：
 * 例如 '/wrapped' 保護回顧頁，但 '/wrapped/share/[code]/[year]' 因多路徑段不相符而維持公開
 * （'/map' vs '/map/share' 同理）。'/map' 本頁刻意不列入——未登入可直開，由頁面自行處理未登入狀態。
 * 此清單為單一來源，由 proxy.ts 直接引用。
 */
export const PROTECTED_ROUTES = [
  '/trips',
  '/settings',
  '/settings/assistants',
  '/settings/account',
  '/settings/security',
  ROUTES.SETTINGS_SESSIONS,
  ROUTES.SETTINGS_DELETE_ACCOUNT,
  '/settings/notifications',
  '/settings/appearance',
  '/settings/friends',
  '/stats',
  '/wrapped',
  '/collections',
  '/quick-add',
];

/**
 * 已登入用戶不應訪問的路由（如登入頁）→ 導向 /trips。proxy.ts 引用。
 */
export const AUTH_ROUTES = ['/login'];
