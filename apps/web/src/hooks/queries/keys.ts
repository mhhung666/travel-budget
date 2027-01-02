import type { TimeInterval } from '@/types';

/**
 * Centralized TanStack Query key factory.
 *
 * All trip-scoped data is nested under ['trip', tripId, ...] so a single
 * `invalidateQueries({ queryKey: tripKeys.all(tripId) })` can refresh an entire
 * trip after a mutation, while finer keys allow targeted invalidation.
 *
 * `tripId` here may be an ObjectId string or a public hash_code — the same
 * dual-acceptance the actions/public API use — so keys stay stable per URL.
 */
export const tripKeys = {
  currentUser: ['currentUser'] as const,
  list: ['trips'] as const,
  visitedPlaces: ['visitedPlaces'] as const,
  mapRoute: (tripId: string) => ['visitedPlaces', 'route', tripId] as const,
  visitedPlacesFor: (year: number | null, today: string) =>
    ['visitedPlaces', year ?? 'all', today] as const,
  mapPhotos: ['mapPhotos'] as const,
  all: (tripId: string) => ['trip', tripId] as const,
  shell: (tripId: string) => ['trip', tripId, 'shell'] as const,
  detail: (tripId: string) => ['trip', tripId, 'detail'] as const,
  members: (tripId: string) => ['trip', tripId, 'members'] as const,
  expenses: (tripId: string) => ['trip', tripId, 'expenses'] as const,
  activityExpenses: (tripId: string) => ['trip', tripId, 'activityExpenses'] as const,
  expenseTags: (tripId: string) => ['trip', tripId, 'expenseTags'] as const,
  settlement: (tripId: string) => ['trip', tripId, 'settlement'] as const,
  itinerary: (tripId: string) => ['trip', tripId, 'itinerary'] as const,
  checklists: (tripId: string) => ['trip', tripId, 'checklists'] as const,
  copyableChecklists: (tripId: string) => ['trip', tripId, 'copyableChecklists'] as const,
  notes: (tripId: string) => ['trip', tripId, 'notes'] as const,
  photos: (tripId: string) => ['trip', tripId, 'photos'] as const,
  stats: (tripId: string) => ['trip', tripId, 'stats'] as const,
  activity: (tripId: string) => ['trip', tripId, 'activity'] as const,
  commentCounts: (tripId: string) => ['trip', tripId, 'commentCounts'] as const,
  comments: (tripId: string, expenseId: string) =>
    ['trip', tripId, 'expense', expenseId, 'comments'] as const,
} as const;

export interface StatsFilters {
  offsetMinutes: number;
  baseCurrency?: string;
  displayCurrency?: string;
  startDate?: string;
  endDate?: string;
  timelineInterval?: TimeInterval;
  timelineFilters?: {
    tripId?: string;
    category?: string;
    tag?: string;
    expenseId?: string;
    itemId?: string;
  };
}

// Cross-trip, personal reports are scoped by the session's QueryClient.
// The overview Link and useStats must look up the exact same persisted key.
export function statsKey(filters: StatsFilters) {
  const {
    startDate,
    endDate,
    timelineInterval = 'day',
    timelineFilters = {},
    offsetMinutes,
  } = filters;
  const { tripId, category, tag, expenseId, itemId } = timelineFilters;
  return [
    'stats',
    filters.displayCurrency ?? null,
    filters.baseCurrency ?? null,
    startDate ?? null,
    endDate ?? null,
    'timeline',
    timelineInterval,
    tripId ?? null,
    category ?? null,
    tag ?? null,
    expenseId ?? null,
    itemId ?? null,
    offsetMinutes,
  ] as const;
}

/**
 * Friend query keys. Per-user (not trip-scoped) — the friends list is shared by
 * the settings friends card and the trip-members add-friend buttons.
 */
export const friendKeys = {
  all: ['friends'] as const,
} as const;

/**
 * Collection query keys（旅行成就）. Per-user 終身紀錄 + 靜態目錄：
 * 目錄（airlines / airports）是 public/data 下的生成資產，內容只隨部署改變 → staleTime Infinity。
 */
export const collectionKeys = {
  all: ['collections'] as const,
  airlines: ['catalog', 'airlines'] as const,
  airports: ['catalog', 'airports'] as const,
  // 行程頁「已帶入成就」的活動 id 集合（per-user × per-trip）
  tripLinksAll: ['collectionLinks'] as const,
  tripLinks: (tripId: string) => ['collectionLinks', tripId] as const,
} as const;

/**
 * Notification query keys. Per-user (not trip-scoped), so they live outside the
 * trip key tree: the bell's unread-count badge polls independently of any trip.
 */
export const notificationKeys = {
  all: ['notifications'] as const,
  list: ['notifications', 'list'] as const,
  unreadCount: ['notifications', 'unreadCount'] as const,
  friendRequests: ['notifications', 'friendRequests'] as const,
} as const;
